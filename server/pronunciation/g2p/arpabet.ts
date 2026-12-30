/** ARPAbet (CMUdict) to the acoustic model's IPA tokens, with acceptable realisations. */

/** A realisation is a sequence of model tokens; an empty sequence means "may be silent". */
export type Realisation = string[];

export const VOWELS = new Set([
  'AA', 'AE', 'AH', 'AO', 'AW', 'AY', 'EH', 'ER', 'EY', 'IH', 'IY', 'OW', 'OY', 'UH', 'UW',
]);

export function baseOf(arpabet: string): string {
  return arpabet.replace(/\d$/, '');
}

export function stressOf(arpabet: string): number | null {
  const m = /\d$/.exec(arpabet);
  return m ? Number(m[0]) : null;
}

const r = (...items: string[]): Realisation[] => items.map((s) => (s === '' ? [] : s.split(' ')));

const CONSONANTS: Record<string, Realisation[]> = {
  B: r('b'), D: r('d'), F: r('f'), G: r('ɡ'), HH: r('h', 'ɦ'), K: r('k'), L: r('l', 'ɫ'),
  M: r('m'), N: r('n'), NG: r('ŋ'), P: r('p'), R: r('ɹ'), S: r('s'), SH: r('ʃ'), T: r('t', 'ʔ'),
  V: r('v'), W: r('w'), Y: r('j'), Z: r('z'), ZH: r('ʒ'), TH: r('θ'), DH: r('ð'),
  CH: r('tʃ', 't ʃ'), JH: r('dʒ', 'd ʒ'),
};

/** Acceptable realisations of one dictionary phone, canonical first. */
export function realisationsFor(arpabet: string, wordFinal: boolean): Realisation[] {
  const base = baseOf(arpabet);
  const unstressed = stressOf(arpabet) === 0;
  const consonant = CONSONANTS[base];
  if (consonant) return consonant;
  switch (base) {
    case 'AA': return r('ɑː', 'ɑ', 'ɔː', 'ɔ', 'ɒ');
    case 'AE': return r('æ');
    case 'AH': return unstressed ? r('ə', 'ɐ', 'ᵻ', 'ɪ', 'ʌ') : r('ʌ', 'ɐ');
    case 'AO': return r('ɔː', 'ɔ', 'ɑː', 'ɑ', 'ɒ');
    case 'AW': return r('aʊ');
    case 'AY': return r('aɪ');
    case 'EH': return r('ɛ', 'e');
    case 'ER': return unstressed ? r('ɚ', 'ə ɹ', 'ɜː') : r('ɜː', 'ɚ', 'ɜː ɹ', 'ə ɹ');
    case 'EY': return r('eɪ');
    case 'IH': return unstressed ? r('ɪ', 'ᵻ', 'ə', 'ɨ') : r('ɪ');
    case 'IY':
      if (!unstressed) return r('iː');
      return wordFinal ? r('i', 'iː', 'ɪ') : r('i', 'iː');
    case 'OW': return unstressed ? r('oʊ', 'əʊ', 'ə', 'o') : r('oʊ', 'əʊ');
    case 'OY': return r('ɔɪ');
    case 'UH': return unstressed ? r('ʊ', 'ə') : r('ʊ');
    case 'UW': return unstressed ? r('uː', 'u', 'ʊ', 'ə') : r('uː', 'u');
    default: throw new Error(`Unknown ARPAbet phone: ${arpabet}`);
  }
}

/** Vowel + consonant pairs the model may emit as one token. Returns null if not mergeable. */
export function mergedRealisations(first: string, second: string): Realisation[] | null {
  const a = baseOf(first);
  const unstressed = stressOf(first) === 0;
  if (second === 'R') {
    if (a === 'AA') return r('ɑːɹ', 'ɑː ɹ', 'ɑ ɹ');
    if (a === 'AO') return r('ɔːɹ', 'oːɹ', 'ɔː ɹ', 'oʊ ɹ', 'ɔ ɹ');
    if (a === 'EH') return r('ɛɹ', 'ɛ ɹ', 'e ɹ');
    if (a === 'IH' || a === 'IY') return r('ɪɹ', 'ɪ ɹ', 'iː ɹ', 'i ɹ');
    if (a === 'UH') return r('ʊɹ', 'ʊ ɹ');
  }
  if (second === 'L' && a === 'AH' && unstressed) return r('əl', 'ə l', 'ə ɫ', 'ʌ l', 'l');
  return null;
}
