/** Splits target text into words, expanding simple numbers. */

export interface Token {
  /** Word as shown to the user. */
  text: string;
  /** Lower-case dictionary keys to pronounce; null when the word cannot be evaluated. */
  spoken: string[] | null;
}

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
  'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

export function numberToWords(n: number): string[] {
  if (n < 20) return [ONES[n]!];
  if (n < 100) return n % 10 ? [TENS[Math.floor(n / 10)]!, ONES[n % 10]!] : [TENS[n / 10]!];
  if (n < 1000) {
    const head = [ONES[Math.floor(n / 100)]!, 'hundred'];
    return n % 100 ? [...head, ...numberToWords(n % 100)] : head;
  }
  const head = [...numberToWords(Math.floor(n / 1000)), 'thousand'];
  return n % 1000 ? [...head, ...numberToWords(n % 1000)] : head;
}

function expandNumber(raw: string): string[] | null {
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?$/.exec(raw);
  if (!m) return null;
  const digits = m[1]!.replaceAll(',', '');
  // Leading zeros and huge values have ambiguous readings: do not guess.
  if (digits.length > 6 || (digits.length > 1 && digits.startsWith('0'))) return null;
  const words = numberToWords(Number(digits));
  if (m[2]) words.push('point', ...[...m[2]].map((d) => ONES[Number(d)]!));
  return words;
}

export function tokenize(text: string): Token[] {
  const clean = text.normalize('NFC').replace(/[\u2018\u2019\u02BC]/g, "'");
  const out: Token[] = [];
  for (const chunk of clean.split(/[\s\-\u2013\u2014/]+/)) {
    const word = chunk.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '');
    if (!/[\p{L}\p{N}]/u.test(word)) continue;
    if (/^\d/.test(word)) {
      const words = expandNumber(word);
      if (words) out.push(...words.map((w) => ({ text: w, spoken: [w] })));
      else out.push({ text: word, spoken: null });
      continue;
    }
    const key = word.toLowerCase();
    out.push({ text: word, spoken: /^[a-z'.]+$/.test(key) ? [key] : null });
  }
  return out;
}
