import { describe, expect, it } from 'vitest';
import { compareSentence } from '../web/src/dictation.js';

const perfect = (expected: string, typed: string) => compareSentence(expected, typed).perfect;
const kinds = (expected: string, typed: string) =>
  compareSentence(expected, typed).parts.map((p) => `${p.kind}:${p.expected}>${p.typed}`);

describe('sentence comparison', () => {
  it('ignores case, punctuation, spacing and accents', () => {
    expect(perfect('Can you help me, please?', '  can YOU   help me please ')).toBe(true);
    expect(perfect('We had coffee at the café.', 'we had coffee at the cafe')).toBe(true);
    expect(perfect('Meet me at seven thirty.', 'meet me at 7:30')).toBe(true);
    expect(perfect('One, two.', 'one,two')).toBe(true);
    expect(perfect('A well-known song.', 'a well known song')).toBe(true);
    expect(perfect('A well known song.', 'a well—known/song')).toBe(true);
  });

  it.each([
    ["I'm here.", 'I am here.'],
    ["They're late.", 'They are late.'],
    ["I've finished.", 'I have finished.'],
    ["She'll come.", 'She will come.'],
    ["Let's go.", 'Let us go.'],
    ["I don't know.", 'I do not know.'],
    ["I won't go.", 'I will not go.'],
    ["I can't go.", 'I can not go.'],
    ["I can't go.", 'I cannot go.'],
    ["We shan't go.", 'We shall not go.'],
    ["It's cold.", 'It is cold.'],
    ["I'd like tea.", 'I would like tea.'],
    ["I wouldn't've known.", 'I would not have known.'],
  ])('accepts %s written as %s, both ways', (short, long) => {
    expect(perfect(short, long)).toBe(true);
    expect(perfect(long, short)).toBe(true);
  });

  it('accepts lookalike apostrophes', () => {
    for (const mark of ['’', '‘', 'ʼ', '´', '`', '′']) {
      expect(perfect("I don't know.", `I don${mark}t know`), mark).toBe(true);
      expect(perfect("I don't know.", `I do${mark}nt know`), mark).toBe(true);
    }
    expect(compareSentence("I don't know.", 'I don´t no').parts[1]).toEqual({ kind: 'ok', expected: "don't", typed: "don't" });
  });

  it('never counts a missing apostrophe', () => {
    expect(perfect("I'm sure they don't.", 'im sure they dont')).toBe(true);
    expect(perfect('I am sure that is it.', 'im sure thats it')).toBe(true);
    expect(perfect('They are here and you are not.', 'theyre here and youre not')).toBe(true);
    expect(perfect('I have seen it is real.', 'ive seen its real')).toBe(true);
    expect(perfect("We're late.", 'were late')).toBe(true);
    expect(perfect("I'll be there.", 'ill be there')).toBe(true);
  });

  it('does not expand bare words that are other words', () => {
    expect(perfect('We are late.', 'were late')).toBe(false);
    expect(perfect('I will go.', 'ill go')).toBe(false);
    expect(perfect('We will see.', 'well see')).toBe(false);
    expect(perfect('I would go.', 'id go')).toBe(false);
    expect(perfect('She would go.', 'shed go')).toBe(false);
  });

  it("reads they're not and they aren't as the same", () => {
    expect(perfect("They're not ready.", "They aren't ready.")).toBe(true);
    expect(perfect("They aren't ready.", "They're not ready.")).toBe(true);
  });

  it("keeps 'd and 's honest", () => {
    expect(perfect("I'd like tea.", 'I had like tea')).toBe(false);
    expect(perfect('I had finished.', "I'd finished")).toBe(true);
    expect(perfect('He has gone.', "He's gone")).toBe(true);
    expect(perfect("He's here.", 'He has here')).toBe(false);
  });

  it('accepts numerals', () => {
    expect(perfect('I have seven cats.', 'I have 7 cats')).toBe(true);
    expect(perfect('She is twenty five.', 'she is 25')).toBe(true);
    expect(perfect('She is twenty-five.', 'she is 25')).toBe(true);
    expect(perfect('Nineteen or ninety.', '19 or 90')).toBe(true);
    expect(perfect('I have seven cats.', 'I have 8 cats')).toBe(false);
  });

  it('forgives missing and extra spaces', () => {
    expect(perfect('I like ice cream.', 'I like icecream')).toBe(true);
    expect(perfect('I like icecream.', 'I like ice cream')).toBe(true);
    expect(perfect('Turn it off right now please.', 'turnitoffrightnowplease')).toBe(true);
    expect(compareSentence('I like ice cream.', 'I like icecream')).toMatchObject({ correct: 4, total: 4, extra: 0 });
  });

  it('marks a missing, extra or changed word in its place', () => {
    expect(kinds('She has a red car.', 'she has a car')).toEqual(['ok:She>she', 'ok:has>has', 'ok:a>a', 'missing:red>', 'ok:car>car']);
    expect(kinds('She has a car.', 'she has a red car')).toEqual(['ok:She>she', 'ok:has>has', 'ok:a>a', 'extra:>red', 'ok:car>car']);
    expect(kinds('She has a red car.', 'she has a bed car')).toEqual(['ok:She>she', 'ok:has>has', 'ok:a>a', 'changed:red>bed', 'ok:car>car']);
    expect(compareSentence('I saw a big ship today.', 'saw a big sheep there today')).toMatchObject({
      correct: 4,
      total: 6,
      extra: 1,
      perfect: false,
    });
    expect(kinds('I saw a big ship today.', 'saw a big sheep there today')).toEqual([
      'missing:I>', 'ok:saw>saw', 'ok:a>a', 'ok:big>big', 'changed:ship>sheep', 'extra:>there', 'ok:today>today',
    ]);
  });

  it('calls ship and sheep a change', () => {
    expect(compareSentence('ship', 'sheep').parts).toEqual([{ kind: 'changed', expected: 'ship', typed: 'sheep' }]);
  });

  it('handles repeated words', () => {
    expect(perfect('No, no, no.', 'no no no')).toBe(true);
    expect(compareSentence('No, no, no.', 'no no')).toMatchObject({ correct: 2, total: 3, extra: 0 });
    expect(compareSentence('I think that that is fine.', 'I think that is fine')).toMatchObject({ correct: 5, total: 6 });
    expect(compareSentence('The cat.', 'the the cat')).toMatchObject({ correct: 2, extra: 1 });
  });

  it('reports everything missing for an empty answer', () => {
    const result = compareSentence("I'm here now.", '  …  ');
    expect(result).toMatchObject({ correct: 0, total: 3, extra: 0, perfect: false });
    expect(result.parts.map((p) => p.kind)).toEqual(['missing', 'missing', 'missing']);
  });

  it('copes with a wholly wrong sentence', () => {
    const result = compareSentence('We live near the station.', 'purple elephants dance quietly');
    expect(result).toMatchObject({ correct: 0, total: 5, perfect: false });
    expect(result.parts.every((p) => p.kind !== 'ok')).toBe(true);
  });

  it('is quick with 300 characters of input', () => {
    const expected = 'By the time we got there, the store had already closed for the night.';
    for (const typed of ['a '.repeat(150), "i'd ".repeat(75), 'word '.repeat(60)]) {
      compareSentence(expected, typed);
      const start = performance.now();
      compareSentence(expected, typed);
      // About 15 ms on an idle PC; the wide margin only has to catch a combinatorial explosion.
      expect(performance.now() - start).toBeLessThan(500);
    }
  });
});
