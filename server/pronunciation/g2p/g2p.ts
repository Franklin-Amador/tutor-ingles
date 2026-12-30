import { VOWELS, baseOf, mergedRealisations, realisationsFor, stressOf, type Realisation } from './arpabet.js';
import { pronunciations } from './lexicon.js';
import { tokenize } from './text.js';

/** The unit that gets scored: one dictionary phone, or two merged into one (r-coloured, syllabic l). */
export interface Unit {
  arpabet: string[];
  realisations: Realisation[];
  wordInitial: boolean;
  wordFinal: boolean;
}

export interface Word {
  text: string;
  /** Alternative pronunciations, each a list of units. Empty means "no evaluada". */
  variants: Unit[][];
}

export function unitsFor(phones: string[]): Unit[] {
  const units: Unit[] = [];
  for (let i = 0; i < phones.length; i++) {
    const phone = phones[i]!;
    const next = phones[i + 1];
    // "R" followed by a vowel starts the next syllable, but the model still often merges it,
    // so merging does not depend on what follows.
    const merged = next ? mergedRealisations(phone, next) : null;
    const size = merged ? 2 : 1;
    const wordFinal = i + size === phones.length;
    units.push({
      arpabet: phones.slice(i, i + size),
      realisations: merged ?? realisationsFor(phone, wordFinal),
      wordInitial: i === 0,
      wordFinal,
    });
    i += size - 1;
  }
  return units;
}

function addRealisations(unit: Unit, extra: Realisation[]): Unit {
  return { ...unit, realisations: [...unit.realisations, ...extra] };
}

const startsWithVowel = (unit: Unit | undefined) => !!unit && VOWELS.has(baseOf(unit.arpabet[0]!));
const endsInVowelOrR = (unit: Unit | undefined) => {
  if (!unit) return false;
  const last = unit.arpabet[unit.arpabet.length - 1]!;
  return last === 'R' || VOWELS.has(baseOf(last));
};

/** American flapping of t/d, and silent t after n ("twenty"). Works across word boundaries. */
function applyContext(units: Unit[], prevWord: Unit[] | undefined, nextWord: Unit[] | undefined): Unit[] {
  return units.map((unit, i) => {
    const base = unit.arpabet[0]!;
    if (unit.arpabet.length !== 1 || (base !== 'T' && base !== 'D')) return unit;
    const prev = units[i - 1] ?? prevWord?.[prevWord.length - 1];
    const next = units[i + 1] ?? nextWord?.[0];
    if (!startsWithVowel(next)) return unit;
    const unstressedNext = stressOf(next!.arpabet[0]!) === 0 || unit.wordFinal;
    if (!unstressedNext) return unit;
    if (endsInVowelOrR(prev)) return addRealisations(unit, [['ɾ']]);
    if (base === 'T' && prev?.arpabet[0] === 'N') return addRealisations(unit, [['ɾ'], []]);
    return unit;
  });
}

export function g2p(text: string): Word[] {
  const words = tokenize(text).map((token): Word => {
    const variants = token.spoken ? pronunciations(token.spoken[0]!).map(unitsFor) : [];
    return { text: token.text, variants };
  });
  return words.map((word, i) => ({
    text: word.text,
    variants: word.variants.map((units) =>
      applyContext(units, words[i - 1]?.variants[0], words[i + 1]?.variants[0]),
    ),
  }));
}
