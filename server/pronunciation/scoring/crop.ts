/**
 * Second, context-free pass. The acoustic model reads a whole sentence and leans towards the
 * likely word ("I sink that…" is heard as "think"). Run on the word alone it has no sentence to
 * lean on. The sentence alignment says where the word is; each of its sounds is then scored again
 * on that crop and the evidence is attached to the same candidates (decision.ts combines them).
 * Omitted sounds are left to the sentence view: a crop's edges come from the alignment, so what is
 * "missing" there may simply have been cut off.
 */
import type { AcousticModel } from '../acoustic/types.js';
import { normalise } from '../audio/quality.js';
import { canAccuse, thresholdsFor, type ScoringConfig } from '../config.js';
import { ctcLogLikelihood, logSoftmax } from '../ctc.js';
import { goodness, mass, type ScoredSlot, type Scoring } from './score.js';
import { previousSpan, nextSpan, withWildcard, type Slot, type Window } from './slots.js';

const FRAME = 320; // samples per model frame (20 ms)
const MIN_CROP = 1600;

export interface CropWord {
  wordIndex: number;
  /** Positions of the word's slots. */
  slots: number[];
  /** Strongest sentence-view evidence for a confusion that is not already an error. */
  lead: number;
  /** Whether one of those confusions can end up as an error: those words go first. */
  accusable: boolean;
  focus: boolean;
}

/**
 * Words worth another inference: a sound of theirs has a confusion that the sentence view leans
 * towards enough to be able to accuse, and has not accused already.
 */
export function cropWords(
  scored: readonly ScoredSlot[],
  config: ScoringConfig,
  skip: (wordIndex: number) => boolean,
): CropWord[] {
  const words = new Map<number, CropWord>();
  scored.forEach((s, index) => {
    if (!s.slot.unit) return;
    const word = words.get(s.slot.wordIndex) ?? { wordIndex: s.slot.wordIndex, slots: [], lead: -Infinity, accusable: false, focus: false };
    words.set(word.wordIndex, word);
    word.slots.push(index);
    for (const c of s.candidates) {
      if (c.candidate.rule.kind === 'deletion') continue;
      const t = thresholdsFor(config, c.candidate.rule.id);
      const accusable = canAccuse(config, c.candidate.rule.id);
      const accused = accusable && c.secondSignal && c.llr >= t.errorLlr;
      if (accused || c.llr < t.cropSupportLlr) continue;
      word.lead = Math.max(word.lead, c.llr);
      word.accusable ||= accusable;
    }
  });
  return [...words.values()].filter((w) => w.lead > -Infinity && !skip(w.wordIndex));
}

/** Adds `crop` evidence to the candidates of the chosen words. */
export async function scoreCrops(
  model: AcousticModel,
  config: ScoringConfig,
  samples: Float32Array,
  scoring: Scoring,
  words: readonly CropWord[],
): Promise<void> {
  const { marginMs, contextSounds, maxWords } = config.crop;
  const margin = Math.round(marginMs / 20);
  const slots: Slot[] = scoring.slots.map((s) => s.slot);
  const spans = scoring.slots.map((s) => s.span);
  const chosen = [...words]
    .sort((a, b) => Number(b.focus) - Number(a.focus) || Number(b.accusable) - Number(a.accusable) || b.lead - a.lead)
    .slice(0, maxWords);

  for (const word of chosen) {
    const lo = word.slots[0]!;
    const hi = word.slots[word.slots.length - 1]!;
    const emitted = word.slots.map((i) => spans[i]).filter((s) => !!s);
    if (emitted.length === 0) continue;
    const first = emitted[0]!.first;
    const last = emitted[emitted.length - 1]!.last;
    const from = Math.max(0, first - margin);
    const crop = samples.slice(from * FRAME, (last + 1 + margin) * FRAME + 80);
    if (crop.length < MIN_CROP) continue;
    const out = await model.infer(normalise(crop), word.slots.flatMap((i) => slots[i]!.chosen).map((id) => model.vocab.token(id)));
    const lp = withWildcard(logSoftmax(out.data, out.frames, model.vocab.size), model.vocab.blank);
    const local = (frame: number) => Math.max(0, Math.min(lp.frames, frame - from));

    for (const i of word.slots) {
      const scored = scoring.slots[i]!;
      if (scored.candidates.every((c) => c.candidate.rule.kind === 'deletion')) continue;
      // Neighbouring sounds of other words take the frames that leak in at the edges.
      const window: Window = contextSounds
        ? {
            from: 0,
            to: lp.frames,
            before: slots.slice(Math.max(0, lo - contextSounds), i).flatMap((s) => s.chosen),
            after: slots.slice(i + 1, hi + 1 + contextSounds).flatMap((s) => s.chosen),
          }
        : {
            from: local(first - 1),
            to: local(last + 2),
            before: slots.slice(lo, i).flatMap((s) => s.chosen),
            after: slots.slice(i + 1, hi + 1).flatMap((s) => s.chosen),
          };
      const score = (middle: number[]) =>
        ctcLogLikelihood(lp, [...window.before, ...middle, ...window.after], window.from, window.to, model.vocab.blank);
      const canonical = Math.max(...slots[i]!.options.map(score));
      const previous = previousSpan(spans, i);
      const following = nextSpan(spans, i);
      const start = local(previous ? previous.last + 1 : first - 2);
      const region = mass(lp, start, local(following ? following.first : last + 3) - 1);
      const gop = goodness(region, slots[i]!.options, model.vocab);
      const inserted = mass(lp, start, local(scored.span ? scored.span.last : last));

      for (const c of scored.candidates) {
        if (c.candidate.rule.kind === 'deletion') continue;
        const llr = score(c.candidate.tokens) - canonical;
        if (!Number.isFinite(llr)) continue;
        const t = thresholdsFor(config, c.candidate.rule.id);
        c.crop = {
          llr,
          gop,
          secondSignal:
            c.candidate.rule.kind === 'insertion'
              ? [...new Set(c.candidate.inserted)].reduce((sum, id) => sum + inserted[id]!, 0) >= t.insertionMassMin
              : gop <= t.cropGopError,
        };
      }
    }
  }
}
