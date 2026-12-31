/** Alignment-free likelihood ratios plus a frame-posterior second signal, for every unit. */
import type { Vocab } from '../acoustic/vocab.js';
import { thresholdsFor, type ScoringConfig } from '../config.js';
import { ctcLogLikelihood, type LogProbs, type TokenSpan } from '../ctc.js';
import { VOWELS, baseOf } from '../g2p/arpabet.js';
import type { Word } from '../g2p/g2p.js';
import { candidatesFor, type Candidate } from './candidates.js';
import {
  alignSlots, buildSlots, nextSpan, previousSpan, toIpa, windowAround, withWildcard,
  type Slot, type Window,
} from './slots.js';

export interface CandidateEvidence {
  llr: number;
  secondSignal: boolean;
  /** From the pass over the word alone (crop.ts). */
  crop?: { llr: number; secondSignal: boolean; gop: number };
}

export interface ScoredCandidate extends CandidateEvidence {
  candidate: Candidate;
}

export interface ScoredSlot {
  slot: Slot;
  span: TokenSpan | null;
  gop: number;
  candidates: ScoredCandidate[];
  /** True next to an unknown word, where the alignment is unreliable. */
  nearWildcard: boolean;
  nextStartsWithConsonant: boolean;
  /** The next word starts with a sound that merges with this one ("please sit"). */
  mergesWithNext: boolean;
  /** Voicing of the next word's first consonant, when this unit ends its word. */
  nextOnset: 'voiced' | 'voiceless' | null;
  startFrame: number;
  endFrame: number;
}

export interface Scoring {
  slots: ScoredSlot[];
  variantOf: number[];
}

/** Consonants made at the same place, which blend across a word boundary. */
const PLACE_GROUPS = [['S', 'Z', 'SH', 'ZH'], ['T', 'D'], ['P', 'B'], ['K', 'G'], ['F', 'V'], ['TH', 'DH'], ['M'], ['N'], ['L']];

function merges(current: Slot, next: Slot | undefined): boolean {
  if (!current.unit?.wordFinal || !next?.unit || next.wordIndex === current.wordIndex) return false;
  const last = baseOf(current.unit.arpabet[current.unit.arpabet.length - 1]!);
  const first = baseOf(next.unit.arpabet[0]!);
  return PLACE_GROUPS.some((group) => group.includes(last) && group.includes(first));
}

const VOICELESS = new Set(['P', 'T', 'K', 'F', 'TH', 'S', 'SH', 'CH', 'HH']);

function onsetAfter(current: Slot, next: Slot | undefined): 'voiced' | 'voiceless' | null {
  if (!current.unit?.wordFinal || !next?.unit || next.wordIndex === current.wordIndex) return null;
  const first = baseOf(next.unit.arpabet[0]!);
  return VOWELS.has(first) ? null : VOICELESS.has(first) ? 'voiceless' : 'voiced';
}

const score = (lp: LogProbs, w: Window, middle: number[], blank: number) =>
  ctcLogLikelihood(lp, [...w.before, ...middle, ...w.after], w.from, w.to, blank);

/** Picks, per word, the dictionary (or weak-form) pronunciation that best explains the audio. */
function chooseVariants(lp: LogProbs, vocab: Vocab, words: Word[]): number[] {
  const variantOf = words.map(() => 0);
  let slots = buildSlots(vocab, words, variantOf);
  let spans = alignSlots(lp, slots, vocab.blank);
  words.forEach((word, w) => {
    if (word.variants.length < 2) return;
    const lo = slots.findIndex((s) => s.wordIndex === w);
    const hi = lo + slots.filter((s) => s.wordIndex === w).length - 1;
    const window = windowAround(lp, slots, spans, lo, hi);
    let best = -Infinity;
    word.variants.forEach((_, v) => {
      const trial = variantOf.map((x, i) => (i === w ? v : x));
      const tokens = buildSlots(vocab, words, trial).filter((s) => s.wordIndex === w).flatMap((s) => s.chosen);
      const value = score(lp, window, tokens, vocab.blank);
      if (value > best) {
        best = value;
        variantOf[w] = v;
      }
    });
    slots = buildSlots(vocab, words, variantOf);
    spans = alignSlots(lp, slots, vocab.blank);
  });
  return variantOf;
}

function chooseRealisations(lp: LogProbs, slots: Slot[], blank: number): (TokenSpan | null)[] {
  const spans = alignSlots(lp, slots, blank);
  slots.forEach((slot, i) => {
    if (slot.options.length < 2) return;
    const window = windowAround(lp, slots, spans, i, i);
    let best = -Infinity;
    for (const option of slot.options) {
      const value = score(lp, window, option, blank);
      if (value > best) {
        best = value;
        slot.chosen = option;
      }
    }
  });
  return alignSlots(lp, slots, blank);
}

