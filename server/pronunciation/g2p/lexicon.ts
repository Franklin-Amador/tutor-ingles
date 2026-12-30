import { dictionary } from 'cmu-pronouncing-dictionary';

const words = dictionary as Record<string, string | undefined>;

/** Weak forms of function words that CMUdict does not list (or lists only in part). */
const WEAK_FORMS: Record<string, string[]> = {
  a: ['AH0'], an: ['AH0 N'], the: ['DH AH0', 'DH IY0'], to: ['T AH0', 'T UH0'], of: ['AH0 V', 'AH0'],
  and: ['AH0 N D', 'AH0 N', 'AE1 N'], for: ['F ER0'], can: ['K AH0 N'], you: ['Y AH0'],
  your: ['Y ER0'], are: ['ER0'], or: ['ER0'], was: ['W AH0 Z'], were: ['W ER0'], at: ['AH0 T'],
  from: ['F R AH0 M'], that: ['DH AH0 T'], than: ['DH AH0 N'], as: ['AH0 Z'], but: ['B AH0 T'],
  have: ['AH0 V', 'HH AH0 V'], has: ['AH0 Z', 'HH AH0 Z'], had: ['AH0 D', 'HH AH0 D'],
  some: ['S AH0 M'], them: ['DH AH0 M', 'AH0 M'], him: ['IH0 M'], her: ['ER0', 'HH ER0'],
  his: ['IH0 Z'], do: ['D AH0'], does: ['D AH0 Z'], would: ['W AH0 D'], should: ['SH AH0 D'],
  could: ['K AH0 D'], will: ['W AH0 L'], am: ['AH0 M'], us: ['AH0 S'],
};

/** All pronunciations of a word as ARPAbet phone lists; empty when unknown. Never guesses. */
export function pronunciations(word: string): string[][] {
  const found: string[] = [];
  if (Object.hasOwn(words, word)) found.push(words[word]!);
  // Variants are numbered word(1), word(2)… and the numbering may have gaps.
  for (let i = 1; i <= 9; i++) {
    const key = `${word}(${i})`;
    if (Object.hasOwn(words, key)) found.push(words[key]!);
  }
  if (found.length === 0) return [];
  if (Object.hasOwn(WEAK_FORMS, word)) found.push(...WEAK_FORMS[word]!);
  return [...new Set(found)].map((p) => p.split(' '));
}
