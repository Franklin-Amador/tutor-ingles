/**
 * The way back for a fine-tuned pronunciation model: install it beside (never over) the current one,
 * fit its thresholds on speakers it did not train on, and judge it once on reserved speakers.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { extract } from '../../server/models/archive.js';
import { thresholdsFor, type ScoringConfig } from '../../server/pronunciation/config.js';
import { errorMargin } from '../../server/pronunciation/decision.js';
import type { Scored } from './corpus-report.js';

export class BundleError extends Error {}

export const BUNDLE_FILES = ['card.json', 'model_int8.onnx', 'vocab.json'] as const;
/** These speakers judge the result: a model that trained or tuned on them proves nothing. */
export const RESERVED_L2 = ['ERMS', 'NJS'];

const cardSchema = z.object({
  format: z.literal(1),
  held_out_speakers: z.object({ epadb: z.array(z.string()).min(1), l2arctic: z.array(z.string()).min(1) }),
  train_speakers: z.array(z.string()),
  files: z.object({ 'model_int8.onnx': z.string(), 'vocab.json': z.string() }),
});
export type Card = z.infer<typeof cardSchema>;

export const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Checks an extracted bundle: exact file set, hashes, the current vocabulary and sane speakers. */
export function verifyBundle(directory: string, currentVocab: string, names: readonly string[]): Card {
  if ([...names].sort().join() !== BUNDLE_FILES.join()) {
    throw new BundleError(`El zip debe contener exactamente: ${BUNDLE_FILES.join(', ')}.`);
  }
  let card: Card;
  try {
    card = cardSchema.parse(JSON.parse(readFileSync(join(directory, 'card.json'), 'utf8')));
  } catch {
    throw new BundleError('card.json no es válido.');
  }
  for (const [name, expected] of Object.entries(card.files)) {
    if (sha256(join(directory, name)) !== expected) throw new BundleError(`Huella incorrecta: ${name}.`);
  }
  const table = (path: string) => JSON.stringify(Object.entries(JSON.parse(readFileSync(path, 'utf8'))).sort());
  if (table(join(directory, 'vocab.json')) !== table(currentVocab)) {
    throw new BundleError('El vocabulario no es idéntico al del modelo actual.');
  }
  const held = [...card.held_out_speakers.epadb, ...card.held_out_speakers.l2arctic];
  if (held.some((s) => card.train_speakers.includes(s))) throw new BundleError('Un hablante apartado figura como entrenado.');
  if ([...held, ...card.train_speakers].some((s) => RESERVED_L2.includes(s))) {
    throw new BundleError('El modelo usó hablantes reservados para la prueba.');
  }
  return card;
}

