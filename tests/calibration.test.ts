import { describe, expect, it } from 'vitest';
import { strictConfig } from '../server/conversation/review.js';
import { canAccuse, thresholdsFor } from '../server/pronunciation/config.js';
import { thresholdsInfo } from '../server/pronunciation/assess.js';
import { errorMargin } from '../server/pronunciation/decision.js';
import { anyLength, hear, scored, shipped } from './helpers.js';

const measured = { ...shipped, shortContext: anyLength.shortContext };
const RELIABLE = ['ed-deletion', 'th', 'z-s'];

describe('calibrated rules', () => {
  it('lists exactly the three measured confusions and where they come from', () => {
    expect(Object.keys(shipped.calibration!.rules).sort()).toEqual(RELIABLE);
    expect(shipped.calibration!.fitSpeakers).toEqual(['EBVS', 'MBMPS']);
    expect(shipped.calibration!.testSpeakers).toEqual(['ERMS', 'NJS']);
    expect(thresholdsFor(shipped, 'z-s')).toMatchObject({ errorLlr: 0, cropErrorLlr: 0, cropSupportLlr: -2 });
    expect(thresholdsFor(shipped, 'ed-deletion')).toMatchObject({ errorLlr: 4, gopError: -2.5 });
    expect(RELIABLE.every((id) => canAccuse(shipped, id))).toBe(true);
    expect(canAccuse(shipped, 'ih-iy')).toBe(false);
  });

  it('never reports another confusion as more than a doubt', async () => {
    const result = scored(await hear('ship', 'ʃ iː p', measured));
    expect(result.words[0]!.phones[1]!.status).toBe('dudoso');
    expect(result.main).toBeNull();
    expect(result.thresholds.reliable!.sort()).toEqual(RELIABLE);
  });

  it('still reports a measured one', async () => {
    expect(scored(await hear('zoo', 's uː', measured)).main?.confusionId).toBe('z-s');
    expect(scored(await hear('think', 't ɪ ŋ k', measured)).main?.confusionId).toBe('th');
    expect(scored(await hear('walked', 'w ɔː k', measured)).main?.confusionId).toBe('ed-deletion');
  });

  it('does not accuse a missing -ed in a conversation turn, but does with a known text', async () => {
    const turn = scored(await hear('walked', 'w ɔː k', strictConfig(measured)));
    expect(turn.words[0]!.status).toBe('dudoso');
    expect(turn.main).toBeNull();
    // Practice and the repeat step use the file as it is.
    expect(scored(await hear('walked', 'w ɔː k', measured)).main?.confusionId).toBe('ed-deletion');
    expect(scored(await hear('think', 't ɪ ŋ k', strictConfig(measured))).main?.confusionId).toBe('th');
  });

  it('never reports a missing final -s, in any mode', async () => {
    for (const used of [measured, strictConfig(measured)]) {
      const result = scored(await hear('works', 'w ɜː k', used));
      expect(result.words[0]!.status).toBe('dudoso');
      expect(result.main).toBeNull();
    }
  });

  it('tells each screen what it can correct', () => {
    const info = thresholdsInfo(shipped);
    expect(info.reliable!.sort()).toEqual(RELIABLE);
    expect(info.reliableInConversation!.sort()).toEqual(['th', 'z-s']);
  });

  it('judges the crop support on the best candidate of the confusion', () => {
    const t = thresholdsFor(shipped, 'th');
    const candidate = { llr: -9, secondSignal: false, crop: { llr: t.cropErrorLlr + 1, secondSignal: true, gop: -5 } };
    expect(errorMargin(candidate, t)).toBeLessThan(0);
    expect(errorMargin(candidate, t, -1)).toBe(1);
  });

  it('asks conversation for the extra margin on measured rules too', () => {
    const extra = shipped.conversation.extraLlr;
    const strict = strictConfig(shipped);
    expect(thresholdsFor(strict, 'th').errorLlr).toBe(5 + extra);
    expect(thresholdsFor(strict, 'z-s').cropErrorLlr).toBe(extra);
  });
});
