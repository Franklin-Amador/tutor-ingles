/**
 * Turns the two phone strings of the KoelLabs/EpaDB copy into manifest labels.
 *
 * Each row has `g2p` (what was expected) and `ipa` (what the annotators heard), without boundaries
 * between them, so the two are aligned here by sound similarity. This is an approximation of the
 * original annotation, with these choices:
 * - allophones a teacher would accept count as correct (ACCEPTED below, flap and aspiration
 *   included); "t"/"d" before "r" may be affricated; "æ" may be a schwa in weak forms;
 * - a diphthong is judged on its first half only (no rule looks at glides);
 * - "β" is a b/v confusion; anything without an ARPAbet equivalent is "err".
 *
 * Known defect of that copy: it writes both a correct /θ/ and an aspirated t as "θʰ", so its
 * labels for "th" are not reliable. Measure "th" on L2-ARCTIC.
 */
import type { PhoneLabel } from './manifest.js';

const ARPA: Record<string, string> = {
  ɪ: 'IH', ʌ: 'AH', t: 'T', n: 'N', l: 'L', ɹ: 'R', m: 'M', s: 'S', ð: 'DH', i: 'IY', ɝ: 'ER', k: 'K', u: 'UW',
  d: 'D', z: 'Z', æ: 'AE', ɛ: 'EH', ɔ: 'AO', p: 'P', ɑ: 'AA', w: 'W', f: 'F', j: 'Y', h: 'HH', ʃ: 'SH', ɡ: 'G',
  v: 'V', b: 'B', ŋ: 'NG', θ: 'TH', tʃ: 'CH', dʒ: 'JH', ʒ: 'ZH', ʊ: 'UH', a: 'AA', o: 'OW', e: 'EY', ə: 'AH',
};
const DIPHTHONGS: Record<string, string> = { 'a ɪ': 'AY', 'a ʊ': 'AW', 'ɔ ɪ': 'OY', 'e ɪ': 'EY', 'o ʊ': 'OW' };
/** Realisations accepted for an expected sound, besides the sound itself. */
const ACCEPTED: Record<string, string> = {
  t: 't tʰ θʰ ɾ', d: 'd ɾ', k: 'k kʰ', p: 'p pʰ', ʃ: 'ʃ sʰ', θ: 'θ θʰ', ʌ: 'ʌ ə ɪ', ɝ: 'ɝ ə ɹ', ɹ: 'ɹ ɝ ə',
  ɔ: 'ɔ ɑ', ɑ: 'ɑ ɔ',
};
const WEAK_WORDS = new Set(['and', 'an', 'at', 'as', 'that', 'than', 'have', 'has', 'had', 'can', 'am']);
const VOWELS = new Set('ɪiɛeæaɑʌəɔoʊuɝ');
/** Sounds that are likely to replace one another, which the alignment should prefer to pair. */
const NEAR = [
  'z s ʃ ʒ', 'ʃ s tʃ ʒ dʒ', 'ð d θ t ɾ', 'θ t s f d', 'v b β f', 'ɪ i e ɛ', 'æ a ɛ ɑ ʌ', 'ʌ a ə ɑ ɔ o ɛ u æ',
  'ʊ u o', 'ɝ ɛ ɹ ɔ ə', 'dʒ tʃ ʃ ʒ j', 'j ʒ dʒ i ʃ', 'h x', 'ŋ n m', 'ɡ ɣ k', 'k ɡ x', 't d ɾ θ ð', 'd t ð ɾ',
  'p b f', 'b β v p', 'ɹ r ɾ ɝ', 'w ɡ ɣ u', 'ɔ o ɑ a', 'ɑ o ɔ a',
].map((group) => new Set(group.split(' ')));

export const tokens = (phones: string): string[] => phones.replaceAll(' ', '').match(/(?:tʃ|dʒ|.)ʰ?/gu) ?? [];

const plain = (token: string) => token.replace(/ʰ+$/u, '');

function cost(a: string, b: string): number {
  const x = plain(a);
  const y = plain(b);
  if (x === y) return 0;
  if (NEAR.some((group) => group.has(x) && group.has(y))) return 0.5;
  return VOWELS.has(x[0]!) === VOWELS.has(y[0]!) ? 0.9 : 1.7;
}

const GAP = 0.8;

/** Pairs of (expected, heard); null on one side for an omission or an insertion. */
export function align(expected: string[], heard: string[]): [string | null, string | null][] {
  const d: number[][] = Array.from({ length: expected.length + 1 }, () => []);
  for (let i = 0; i <= expected.length; i++) {
    for (let j = 0; j <= heard.length; j++) {
      const options = [
        ...(i && j ? [d[i - 1]![j - 1]! + cost(expected[i - 1]!, heard[j - 1]!)] : []),
        ...(i ? [d[i - 1]![j]! + GAP] : []),
        ...(j ? [d[i]![j - 1]! + GAP] : []),
      ];
      d[i]![j] = options.length ? Math.min(...options) : 0;
    }
  }
  const out: [string | null, string | null][] = [];
  const is = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  for (let i = expected.length, j = heard.length; i || j; ) {
    if (i && j && is(d[i]![j]!, d[i - 1]![j - 1]! + cost(expected[i - 1]!, heard[j - 1]!))) {
      out.push([expected[--i]!, heard[--j]!]);
    } else if (i && is(d[i]![j]!, d[i - 1]![j]! + GAP)) out.push([expected[--i]!, null]);
    else out.push([null, heard[--j]!]);
  }
  return out.reverse();
}

function actual(expected: string, heard: string): string {
  if (heard === 'β') return { v: 'B', b: 'V' }[expected] ?? 'err';
  if (heard === 'sʰ') return 'SH';
  if (heard === 'θʰ') return 'TH';
  return ARPA[plain(heard)] ?? 'err';
}

function arpa(token: string): string {
  const symbol = ARPA[token];
  if (!symbol) throw new Error(`Unknown expected sound "${token}".`);
  return symbol;
}

export function labelsFor(text: string, g2p: string, ipa: string): PhoneLabel[] {
  const pairs = align(tokens(g2p), tokens(ipa));
  const weak = text.split(' ').some((word) => WEAK_WORDS.has(word));
  const labels: PhoneLabel[] = [];
  for (let i = 0; i < pairs.length; i++) {
    const [e, a] = pairs[i]!;
    if (e === null) {
      labels.push({ expected: null, label: 'insertion', actual: actual('', a!) });
      continue;
    }
    const next = pairs[i + 1]?.[0] ?? null;
    const diphthong = DIPHTHONGS[`${e} ${next}`];
    if (diphthong) {
      labels.push(
        a === null ? { expected: diphthong, label: 'deletion' }
        : plain(a) === e ? { expected: diphthong, label: 'correct' }
        : { expected: diphthong, label: 'substitution', actual: actual(e, a) },
      );
      i++;
      continue;
    }
    const accepted = new Set((ACCEPTED[e] ?? e).split(' '));
    if (next === 'ɹ' && e === 't') accepted.add('tʃ');
    if (next === 'ɹ' && e === 'd') accepted.add('dʒ');
    if (e === 'æ' && weak) accepted.add('ə');
    labels.push(
      a === null ? { expected: arpa(e), label: 'deletion' }
      : accepted.has(a) ? { expected: arpa(e), label: 'correct' }
      : { expected: arpa(e), label: 'substitution', actual: actual(e, a) },
    );
  }
  return labels;
}
