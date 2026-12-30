/** Which confusions are plausible for a given unit. */
import type { Vocab } from '../acoustic/vocab.js';
import { VOWELS, baseOf, stressOf } from '../g2p/arpabet.js';
import type { Unit } from '../g2p/g2p.js';
import { RULES, RULES_BY_ID, type Rule } from '../rules/spanish-l1.js';
import { toIds, type Slot } from './slots.js';

export interface Candidate {
  rule: Rule;
  /** Token ids replacing the unit. */
  tokens: number[];
  /** For insertions: every token that would count as the inserted sound. */
  inserted: number[];
}

const GENERIC_DELETION: Rule = {
  id: 'deletion', kind: 'deletion', phones: [], position: 'any', alternatives: [], annotated: [], impact: 4,
  title: 'Sonido omitido', examples: [], tip: 'Pronuncia todos los sonidos de la palabra, sin saltarte esta consonante.',
};
RULES_BY_ID.set(GENERIC_DELETION.id, GENERIC_DELETION);

/**
 * Whether the final t/d is really the -ed suffix, judged by sound. After an unstressed vowel the
 * suffix only exists following t/d ("wanted", but not "hundred", "sacred", "naked", "wicked"), and
 * in "bed" or "shed" the "e" is the vowel itself.
 */
function isEdSuffix(word: string, before: string | undefined, beforeThat: string | undefined): boolean {
  if (!/[^e]ed$/.test(word) || !before) return false;
  if (baseOf(before) === 'EH') return false;
  if (stressOf(before) === 0 && ['AH', 'IH'].includes(baseOf(before))) {
    return beforeThat === 'T' || beforeThat === 'D';
  }
  return true;
}

function applies(
  rule: Rule,
  unit: Unit,
  word: string,
  earlier: string[],
  next: Unit | null,
): boolean {
  const phone = unit.arpabet[0]!;
  if (!rule.phones.includes(baseOf(phone))) return false;
  if (rule.stressed !== undefined && rule.stressed !== (stressOf(phone) !== 0)) return false;
  const before = earlier[earlier.length - 1];
  if (rule.spelling?.source === 'ed$') {
    if (!isEdSuffix(word, before, earlier[earlier.length - 2])) return false;
  } else if (rule.spelling && !rule.spelling.test(word)) return false;
  if (rule.position === 'final' && !unit.wordFinal) return false;
  if (rule.position === 'initial-cluster') {
    if (!unit.wordInitial || unit.wordFinal || !next || VOWELS.has(baseOf(next.arpabet[0]!))) return false;
  }
  // After /ɪd/ or /əd/ the syllable is already there.
  if (rule.id === 'ed-syllable' && before && stressOf(before) === 0 && ['AH', 'IH'].includes(baseOf(before))) return false;
  return true;
}

export function candidatesFor(vocab: Vocab, slots: Slot[], index: number, word: string): Candidate[] {
  const slot = slots[index]!;
  const unit = slot.unit;
  if (!unit) return [];
  const sameWord = (i: number) => (slots[i]?.wordIndex === slot.wordIndex ? slots[i]!.unit : null);
  // Dictionary phones of this word that precede the unit.
  const earlier = slots.slice(0, index).flatMap((s) => (s.wordIndex === slot.wordIndex ? (s.unit?.arpabet ?? []) : []));
  const next = sameWord(index + 1);
  const lower = word.toLowerCase();
  const accepted = new Set(slot.options.map((o) => o.join(',')));
  const seen = new Set<string>();
  const out: Candidate[] = [];
  const add = (rule: Rule, tokens: number[] | null, inserted: number[] = []) => {
    if (!tokens || accepted.has(tokens.join(',')) || seen.has(tokens.join(','))) return;
    seen.add(tokens.join(','));
    out.push({ rule, tokens, inserted });
  };

  if (unit.arpabet.length > 1) {
    const [vowel, consonant] = unit.arpabet as [string, string];
    if (consonant === 'R') {
      const split = unit.realisations.find((r) => r.length === 2 && r[1] === 'ɹ');
      for (const trill of ['r', 'ɾ']) if (split) add(RULES_BY_ID.get('r')!, toIds(vocab, [split[0]!, trill]));
    } else if (unit.wordFinal && baseOf(vowel) === 'AH') {
      add(RULES_BY_ID.get('final-deletion')!, toIds(vocab, ['ə']));
    }
    return out;
  }

  let deletion: Rule | undefined;
  for (const rule of RULES) {
    if (!applies(rule, unit, lower, earlier, next)) continue;
    if (rule.kind === 'deletion') {
      deletion ??= rule;
    } else if (rule.kind === 'substitution') {
      for (const alternative of rule.alternatives) add(rule, toIds(vocab, alternative));
    } else {
      const vowels = rule.alternatives.map((a) => toIds(vocab, a)).filter((x): x is number[] => x !== null);
      const inserted = vowels.flat();
      for (const vowel of vowels) add(rule, [...vowel, ...slot.chosen], inserted);
    }
  }
  // Vowel omission is not checked: unstressed vowels are too often legitimately dropped.
  if (!deletion && !VOWELS.has(baseOf(unit.arpabet[0]!))) deletion = GENERIC_DELETION;
  if (deletion) add(deletion, []);
  return out;
}
