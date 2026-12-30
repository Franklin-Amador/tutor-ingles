/** Does the audio match the text at all? Compares a greedy decode with the expected sounds. */
import type { Vocab } from '../acoustic/vocab.js';
import type { LogProbs } from '../ctc.js';
import type { Word } from '../g2p/g2p.js';
import { RULES } from '../rules/spanish-l1.js';
import { buildSlots, toIds } from './slots.js';

export const MAX_PHONE_ERROR_RATE = 0.6;

export function greedyDecode(lp: LogProbs, blank: number): number[] {
  const out: number[] = [];
  let last = blank;
  for (let t = 0; t < lp.frames; t++) {
    let best = 0;
    for (let v = 1; v < lp.vocab; v++) {
      if (lp.data[t * lp.vocab + v]! > lp.data[t * lp.vocab + best]!) best = v;
    }
    if (best !== blank && best !== last) out.push(best);
    last = best;
  }
  return out;
}

export function isMismatch(lp: LogProbs, vocab: Vocab, words: Word[]): boolean {
  const heard = greedyDecode(lp, vocab.blank);
  const slots = buildSlots(vocab, words, words.map(() => 0));
  const expected = slots.map((slot) => {
    if (!slot.unit) return null;
    const exact = new Set(slot.options.flat());
    // Typical learner confusions count as half an error, so a strong accent is not rejected.
    const near = new Set(
      RULES.filter((r) => slot.unit!.arpabet.some((a) => r.phones.includes(a.replace(/\d$/, ''))))
        .flatMap((r) => r.alternatives.flatMap((a) => toIds(vocab, a) ?? [])),
    );
    return { exact, near, optional: slot.options.some((o) => o.length === 0) };
  });
  // Edit distance; a wildcard (null) absorbs any number of tokens for free.
  let prev = [0, ...heard.map((_, j) => j + 1)];
  for (const slot of expected) {
    const cur = [prev[0]! + (!slot || slot.optional ? 0 : 1)];
    for (let j = 1; j <= heard.length; j++) {
      const token = heard[j - 1]!;
      if (!slot) {
        cur[j] = Math.min(prev[j]!, cur[j - 1]!, prev[j - 1]!);
        continue;
      }
      const substitution = slot.exact.has(token) ? 0 : slot.near.has(token) ? 0.5 : 1;
      cur[j] = Math.min(prev[j - 1]! + substitution, prev[j]! + (slot.optional ? 0 : 1), cur[j - 1]! + 1);
    }
    prev = cur;
  }
  const errors = prev[heard.length]!;
  const count = expected.filter((s) => s !== null).length;
  if (heard.length === 0) return true;
  return errors / count > MAX_PHONE_ERROR_RATE && errors >= Math.min(3, count);
}
