import { describe, expect, it } from 'vitest';
import { ctcLogLikelihood, forcedAlign, logSoftmax, type LogProbs } from '../server/pronunciation/ctc.js';

function random(seed: number) {
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}

function lattice(seed: number, frames: number, vocab: number): LogProbs {
  const next = random(seed);
  return logSoftmax(Float32Array.from({ length: frames * vocab }, () => next() * 6 - 3), frames, vocab);
}

const collapse = (path: number[]) => path.filter((v, i) => v !== 0 && v !== path[i - 1]);

function* paths(frames: number, vocab: number): Generator<number[]> {
  for (let code = 0; code < vocab ** frames; code++) {
    yield Array.from({ length: frames }, (_, t) => Math.floor(code / vocab ** t) % vocab);
  }
}

function brute(lp: LogProbs, target: number[]) {
  let total = 0;
  let best = -Infinity;
  for (const path of paths(lp.frames, lp.vocab)) {
    if (collapse(path).join() !== target.join()) continue;
    const logp = path.reduce((sum, v, t) => sum + lp.data[t * lp.vocab + v]!, 0);
    total += Math.exp(logp);
    best = Math.max(best, logp);
  }
  return { total: Math.log(total), best };
}

describe('ctc', () => {
  const targets = [[], [1], [2], [1, 2], [1, 1], [2, 1, 2], [1, 1, 1]];

  it('matches brute-force enumeration', () => {
    for (let seed = 1; seed <= 5; seed++) {
      for (let frames = 1; frames <= 6; frames++) {
        const lp = lattice(seed * 977, frames, 3);
        for (const target of targets) {
          const expected = brute(lp, target).total;
          const actual = ctcLogLikelihood(lp, target);
          if (expected === -Infinity) expect(actual).toBe(-Infinity);
          else expect(actual).toBeCloseTo(expected, 5);
        }
      }
    }
  });

  it('forced alignment follows the most probable path', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const lp = lattice(seed * 131, 6, 3);
      for (const target of targets.slice(1)) {
        const spans = forcedAlign(lp, target);
        const { best } = brute(lp, target);
        if (best === -Infinity) {
          expect(spans).toBeNull();
          continue;
        }
        const path = new Array<number>(lp.frames).fill(0);
        spans!.forEach((s, i) => path.fill(target[i]!, s.first, s.last + 1));
        expect(collapse(path)).toEqual(target);
        expect(path.reduce((sum, v, t) => sum + lp.data[t * 3 + v]!, 0)).toBeCloseTo(best, 5);
      }
    }
  });

  it('stays finite on long inputs', () => {
    const lp = lattice(7, 1500, 40);
    expect(Number.isFinite(ctcLogLikelihood(lp, Array.from({ length: 200 }, (_, i) => 1 + (i % 39))))).toBe(true);
  });
});
