/**
 * Regression check of the real pipeline on the offline Windows voices. NOT an accuracy measurement:
 * three synthetic voices say nothing about how well real learners are assessed.
 * Usage: npm run check:voices [-- --verbose] [--group abcd] [--conversation] [--no-crop]
 * Model outputs are cached, so a second run is fast; --conversation uses the stricter thresholds of
 * conversation mode and --no-crop turns the word-only pass off (for before/after comparisons).
 */
import { createHash } from 'node:crypto';
import { modelStamp } from './lib/logit-cache.js';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { strictConfig } from '../server/conversation/review.js';
import { createModelProvider } from '../server/model-provider.js';
import { modelDirectory, projectRoot } from '../server/paths.js';
import type { AcousticModel, Logits } from '../server/pronunciation/acoustic/types.js';
import { assess } from '../server/pronunciation/assess.js';
import { loadScoringConfig } from '../server/pronunciation/config.js';
import type { AssessmentResult, PhoneResult } from '../shared/types.js';
import { parseWav } from '../shared/wav.js';
import { PRACTICE_ITEMS, type PracticeItem } from '../web/src/practice.js';
import { CONTEXT_PAIRS } from './lib/context-pairs.js';
import { installedVoices, synthesize, wavPath, CACHE_DIR, type Voice } from './synthesize.js';

const verbose = process.argv.includes('--verbose');
/** `--group abcd` runs only those groups. */
const groups = process.argv[process.argv.indexOf('--group') + 1 || process.argv.length] ?? 'abcd';
const loadedConfig = loadScoringConfig(join(projectRoot(), 'config', 'scoring.json'));
if (process.argv.includes('--no-crop')) loadedConfig.crop.enabled = false;
const config = process.argv.includes('--conversation') ? strictConfig(loadedConfig) : loadedConfig;

/**
 * Keeps model outputs on disk, keyed by the exact input, so that a second run (or a change of
 * thresholds) does not repeat the inference.
 */
function cachedModel(model: AcousticModel, stamp: string): AcousticModel {
  const directory = join(CACHE_DIR, 'logits');
  mkdirSync(directory, { recursive: true });
  return {
    vocab: model.vocab,
    simulated: model.simulated,
    async infer(samples, expected): Promise<Logits> {
      const key = createHash('sha1').update(stamp).update(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength));
      const file = join(directory, `${key.digest('hex')}.bin`);
      if (existsSync(file)) {
        const data = new Float32Array(new Uint8Array(readFileSync(file)).buffer);
        return { frames: data.length / model.vocab.size, data };
      }
      const out = await model.infer(samples, expected);
      writeFileSync(`${file}.part`, Buffer.from(out.data.buffer, out.data.byteOffset, out.data.byteLength));
      renameSync(`${file}.part`, file);
      return out;
    },
  };
}

