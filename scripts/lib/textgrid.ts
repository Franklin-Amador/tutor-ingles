/** Minimal reader for Praat TextGrid files (long and short text formats, interval tiers). */
export interface Interval {
  start: number;
  end: number;
  label: string;
}

export type Tiers = Map<string, Interval[]>;

export function parseTextGrid(content: string): Tiers {
  // Both formats list the same values in the same order; the long one only adds "key =" labels.
  const values = [...content.matchAll(/"((?:[^"]|"")*)"|(?<![\w[])-?\d+(?:\.\d+)?(?![\w\]])|<exists>/g)].map((m) =>
    m[1] !== undefined ? m[1].replaceAll('""', '"') : m[0],
  );
  let i = 0;
  const next = () => {
    const value = values[i++];
    if (value === undefined) throw new Error('Truncated TextGrid');
    return value;
  };
  if (next() !== 'ooTextFile' || next() !== 'TextGrid') throw new Error('Not a TextGrid file');
  next();
  next();
  if (next() !== '<exists>') return new Map();
  const tiers: Tiers = new Map();
  const count = Number(next());
  for (let t = 0; t < count; t++) {
    const kind = next();
    const name = next();
    next();
    next();
    const size = Number(next());
    const intervals: Interval[] = [];
    for (let k = 0; k < size; k++) {
      if (kind === 'IntervalTier') intervals.push({ start: Number(next()), end: Number(next()), label: next() });
      else {
        next();
        next();
      }
    }
    tiers.set(name.toLowerCase(), intervals);
  }
  return tiers;
}