/** Summed probability of each token over frames [from, to]. */
export function mass(lp: LogProbs, from: number, to: number): Float64Array {
  const out = new Float64Array(lp.vocab);
  for (let t = Math.max(0, from); t <= Math.min(lp.frames - 1, to); t++) {
    for (let v = 0; v < lp.vocab; v++) out[v]! += Math.exp(lp.data[t * lp.vocab + v]!);
  }
  return out;
}

/**
 * Evidence for the expected sound. A split realisation ("t ʃ") only counts as far as ALL its parts
 * are present: otherwise a plain "ʃ" would pass as evidence for "tʃ".
 */
function evidenceFor(region: Float64Array, options: readonly number[][]): number {
  const single = new Set(options.filter((o) => o.length === 1).map((o) => o[0]!));
  let total = 0;
  for (const id of single) total += region[id]!;
  let split = 0;
  for (const option of options) {
    if (option.length < 2 || option.every((id) => single.has(id))) continue;
    split = Math.max(split, Math.min(...option.map((id) => region[id]!)));
  }
  return total + split;
}

/** ln(evidence for the expected sound / strongest competitor), from summed frame posteriors. */
export function goodness(region: Float64Array, options: readonly number[][], vocab: Vocab): number {
  let top = 0;
  for (let v = 0; v < vocab.size; v++) if (v !== vocab.blank) top = Math.max(top, region[v]!);
  return Math.min(0, Math.log(evidenceFor(region, options) + 1e-6) - Math.log(Math.max(top, 0.5)));
}

export function scoreUtterance(base: LogProbs, vocab: Vocab, words: Word[], config: ScoringConfig): Scoring {
  const lp = withWildcard(base, vocab.blank);
  const variantOf = chooseVariants(lp, vocab, words);
  const slots = buildSlots(vocab, words, variantOf);
  const spans = chooseRealisations(lp, slots, vocab.blank);

  // Midpoints between neighbouring emissions give playable segment boundaries.
  const bounds = spans.map((span, i) => {
    const prev = previousSpan(spans, i);
    const next = nextSpan(spans, i);
    if (!span) {
      const at = prev ? prev.last + 1 : 0;
      return { startFrame: at, endFrame: at };
    }
    return {
      startFrame: prev ? Math.floor((prev.last + span.first) / 2) + 1 : Math.max(0, span.first - 2),
      endFrame: next ? Math.floor((span.last + next.first) / 2) + 1 : Math.min(lp.frames, span.last + 3),
    };
  });

  const scored = slots.map((slot, i): ScoredSlot => {
    const span = spans[i]!;
    const after = slots[i + 1];
    const result: ScoredSlot = {
      slot,
      span,
      gop: 0,
      candidates: [],
      nearWildcard: [slots[i - 1], after].some((s) => s !== undefined && s.unit === null),
      nextStartsWithConsonant:
        !!after?.unit && after.wordIndex !== slot.wordIndex && !VOWELS.has(baseOf(after.unit.arpabet[0]!)),
      mergesWithNext: merges(slot, after),
      nextOnset: onsetAfter(slot, after),
      ...bounds[i]!,
    };
    if (!slot.unit || !span) return result;

    const prev = previousSpan(spans, i);
    const next = nextSpan(spans, i);
    const region = mass(lp, prev ? prev.last + 1 : 0, next ? next.first - 1 : lp.frames - 1);
    result.gop = goodness(region, slot.options, vocab);

    const insertionRegion = mass(lp, prev ? prev.last + 1 : 0, span.last);
    const window = windowAround(lp, slots, spans, i, i);
    const canonical = Math.max(...slot.options.map((o) => score(lp, window, o, vocab.blank)));
    for (const candidate of candidatesFor(vocab, slots, i, words[slot.wordIndex]!.text)) {
      const llr = score(lp, window, candidate.tokens, vocab.blank) - canonical;
      if (!Number.isFinite(llr)) continue;
      const t = thresholdsFor(config, candidate.rule.id);
      const secondSignal =
        candidate.rule.kind === 'insertion'
          ? [...new Set(candidate.inserted)].reduce((sum, id) => sum + insertionRegion[id]!, 0) >= t.insertionMassMin
          : result.gop <= t.gopError;
      result.candidates.push({ candidate, llr, secondSignal });
    }
    return result;
  });
  return { slots: scored, variantOf };
}

export { toIpa };