const bare = (w: string) => w.toLowerCase().replace(/[^a-z']/g, '');
const short = (voice: Voice) => voice.name.replace(/^Microsoft /, '').replace(/ Desktop$/, '');

function flagged(result: AssessmentResult, status: 'error' | 'dudoso'): string[] {
  if (result.kind !== 'scored') return [];
  return result.words.flatMap((w) =>
    w.phones
      .filter((p) => p.status === status)
      .map((p) => `${w.text} /${p.expected}/${status === 'error' ? `→${p.heard} (${p.confusionId}, llr ${p.scores.llr}, gop ${p.scores.gop})` : ''}`),
  );
}

/** Units of the focus word that differ from the other member of the pair. */
function focusPhones(result: AssessmentResult, item: PracticeItem, other: PracticeItem, otherResult: AssessmentResult): PhoneResult[] {
  if (result.kind !== 'scored' || otherResult.kind !== 'scored') return [];
  const phones = (r: typeof result, focus: string) => r.words.find((w) => bare(w.text) === bare(focus))?.phones ?? [];
  const mine = phones(result, item.focus);
  const theirs = phones(otherResult, other.focus).map((p) => p.expected);
  let head = 0;
  while (head < mine.length && head < theirs.length && mine[head]!.expected === theirs[head]) head++;
  let tail = 0;
  while (tail < mine.length - head && tail < theirs.length - head && mine[mine.length - 1 - tail]!.expected === theirs[theirs.length - 1 - tail]) tail++;
  const different = mine.slice(head, mine.length - tail);
  // Pure insertion (walk text vs walked audio): the neighbouring unit carries the difference.
  return different.length ? different : mine.slice(Math.max(0, head - 1), head + 1);
}

/** (d) Sentences whose context pushes the model to "hear" the right word. */
async function contextGroup(model: AcousticModel, voices: Voice[]): Promise<void> {
  console.log('\n(d) Frases naturales: el contexto favorece la palabra correcta');
  for (const set of ['dev', 'held'] as const) {
    const totals = { detected: 0, dudoso: 0, missed: 0, rejected: 0, falseErrors: 0, pairs: 0 };
    // The held-out half is only reported as totals, so it cannot guide the tuning.
    const detail = set === 'dev' || process.argv.includes('--show-held');
    for (const voice of voices) {
      for (const item of CONTEXT_PAIRS.filter((p) => p.set === set)) {
        const run = (said: string) =>
          assess(model, config, parseWav(readFileSync(wavPath(voice.name, said))).samples, item.text, item.focus);
        const right = await run(item.text);
        const wrong = await run(item.say);
        totals.pairs++;
        const errors = flagged(right, 'error');
        totals.falseErrors += errors.length;
        if (errors.length && detail) console.log(`  ${short(voice).padEnd(6)} ${item.id.padEnd(8)} FALSO ERROR: ${errors.join('; ')}`);
        const phones = wrong.kind === 'scored' ? (wrong.words.find((w) => bare(w.text) === bare(item.focus))?.phones ?? []) : [];
        const verdict =
          wrong.kind !== 'scored' ? 'rejected'
          : phones.some((p) => p.status === 'error') ? 'detected'
          : phones.some((p) => p.status === 'dudoso') ? 'dudoso'
          : 'missed';
        totals[verdict]++;
        if (detail && (verdict !== 'detected' || verbose)) {
          console.log(`  ${short(voice).padEnd(6)} ${item.id.padEnd(8)} dice «${item.say}» ${verdict}`);
        }
      }
    }
    console.log(
      `  TOTAL (d, ${set === 'dev' ? 'desarrollo' : 'reservada'}): ${totals.detected}/${totals.pairs} detectados, ` +
        `${totals.dudoso} dudosos, ${totals.missed} no detectados, ${totals.rejected} rechazados; ` +
        `${totals.falseErrors} errores falsos en ${totals.pairs} frases correctas`,
    );
  }
}

async function main(): Promise<void> {
  const started = Date.now();
  const voices = installedVoices();
  const native = voices.filter((v) => v.culture.startsWith('en-'));
  const accented = voices.filter((v) => v.culture.startsWith('es-'));
  if (native.length === 0) throw new Error('No hay ninguna voz de Windows en inglés instalada.');
  const all = [...native, ...accented];
  const created = synthesize([
    ...all.flatMap((v) => PRACTICE_ITEMS.map((i) => ({ voice: v.name, text: i.text }))),
    ...native.flatMap((v) => CONTEXT_PAIRS.flatMap((p) => [p.text, p.say].map((text) => ({ voice: v.name, text })))),
  ]);
  console.log(`Voces: ${all.map((v) => `${short(v)} (${v.culture})`).join(', ')}. WAV nuevos: ${created}. Caché: ${CACHE_DIR}`);

  const loaded = await createModelProvider(modelDirectory(), false).get();
  if (!loaded) throw new Error('El modelo no está instalado (npm run models:download).');
  const { sha256 } = await modelStamp(join(modelDirectory(), 'model_int8.onnx'));
  const model = cachedModel(loaded, sha256);

  const run = async (voice: Voice) => {
    const out: { item: PracticeItem; own: AssessmentResult; crossed: { other: PracticeItem; result: AssessmentResult }[] }[] = [];
    for (const item of PRACTICE_ITEMS) {
      const audio = parseWav(readFileSync(wavPath(voice.name, item.text))).samples;
      const cached = model;
      const own = await assess(cached, config, audio, item.text, item.focus);
      const crossed = [];
      if (voice.culture.startsWith('en-') && item.pair) {
        for (const other of PRACTICE_ITEMS.filter((o) => o.pair === item.pair && o !== item)) {
          crossed.push({ other, result: await assess(cached, config, audio, other.text, other.focus) });
        }
      }
      out.push({ item, own, crossed });
    }
    return out;
  };

  if (/[abc]/.test(groups)) {
  console.log('\n(a) Frases correctas, voces nativas: no deberían salir errores');
  const nativeRuns = [];
  let phrases = 0;
  let falseErrors = 0;
  let badPhrases = 0;
  let doubts = 0;
  let units = 0;
  let rejected = 0;
  for (const voice of native) {
    const results = await run(voice);
    nativeRuns.push({ voice, results });
    for (const { item, own } of results) {
      phrases++;
      if (own.kind !== 'scored') {
        rejected++;
        console.log(`  ${short(voice)} «${item.text}» RECHAZADA (${own.reason})`);
        continue;
      }
      units += own.words.reduce((n, w) => n + w.phones.length, 0);
      const errors = flagged(own, 'error');
      doubts += flagged(own, 'dudoso').length;
      falseErrors += errors.length;
      if (errors.length) {
        badPhrases++;
        console.log(`  ${short(voice)} «${item.text}» ERROR: ${errors.join('; ')}`);
      }
    }
  }
  console.log(`  TOTAL (a): ${falseErrors} errores falsos en ${badPhrases}/${phrases} frases; ${doubts} dudosos en ${units} sonidos; ${rejected} rechazadas`);

  console.log('\n(b) Pares cruzados: audio de una palabra contra el texto de la otra (debería ser error)');
  const totals = { detected: 0, dudoso: 0, missed: 0, rejected: 0 };
  for (const { voice, results } of nativeRuns) {
    for (const { item, crossed } of results) {
      for (const { other, result } of crossed) {
        // Units of the other word (the text being scored) that differ from the word actually said.
        const phones = focusPhones(result, other, item, results.find((r) => r.item === item)!.own);
        const verdict =
          result.kind !== 'scored' ? 'rejected'
          : phones.some((p) => p.status === 'error') ? 'detected'
          : phones.some((p) => p.status === 'dudoso') ? 'dudoso'
          : 'missed';
        totals[verdict]++;
        const detail = phones
          .map((p) => {
            const best = [...p.scores.candidates].sort((a, b) => b.llr - a.llr)[0];
            return `/${p.expected}/ llr ${p.scores.llr ?? '-'}${best ? ` (${best.heard || '∅'}${best.secondSignal ? '' : ', sin 2ª señal'})` : ''} gop ${p.scores.gop}`;
          })
          .join('; ');
        if (verdict !== 'detected' || verbose) {
          console.log(`  ${short(voice).padEnd(6)} dice ${item.focus.padEnd(7)} texto ${other.focus.padEnd(7)} ${verdict.padEnd(8)} ${detail}`);
        }
      }
    }
  }
  const pairs = totals.detected + totals.dudoso + totals.missed + totals.rejected;
  console.log(`  TOTAL (b): ${totals.detected}/${pairs} detectados, ${totals.dudoso} dudosos, ${totals.missed} no detectados, ${totals.rejected} rechazados`);

  console.log('\n(c) Voces en español leyendo inglés (acento fuerte): lo que se marca');
  let accentErrors = 0;
  let accentPhrases = 0;
  for (const voice of accented) {
    for (const { item, own } of await run(voice)) {
      accentPhrases++;
      const errors = flagged(own, 'error');
      accentErrors += errors.length;
      if (own.kind !== 'scored') console.log(`  «${item.text}» RECHAZADA (${own.reason})`);
      else if (errors.length) console.log(`  «${item.text}» ${errors.map((e) => e.replace(/ \([^)]*\)$/, '')).join('; ')}`);
    }
  }
  console.log(accented.length ? `  TOTAL (c): ${accentErrors} errores marcados en ${accentPhrases} frases` : '  (no hay voces es-* instaladas)');
  }
  if (groups.includes('d')) await contextGroup(model, native);

  console.log(`\nTiempo: ${((Date.now() - started) / 1000).toFixed(0)} s. Las voces sintéticas NO miden la precisión con personas reales.`);
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
