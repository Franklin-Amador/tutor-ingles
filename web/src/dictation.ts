/** Compares what the learner typed with the sentence they heard, word by word. */
export type Part = { kind: 'ok' | 'missing' | 'extra' | 'changed'; expected: string; typed: string };

export interface Comparison {
  parts: Part[];
  correct: number;
  total: number;
  extra: number;
  perfect: boolean;
}

type Side = 'expected' | 'typed';

interface Word {
  text: string;
  /** Lower case, without diacritics or apostrophes. */
  key: string;
  /** Every spelled-out reading of the word, as letters without spaces. */
  forms: string[];
}

const MAX_GROUP = 4;

/** Contractions typed without the apostrophe. Left out: the ones that are other words (were, well, ill…). */
const BARE = new Map(
  (
    "i'm i've you're you've you'll you'd he's he'd she's it's it'll it'd we've they're they've they'll they'd " +
    "that's that'll what's what'll where's who's who'll there's there'll here's how's let's " +
    "don't doesn't didn't isn't aren't wasn't weren't won't can't couldn't wouldn't shouldn't haven't hasn't " +
    "hadn't mustn't needn't shan't would've could've should've must've"
  )
    .split(' ')
    .map((word) => [word.replaceAll("'", ''), word]),
);

const ONES = (
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen ' +
  'sixteen seventeen eighteen nineteen'
).split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');

const spellNumber = (n: number) => (n < 20 ? ONES[n]! : TENS[Math.floor(n / 10) - 2]! + (n % 10 ? ONES[n % 10]! : ''));

const NEGATED: Record<string, string> = { "won't": 'willnot', "can't": 'cannot', "shan't": 'shallnot' };
const SUFFIXES: [string, string][] = [["'m", 'am'], ["'re", 'are'], ["'ve", 'have'], ["'ll", 'will']];

/** Full readings of a lower-case word with apostrophes. */
function expansions(word: string, side: Side): string[] {
  if (NEGATED[word]) return [NEGATED[word]];
  if (word === "let's") return ['letus'];
  const join = (cut: number, endings: string[]) => {
    const stem = word.slice(0, -cut);
    const stems = [stem.replaceAll("'", ''), ...expansions(stem, side)];
    return stems.flatMap((s) => endings.map((e) => s + e));
  };
  if (word.endsWith("n't")) return join(3, ['not']);
  for (const [suffix, full] of SUFFIXES) if (word.endsWith(suffix)) return join(suffix.length, [full]);
  // Our own sentences only use 's for "is" and 'd for "would"; the learner may mean either.
  if (word.endsWith("'s")) return join(2, side === 'typed' ? ['is', 'has'] : ['is']);
  if (word.endsWith("'d")) return join(2, side === 'typed' ? ['would', 'had'] : ['would']);
  return [];
}

function words(text: string, side: Side): Word[] {
  return (
    text
      // Before anything else: Spanish keyboards type don´t, and Unicode normalisation would break it.
      .replace(/[’‘ʼ´`′]/g, "'")
      .split(/[^\p{L}\p{M}\p{N}']+/u)
      .map((token) => token.replace(/^'+|'+$/g, ''))
      .filter(Boolean)
      .map((token) => {
        const lower = token.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
        const key = lower.replaceAll("'", '');
        const forms = [key, ...expansions(lower, side)];
        if (side === 'typed') {
          const contraction = BARE.get(lower);
          if (contraction) forms.push(...expansions(contraction, side));
          if (/^\d{1,2}$/.test(lower)) forms.push(spellNumber(Number(lower)));
        }
        return { text: token, key, forms: [...new Set(forms)] };
      })
  );
}

/** readings[i][n - 1]: every way to read the n words starting at i, written together. */
function readings(list: Word[]): Set<string>[][] {
  return list.map((_, i) => {
    let joined = [''];
    return list.slice(i, i + MAX_GROUP).map((word) => {
      joined = joined.flatMap((start) => word.forms.map((form) => start + form));
      return new Set(joined);
    });
  });
}

function shareReading(a: Set<string>, b: Set<string>): boolean {
  for (const reading of a) if (b.has(reading)) return true;
  return false;
}

/** 1 for equal words, 0 for nothing in common (Levenshtein distance over the longer length). */
function similarity(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return 1 - row[b.length]! / Math.max(a.length, b.length, 1);
}

const text = (list: Word[]) => list.map((w) => w.text).join(' ');

/** Cheapest alignment: equal groups cost nothing; missing, extra and changed words cost about one. */
function align(expected: Word[], typed: Word[]): Part[] {
  const a = readings(expected);
  const b = readings(typed);
  const n = expected.length;
  const m = typed.length;
  // cost[i][j] and step[i][j] describe the best alignment of the words from i and from j onwards.
  const cost = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const step = Array.from({ length: n + 1 }, () => new Array<[number, number]>(m + 1).fill([0, 0]));

  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      if (i === n && j === m) continue;
      let best = Infinity;
      let taken: [number, number] = [0, 0];
      const consider = (k: number, l: number, price: number) => {
        const total = price + cost[i + k]![j + l]!;
        if (total < best - 1e-9) {
          best = total;
          taken = [k, l];
        }
      };
      if (i < n && j < m) {
        const same = shareReading(a[i]![0]!, b[j]![0]!);
        consider(1, 1, same ? 0 : 1 + (1 - similarity(expected[i]!.key, typed[j]!.key)) * 0.9);
      }
      if (i < n) consider(1, 0, 1);
      if (j < m) consider(0, 1, 1);
      for (let k = 1; i < n && j < m && k <= a[i]!.length; k++) {
        for (let l = 1; l <= b[j]!.length; l++) {
          // The tiny price makes groups appear only when word-by-word matching cannot do it.
          if (k + l > 2 && shareReading(a[i]![k - 1]!, b[j]![l - 1]!)) consider(k, l, (k + l - 2) * 1e-6);
        }
      }
      cost[i]![j] = best;
      step[i]![j] = taken;
    }
  }

  const parts: Part[] = [];
  for (let i = 0, j = 0; i < n || j < m; ) {
    const [k, l] = step[i]![j]!;
    const equal = k > 0 && l > 0 && shareReading(a[i]![k - 1]!, b[j]![l - 1]!);
    parts.push({
      kind: equal ? 'ok' : k === 0 ? 'extra' : l === 0 ? 'missing' : 'changed',
      expected: text(expected.slice(i, i + k)),
      typed: text(typed.slice(j, j + l)),
    });
    i += k;
    j += l;
  }
  return parts;
}

export function compareSentence(expected: string, typed: string): Comparison {
  const wanted = words(expected, 'expected');
  const given = words(typed, 'typed');
  const letters = (list: Word[]) => list.map((w) => w.key).join('');
  let parts = align(wanted, given);
  // Only the spaces differ, over more words than a group can hold.
  if (parts.some((p) => p.kind !== 'ok') && letters(wanted) === letters(given)) {
    parts = [{ kind: 'ok', expected: text(wanted), typed: text(given) }];
  }
  const count = (s: string) => (s ? s.split(' ').length : 0);
  return {
    parts,
    correct: parts.reduce((n, p) => n + (p.kind === 'ok' ? count(p.expected) : 0), 0),
    total: wanted.length,
    extra: parts.reduce((n, p) => n + (p.kind === 'extra' ? count(p.typed) : 0), 0),
    perfect: parts.every((p) => p.kind === 'ok'),
  };
}