export async function installBundle(zip: string, destination: string, currentDirectory: string): Promise<Card> {
  const target = resolve(destination);
  if (target.toLowerCase() === resolve(currentDirectory).toLowerCase() || existsSync(target)) {
    throw new BundleError(`Ya existe ${target}: no se sobrescribe ningún modelo. Bórrala o renómbrala tú.`);
  }
  await mkdir(dirname(target), { recursive: true });
  // Beside the destination, so that the final rename cannot cross a drive.
  const staging = await mkdtemp(`${target}.tmp-`);
  try {
    // extract() refuses entries that would leave the folder, and links.
    await extract(resolve(zip), staging);
    const card = verifyBundle(staging, join(currentDirectory, 'vocab.json'), await readdir(staging));
    await rename(staging, target);
    return card;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export const NEED_PRECISION = 0.9;
export const MAX_FALSE_ALARM = 0.05;
export const MIN_FLAGGED = 15;
export const MIN_GAIN = 2;
/** The EpaDB copy cannot tell a correct θ from an aspirated t. */
export const UNRELIABLE: Record<string, string[]> = { epadb: ['th'] };

export interface Tagged extends Scored {
  corpus: string;
}

const candidateOf = (s: Tagged, id: string) => s.phone.scores.candidates.filter((c) => c.confusionId === id);
/** Sounds on which this confusion could be reported, where its labels can be trusted. */
const instances = (samples: readonly Tagged[], id: string) =>
  samples.filter((s) => !UNRELIABLE[s.corpus]?.includes(id) && candidateOf(s, id).length > 0);

export interface Tally {
  flagged: number;
  true: number;
  errors: number;
  correct: number;
}

const count = (samples: readonly Tagged[], fires: (s: Tagged) => boolean): Tally => {
  const flagged = samples.filter(fires);
  return {
    flagged: flagged.length,
    true: flagged.filter((s) => s.mispronounced).length,
    errors: samples.filter((s) => s.mispronounced).length,
    correct: samples.filter((s) => !s.mispronounced).length,
  };
};

const precise = (t: Tally) => t.true >= NEED_PRECISION * t.flagged;
const quiet = (t: Tally) => t.flagged - t.true <= MAX_FALSE_ALARM * t.correct;

/**
 * How many true errors these corrections find, or null if they miss the bar: enough of them, 90 %
 * true and at most 5 % false alarms, overall and in each corpus with enough data to tell.
 */
function meetsBar(of: readonly Tagged[], fires: (s: Tagged) => boolean): number | null {
  const all = count(of, fires);
  if (all.flagged < MIN_FLAGGED || !precise(all) || !quiet(all)) return null;
  for (const corpus of new Set(of.map((s) => s.corpus))) {
    const c = count(of.filter((s) => s.corpus === corpus), fires);
    if (c.errors >= 20 && c.correct >= 20 && !(quiet(c) && (c.flagged < 5 || precise(c)))) return null;
  }
  return all.true;
}

/** The same bar, applied to what the real evaluator (with all its guards) actually reported. */
export const confirms = (samples: readonly Tagged[], id: string): boolean =>
  meetsBar(instances(samples, id), (s) => flaggedAs(s, id)) !== null;

export interface Rule {
  calibrated: true;
  errorLlr: number;
  cropErrorLlr: number;
}

/**
 * For each confusion, the thresholds that find the most true errors on the held-out calibration
 * speakers while meeting the bar; confusions that cannot meet it get no rule. What the evaluator
 * would never report (blocked) does not count as found.
 */
export function fitRules(samples: readonly Tagged[], config: ScoringConfig): Record<string, Rule> {
  const ids = [...new Set(samples.flatMap((s) => s.phone.scores.candidates.map((c) => c.confusionId)))].sort();
  const support = config.calibration?.supportLlr ?? config.crop.supportLlr;
  const rules: Record<string, Rule> = {};
  for (const id of ids) {
    const of = instances(samples, id);
    let best: (Rule & { found: number }) | null = null;
    for (let errorLlr = 0; errorLlr <= 12; errorLlr++) {
      for (let cropErrorLlr = 0; cropErrorLlr <= 12; cropErrorLlr++) {
        const t = { ...thresholdsFor(config, id), errorLlr, cropErrorLlr, cropSupportLlr: support };
        const fires = (s: Tagged) => {
          const candidates = candidateOf(s, id).filter((c) => !c.blocked);
          const lean = Math.max(...candidates.map((c) => c.llr));
          return !s.shortContext && candidates.some((c) => errorMargin(c, t, lean) >= 0);
        };
        const found = meetsBar(of, fires);
        if (found !== null && (!best || found > best.found)) best = { calibrated: true, errorLlr, cropErrorLlr, found };
      }
    }
    if (best) rules[id] = { calibrated: true, errorLlr: best.errorLlr, cropErrorLlr: best.cropErrorLlr };
  }
  return rules;
}

const flaggedAs = (s: Tagged, id?: string) => s.phone.status === 'error' && (!id || s.phone.confusionId === id);

export interface Verdict {
  accepted: boolean;
  reasons: string[];
  table: Record<string, { today: Tally; tuned: Tally }>;
}

/**
 * The acceptance bar on reserved speakers, overall and in each corpus: 90 % of corrections true, at
 * most 5 % false alarms on every sound opened, and twice as many errors found as today.
 */
export function judge(today: readonly Tagged[], tuned: readonly Tagged[], opened: readonly string[]): Verdict {
  const reasons: string[] = [];
  const table: Verdict['table'] = {};
  const corpora = [...new Set(tuned.map((s) => s.corpus))].sort();
  for (const corpus of ['total', ...corpora]) {
    const pick = (samples: readonly Tagged[]) => samples.filter((s) => corpus === 'total' || s.corpus === corpus);
    // Corrections whose labels cannot be trusted count neither way.
    const fires = (s: Tagged) => flaggedAs(s) && !UNRELIABLE[s.corpus]?.includes(s.phone.confusionId!);
    const before = count(pick(today), fires);
    const after = count(pick(tuned), fires);
    table[corpus] = { today: before, tuned: after };
    if (after.flagged === 0) reasons.push(`${corpus}: no corrige nada`);
    else if (!precise(after)) reasons.push(`${corpus}: menos del 90 % de correcciones ciertas (${after.true}/${after.flagged})`);
    if (after.true < MIN_GAIN * before.true) reasons.push(`${corpus}: no dobla los errores detectados hoy (${after.true} frente a ${before.true})`);
    for (const id of opened) {
      const of = instances(pick(tuned), id);
      const correct = of.filter((s) => !s.mispronounced);
      const alarms = correct.filter((s) => flaggedAs(s, id)).length;
      if (alarms > MAX_FALSE_ALARM * correct.length) {
        reasons.push(`${corpus}, ${id}: falsa alarma ${alarms}/${correct.length}`);
      }
    }
  }
  return { accepted: reasons.length === 0, reasons, table };
}
