/** CTC in the log domain. Frames are 20 ms; the blank is id 0 unless stated otherwise. */
export interface LogProbs {
  frames: number;
  vocab: number;
  /** Row-major [frame][token] natural log probabilities. */
  data: Float32Array;
}

export function logAddExp(a: number, b: number): number {
  if (a === -Infinity) return b;
  if (b === -Infinity) return a;
  const hi = a > b ? a : b;
  const lo = a > b ? b : a;
  return hi + Math.log1p(Math.exp(lo - hi));
}

export function logSoftmax(logits: Float32Array, frames: number, vocab: number): LogProbs {
  if (logits.length !== frames * vocab) throw new Error('logits size does not match dimensions');
  const data = new Float32Array(logits.length);
  for (let t = 0; t < frames; t++) {
    const row = t * vocab;
    let max = -Infinity;
    for (let v = 0; v < vocab; v++) max = Math.max(max, logits[row + v]!);
    let sum = 0;
    for (let v = 0; v < vocab; v++) sum += Math.exp(logits[row + v]! - max);
    const norm = max + Math.log(sum);
    for (let v = 0; v < vocab; v++) data[row + v] = logits[row + v]! - norm;
  }
  return { frames, vocab, data };
}

function extend(target: readonly number[], blank: number): number[] {
  const states = [blank];
  for (const id of target) states.push(id, blank);
  return states;
}

/** ln P(target | frames [from, to)) summed over all alignments. -Infinity if it cannot fit. */
export function ctcLogLikelihood(
  lp: LogProbs,
  target: readonly number[],
  from = 0,
  to = lp.frames,
  blank = 0,
): number {
  if (to <= from) return target.length === 0 ? 0 : -Infinity;
  const states = extend(target, blank);
  const n = states.length;
  let prev = new Float64Array(n).fill(-Infinity);
  let cur = new Float64Array(n);
  const at = (t: number, id: number) => lp.data[t * lp.vocab + id]!;
  prev[0] = at(from, blank);
  if (n > 1) prev[1] = at(from, states[1]!);
  for (let t = from + 1; t < to; t++) {
    for (let s = 0; s < n; s++) {
      let acc = prev[s]!;
      if (s >= 1) acc = logAddExp(acc, prev[s - 1]!);
      // A blank may be skipped only between two different labels.
      if (s >= 2 && states[s] !== blank && states[s] !== states[s - 2]) acc = logAddExp(acc, prev[s - 2]!);
      cur[s] = acc + at(t, states[s]!);
    }
    [prev, cur] = [cur, prev];
  }
  return n > 1 ? logAddExp(prev[n - 1]!, prev[n - 2]!) : prev[0]!;
}

export interface TokenSpan {
  /** First and last frame (inclusive) on which the best path emits this token. */
  first: number;
  last: number;
}

/** Viterbi forced alignment. Returns null when the target cannot fit in the frames. */
export function forcedAlign(lp: LogProbs, target: readonly number[], blank = 0): TokenSpan[] | null {
  const states = extend(target, blank);
  const n = states.length;
  const T = lp.frames;
  if (T === 0) return target.length === 0 ? [] : null;
  const back = new Int32Array(T * n);
  let prev = new Float64Array(n).fill(-Infinity);
  let cur = new Float64Array(n);
  const at = (t: number, id: number) => lp.data[t * lp.vocab + id]!;
  prev[0] = at(0, blank);
  if (n > 1) prev[1] = at(0, states[1]!);
  for (let t = 1; t < T; t++) {
    for (let s = 0; s < n; s++) {
      let best = prev[s]!;
      let arg = s;
      if (s >= 1 && prev[s - 1]! > best) {
        best = prev[s - 1]!;
        arg = s - 1;
      }
      if (s >= 2 && states[s] !== blank && states[s] !== states[s - 2] && prev[s - 2]! > best) {
        best = prev[s - 2]!;
        arg = s - 2;
      }
      cur[s] = best + at(t, states[s]!);
      back[t * n + s] = arg;
    }
    [prev, cur] = [cur, prev];
  }
  let s = n > 1 && prev[n - 2]! > prev[n - 1]! ? n - 2 : n - 1;
  if (prev[s] === -Infinity) return null;
  const spans: TokenSpan[] = target.map(() => ({ first: -1, last: -1 }));
  for (let t = T - 1; t >= 0; t--) {
    if (s % 2 === 1) {
      const span = spans[(s - 1) / 2]!;
      if (span.last < 0) span.last = t;
      span.first = t;
    }
    if (t > 0) s = back[t * n + s]!;
  }
  return spans.some((x) => x.first < 0) ? null : spans;
}
