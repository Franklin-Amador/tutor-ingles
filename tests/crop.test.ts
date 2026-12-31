import { describe, expect, it } from 'vitest';
import { framesForTokens, logitsFromFrames, type Frame } from '../server/pronunciation/acoustic/fake.js';
import type { AcousticModel } from '../server/pronunciation/acoustic/types.js';
import { assess } from '../server/pronunciation/assess.js';
import { thresholdsFor } from '../server/pronunciation/config.js';
import { errorMargin } from '../server/pronunciation/decision.js';
import { anyLength, config, scored, speech, vocab } from './helpers.js';

const AUDIO = speech();

/** Hears `sentence` when given the whole recording and `word` when given a shorter crop. */
function twoViews(sentence: Frame[], word: Frame[]) {
  const crops: number[] = [];
  const model: AcousticModel = {
    vocab,
    simulated: false,
    async infer(samples) {
      if (samples.length === AUDIO.length) return logitsFromFrames(vocab, sentence);
      crops.push(samples.length);
      return logitsFromFrames(vocab, word);
    },
  };
  return { model, crops };
}

/** "think" with a first sound that leans to θ but leaves some room for s. */
function leaning(first: Record<string, number>): Frame[] {
  return framesForTokens(['θ', 'ɪ', 'ŋ', 'k']).map((f) => (f['θ'] ? first : f));
}
const SINK = framesForTokens(['s', 'ɪ', 'ŋ', 'k']);
const THINK = framesForTokens(['θ', 'ɪ', 'ŋ', 'k']);

const check = async (model: AcousticModel, settings = anyLength) => scored(await assess(model, settings, AUDIO, 'think'));

describe('word-only pass', () => {
  it('reveals a confusion that the sentence view corrected', async () => {
    const { model, crops } = twoViews(leaning({ θ: 0.6, s: 0.3 }), SINK);
    const without = await check(model, { ...anyLength, crop: { ...anyLength.crop, enabled: false } });
    expect(without.words[0]!.phones[0]!.status).not.toBe('error');
    expect(crops).toEqual([]);

    const result = await check(model);
    expect(result.main).toMatchObject({ confusionId: 'th', heard: 's' });
    expect(crops).toHaveLength(1);
    const th = result.words[0]!.phones[0]!.scores.candidates.find((c) => c.confusionId === 'th' && c.heard === 's')!;
    expect(th.crop!.llr).toBeGreaterThan(th.llr);
  });

  it('cannot accuse without support from the sentence view', async () => {
    const { model, crops } = twoViews(THINK, SINK);
    const result = await check(model);
    expect(result.words[0]!.status).toBe('ok');
    expect(crops).toEqual([]);
  });

  it('does not accuse when the word alone sounds right', async () => {
    const { model } = twoViews(leaning({ θ: 0.6, s: 0.3 }), THINK);
    expect((await check(model)).main).toBeNull();
  });

  it('never reports an omitted sound from a crop', async () => {
    const { model } = twoViews(THINK, framesForTokens(['θ', 'ɪ', 'ŋ']));
    const result = await check(model);
    expect(result.main).toBeNull();
    expect(result.words[0]!.phones.flatMap((p) => p.scores.candidates).some((c) => c.confusionId === 'deletion' && c.crop)).toBe(false);
  });

  it('needs both signals of a view, and the support for the word view', () => {
    const t = thresholdsFor(config, 'th');
    const word = { llr: t.cropErrorLlr + 1, secondSignal: true, gop: -5 };
    expect(errorMargin({ llr: t.cropSupportLlr, secondSignal: false, crop: word }, t)).toBe(1);
    expect(errorMargin({ llr: t.cropSupportLlr - 0.1, secondSignal: false, crop: word }, t)).toBeLessThan(0);
    expect(errorMargin({ llr: 0, secondSignal: false, crop: { ...word, secondSignal: false } }, t)).toBeLessThan(0);
    expect(errorMargin({ llr: t.errorLlr + 2, secondSignal: true }, t)).toBe(2);
  });
});
