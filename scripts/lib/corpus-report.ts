/**
 * What the evaluator, exactly as the app runs it, reports on annotated recordings: only
 * `phone.status === 'error'` counts. Prints totals only, never anything about single recordings.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { review, strictConfig } from '../../server/conversation/review.js';
import type { AcousticModel } from '../../server/pronunciation/acoustic/types.js';
import { assess } from '../../server/pronunciation/assess.js';
import type { ScoringConfig } from '../../server/pronunciation/config.js';
import { resample } from '../../shared/resample.js';
import { LIMITS } from '../../shared/types.js';
import { parseWav } from '../../shared/wav.js';
import { matchLabels, type Sample } from './eval.js';
import type { Entry } from './manifest.js';

export type Mode = 'practice' | 'conversation';

export interface Scored extends Sample {
  speaker: string;
  split: Entry['split'];
}

/** Conversation mode uses the reference text as transcript: a recogniser would do worse. */
export async function scoreCorpus(
  model: AcousticModel,
  config: ScoringConfig,
  folder: string,
  entries: readonly Entry[],
  mode: Mode,
): Promise<{ samples: Scored[]; rejected: number; failed: number }> {
  const used = mode === 'conversation' ? strictConfig(config) : config;
  const samples: Scored[] = [];
  let rejected = 0;
  let failed = 0;
  for (const entry of entries) {
    try {
      const wav = parseWav(readFileSync(resolve(folder, entry.wav)));
      const result = await assess(model, used, resample(wav.samples, wav.sampleRate, LIMITS.sampleRate), entry.text);
      if (result.kind === 'rejected') {
        rejected++;
        continue;
      }
      const words = mode === 'conversation' ? review(result, used.conversation.maxBadFraction).words : result.words;
      const matched = matchLabels(words.flatMap((w) => w.phones), entry.phones);
      samples.push(...matched.samples.map((s) => ({ ...s, speaker: entry.speaker, split: entry.split })));
    } catch {
      // No file names in the output.
      failed++;
    }
  }
  return { samples, rejected, failed };
}

const percent = (a: number, b: number) => (b === 0 ? 'n/d' : `${((100 * a) / b).toFixed(1)}%`);

function row(samples: readonly Scored[]) {
  const flagged = samples.filter((s) => s.phone.status === 'error');
  const right = flagged.filter((s) => s.mispronounced).length;
  const errors = samples.filter((s) => s.mispronounced).length;
  return {
    correcciones: flagged.length,
    ciertas: right,
    precision: percent(right, flagged.length),
    errores_del_experto: errors,
    detectados: percent(right, errors),
  };
}

const bases = (s: Scored) => s.phone.arpabet.map((a) => a.replace(/\d$/, '')).join(' ');

/** Of the sounds of each type that the experts marked correct, how many are flagged. */
function falseAlarms(samples: readonly Scored[]) {
  const types: Record<string, (s: Scored) => boolean> = {
    '/z/ (todos)': (s) => bases(s) === 'Z',
    '/θ/ (todos)': (s) => bases(s) === 'TH',
    'final de -ed': (s) => s.phone.scores.candidates.some((c) => c.confusionId === 'ed-deletion'),
    '-s final': (s) => s.phone.scores.candidates.some((c) => c.confusionId === 's-ending-deletion'),
  };
  return Object.fromEntries(
    Object.entries(types).map(([name, is]) => {
      const all = samples.filter(is);
      const correct = all.filter((s) => !s.mispronounced);
      const flagged = correct.filter((s) => s.phone.status === 'error').length;
      return [
        name,
        {
          sonidos: all.length,
          mal_segun_experto: percent(all.length - correct.length, all.length),
          correctos: correct.length,
          correctos_marcados: flagged,
          falsa_alarma: percent(flagged, correct.length),
        },
      ];
    }),
  );
}

export function printReport(samples: readonly Scored[]): void {
  const groups: Record<string, readonly Scored[]> = {};
  for (const split of ['calibration', 'test'] as const) {
    const of = samples.filter((s) => s.split === split);
    if (of.length) groups[split === 'test' ? 'PRUEBA' : 'CALIBRACIÓN'] = of;
  }
  const speakers = [...new Set(samples.map((s) => s.speaker))].sort();
  console.table(
    Object.fromEntries(
      [...Object.entries(groups), ...speakers.map((id) => [id, samples.filter((s) => s.speaker === id)] as const)].map(
        ([name, of]) => [name, row(of)],
      ),
    ),
  );
  for (const [name, of] of Object.entries(groups)) {
    const types = [...new Set(of.flatMap((s) => (s.phone.status === 'error' ? [s.phone.confusionId!] : [])))].sort();
    console.log(`${name}, por tipo (detectados sobre los errores que el experto atribuye a ese tipo):`);
    console.table(
      Object.fromEntries(
        types.map((id) => {
          const flagged = of.filter((s) => s.phone.status === 'error' && s.phone.confusionId === id);
          const right = flagged.filter((s) => s.mispronounced).length;
          const truth = of.filter((s) => s.truth === id);
          const found = truth.filter((s) => s.phone.status === 'error').length;
          return [
            id,
            {
              correcciones: flagged.length,
              ciertas: right,
              precision: percent(right, flagged.length),
              errores_del_experto: truth.length,
              detectados: percent(found, truth.length),
            },
          ];
        }),
      ),
    );
    console.log(`${name}, falsas alarmas en sonidos que el experto dio por buenos:`);
    console.table(falseAlarms(of));
  }
}
