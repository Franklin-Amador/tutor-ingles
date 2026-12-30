import { describe, expect, it } from 'vitest';
import { g2p } from '../server/pronunciation/g2p/g2p.js';
import { PRACTICE_ITEMS, phraseFor } from '../web/src/practice.js';
import { hear, scored } from './helpers.js';

describe('practice items', () => {
  const items = PRACTICE_ITEMS.map((i) => i.text);

  it('are short phrases containing their focus word, with complete minimal pairs', () => {
    for (const { text, focus, pair } of PRACTICE_ITEMS) {
      const words = g2p(text).map((w) => w.text);
      expect(words.length, text).toBeGreaterThanOrEqual(4);
      expect(words.length, text).toBeLessThanOrEqual(8);
      expect(words, text).toContain(focus);
      if (pair) expect(PRACTICE_ITEMS.filter((i) => i.pair === pair), pair).toHaveLength(2);
    }
    expect(phraseFor('ship')?.text).toBe('I saw a ship today.');
    expect(phraseFor('elephant')).toBeNull();
  });

  it('only use dictionary words', () => {
    for (const item of items) expect(g2p(item).filter((w) => w.variants.length === 0), item).toEqual([]);
  });

  it('are never flagged when said exactly as expected', async () => {
    for (const item of items) {
      const tokens = g2p(item).flatMap((w) => w.variants[0]!.flatMap((u) => u.realisations[0]!));
      const result = scored(await hear(item, tokens.join(' ')));
      const flagged = result.words.flatMap((w) => w.phones.filter((p) => p.status !== 'ok').map((p) => `${w.text}:${p.expected}:${p.status}`));
      expect(flagged, item).toEqual([]);
    }
  }, 30_000);
});
