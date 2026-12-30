/** Flattening of words into scoring slots and alignment bookkeeping. */
import type { Vocab } from '../acoustic/vocab.js';
import { forcedAlign, type LogProbs, type TokenSpan } from '../ctc.js';
import type { Unit, Word } from '../g2p/g2p.js';

export interface Slot {
  wordIndex: number;
  /** null for a word that is not in the dictionary (wildcard). */
  unit: Unit | null;
  /** Acceptable realisations as token ids. */
  options: number[][];
  /** The option currently assumed for alignment and context. */
  chosen: number[];
}

export class AlignmentError extends Error {}

export function toIds(vocab: Vocab, tokens: readonly string[]): number[] | null {
  const ids = tokens.map((t) => vocab.id(t));
  return ids.every((i) => i !== undefined) ? (ids as number[]) : null;
}

export function toIpa(vocab: Vocab, ids: readonly number[]): string {
  return ids.map((i) => vocab.token(i)).join('');
}

/** Adds a wildcard column (best non-blank token, slightly penalised) used for unknown words. */
export function withWildcard(lp: LogProbs, blank: number): LogProbs {
  const vocab = lp.vocab + 1;
  const data = new Float32Array(lp.frames * vocab);
  for (let t = 0; t < lp.frames; t++) {
    let best = -Infinity;
    for (let v = 0; v < lp.vocab; v++) {
      const value = lp.data[t * lp.vocab + v]!;
      data[t * vocab + v] = value;
      if (v !== blank && value > best) best = value;
    }
    data[t * vocab + lp.vocab] = best - 0.5;
  }
  return { frames: lp.frames, vocab, data };
}

export function buildSlots(vocab: Vocab, words: Word[], variantOf: number[]): Slot[] {
  return words.flatMap((word, wordIndex): Slot[] => {
    const units = word.variants[variantOf[wordIndex]!];
    if (!units) return [{ wordIndex, unit: null, options: [[vocab.size]], chosen: [vocab.size] }];
    return units.map((unit) => {
      const options = unit.realisations.map((r) => toIds(vocab, r)).filter((x): x is number[] => x !== null);
      if (!options[0]) throw new Error(`Model vocabulary lacks tokens for ${unit.arpabet.join(' ')}`);
      return { wordIndex, unit, options, chosen: options[0] };
    });
  });
}

/** Frames on which each slot is emitted; null for slots assumed silent. */
export function alignSlots(lp: LogProbs, slots: Slot[], blank: number): (TokenSpan | null)[] {
  const spans = forcedAlign(lp, slots.flatMap((s) => s.chosen), blank);
  if (!spans) throw new AlignmentError('Audio is too short for the text');
  let next = 0;
  return slots.map((slot) => {
    if (slot.chosen.length === 0) return null;
    const first = spans[next]!.first;
    next += slot.chosen.length;
    return { first, last: spans[next - 1]!.last };
  });
}

export function previousSpan(spans: (TokenSpan | null)[], i: number): TokenSpan | null {
  for (let j = i - 1; j >= 0; j--) if (spans[j]) return spans[j]!;
  return null;
}

export function nextSpan(spans: (TokenSpan | null)[], i: number): TokenSpan | null {
  for (let j = i + 1; j < spans.length; j++) if (spans[j]) return spans[j]!;
  return null;
}

export interface Window {
  from: number;
  to: number;
  before: number[];
  after: number[];
}

/** Frames and context tokens around slots [lo, hi], with `context` neighbours on each side. */
export function windowAround(
  lp: LogProbs,
  slots: Slot[],
  spans: (TokenSpan | null)[],
  lo: number,
  hi: number,
  context = 2,
): Window {
  const start = Math.max(0, lo - context);
  const end = Math.min(slots.length - 1, hi + context);
  const prev = previousSpan(spans, start);
  const next = nextSpan(spans, end);
  const inside = spans.slice(start, end + 1).filter((s): s is TokenSpan => s !== null);
  const head = inside[0];
  const tail = inside[inside.length - 1];
  const from = prev ? Math.floor((prev.last + (head?.first ?? prev.last + 1)) / 2) + 1 : 0;
  const to = next ? Math.floor(((tail?.last ?? next.first - 1) + next.first) / 2) + 1 : lp.frames;
  return {
    from,
    to,
    before: slots.slice(start, lo).flatMap((s) => s.chosen),
    after: slots.slice(hi + 1, end + 1).flatMap((s) => s.chosen),
  };
}
