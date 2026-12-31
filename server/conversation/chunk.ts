/** A short piece of the user's own sentence around a word, for them to repeat. */
import { g2p } from '../pronunciation/g2p/g2p.js';

export interface Chunk {
  text: string;
  /** Position of the focus word inside the chunk. */
  wordIndex: number;
}

const TARGET = 5;
const MAX_WORDS = 7;
const MIN_PHONES = 6;
const DANGLING = new Set(['a', 'an', 'the', 'to', 'of', 'and', 'or', 'but', 'my', 'your', 'in', 'on', 'at', 'with', 'for', 'near', 'by', 'from', 'about', 'into']);

const phones = (text: string) =>
  g2p(text).reduce((n, w) => n + (w.variants[0]?.reduce((m, u) => m + u.arpabet.length, 0) ?? 0), 0);

/**
 * @param transcript the sentence as recognised.
 * @param index word position as the evaluator counts words.
 * @returns null when the sentence has fewer than 3 words or 6 sounds.
 */
export function extractChunk(transcript: string, index: number): Chunk | null {
  // Words as the evaluator sees them, grouped by punctuation clause.
  const clauses = transcript.split(/(?<=[.!?;:,])\s+/).map((c) => g2p(c).map((w) => w.text));
  const words = clauses.flat();
  if (index < 0 || index >= words.length) return null;
  let first = 0;
  let last = words.length;
  let offset = 0;
  for (const clause of clauses) {
    // Stay inside the clause when it is long enough to be evaluated on its own.
    if (index >= offset && index < offset + clause.length && clause.length >= 3) {
      first = offset;
      last = offset + clause.length;
    }
    offset += clause.length;
  }
  if (last - first < 3) return null;
  let start = Math.max(first, index - 2);
  let end = Math.min(last, start + TARGET);
  start = Math.max(first, Math.min(start, end - TARGET));
  const grow = () => {
    if (end - start >= MAX_WORDS) return false;
    if (end < last) end++;
    else if (start > first) start--;
    else return false;
    return true;
  };
  while (end - start < MAX_WORDS && end < last && DANGLING.has(words[end - 1]!.toLowerCase())) end++;
  while (end - start > 3 && end - 1 > index && DANGLING.has(words[end - 1]!.toLowerCase())) end--;
  while (phones(words.slice(start, end).join(' ')) < MIN_PHONES) if (!grow()) return null;
  return { text: words.slice(start, end).join(' '), wordIndex: index - start };
}
