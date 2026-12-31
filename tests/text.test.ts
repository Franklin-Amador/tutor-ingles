import { describe, expect, it } from 'vitest';
import { extractChunk } from '../server/conversation/chunk.js';
import { review, strictConfig } from '../server/conversation/review.js';
import * as say from '../server/conversation/templates.js';
import { createSentenceSplitter, isGarbage, sanitizeSpeech } from '../server/conversation/text.js';
import { HISTORY_LIMITS, buildMessages } from '../server/prompts/tutor.js';
import { RULES } from '../server/pronunciation/rules/spanish-l1.js';
import { thresholdsFor } from '../server/pronunciation/config.js';
import { floatToPcm16, createStreamResampler, pcm16ToFloat } from '../shared/pcm.js';
import { config, hear, scored } from './helpers.js';

const split = (deltas: string[]) => {
  const splitter = createSentenceSplitter();
  return [...deltas.flatMap((d) => splitter.push(d)), ...splitter.flush()];
};

describe('sentence splitter', () => {
  it('emits a sentence as soon as it is complete', () => {
    const splitter = createSentenceSplitter();
    expect(splitter.push('Hi the')).toEqual([]);
    expect(splitter.push('re. How are')).toEqual(['Hi there.']);
    expect(splitter.flush()).toEqual(['How are']);
  });

  it('keeps abbreviations, decimals and list numbers together', () => {
    expect(split(['Dr. Smith paid 3.5 dollars at 5 p.m. today! Nice?'])).toEqual([
      'Dr. Smith paid 3.5 dollars at 5 p.m. today!',
      'Nice?',
    ]);
  });

  it('drops thinking blocks, even split across deltas', () => {
    expect(split(['<thi', 'nk>I should. be brief.</th', 'ink>Sure thing. ', 'Bye.'])).toEqual(['Sure thing.', 'Bye.']);
    expect(split(['<think>never closed. at all'])).toEqual([]);
  });

  it('strips markdown, emoji and tags', () => {
    expect(sanitizeSpeech('**Great** 😀 [link](http://x) <|im_end|>\n- item')).toBe('Great link item');
  });

  it('bounds a sentence that never ends', () => {
    const parts = split(['word, '.repeat(100)]);
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(220);
    expect(parts.length).toBeGreaterThan(1);
  });

  it('spots useless transcripts', () => {
    for (const bad of ['', ' . ', 'Um, uh.', 'Hmm', 'a', 'the the the the the the']) expect(isGarbage(bad)).toBe(true);
    for (const good of ['No.', 'I like it', 'OK']) expect(isGarbage(good)).toBe(false);
  });
});

describe('prompt', () => {
  const turn = (i: number) => ({ role: i % 2 ? ('assistant' as const) : ('user' as const), content: `message ${i}` });

  it('keeps a stable system prompt and a bounded history that starts with the user', () => {
    const long = Array.from({ length: 41 }, (_, i) => turn(i));
    const messages = buildMessages('A2', 'doctor', long);
    expect(messages[0]!.content).toBe(buildMessages('A2', 'doctor', [])[0]!.content);
    expect(messages[0]!.content).toContain('honestly that you are an AI');
    expect(messages.length - 1).toBeLessThanOrEqual(HISTORY_LIMITS.messages);
    expect(messages[1]!.role).toBe('user');
    expect(messages.at(-1)!.content).toBe('message 40');
  });

  it('bounds characters too', () => {
    const huge = Array.from({ length: 10 }, () => ({ role: 'user' as const, content: 'x'.repeat(5000) }));
    const total = buildMessages('B1', 'free', huge).slice(1).reduce((n, m) => n + m.content.length, 0);
    expect(total).toBeLessThanOrEqual(HISTORY_LIMITS.characters);
  });
});

describe('chunk to repeat', () => {
  const words = (s: string) => s.split(' ').length;

  it('takes 3 to 7 words from the sentence around the word', () => {
    const sentence = 'Yesterday my brother and I saw a very big ship near the old harbour';
    const chunk = extractChunk(sentence, 9)!;
    expect(sentence).toContain(chunk.text);
    expect(words(chunk.text)).toBeGreaterThanOrEqual(3);
    expect(words(chunk.text)).toBeLessThanOrEqual(7);
    expect(chunk.text.split(' ')[chunk.wordIndex]).toBe('ship');
    expect(chunk.text).not.toMatch(/ (the|a)$/);
  });

  it('stays inside a clause and handles the ends', () => {
    expect(extractChunk('I like dogs a lot. They are very friendly.', 6)!.text).toBe('They are very friendly');
    expect(extractChunk('I saw a ship today', 0)!.wordIndex).toBe(0);
    expect(extractChunk('I saw a ship today', 4)!.text.split(' ')[extractChunk('I saw a ship today', 4)!.wordIndex]).toBe('today');
  });

  it('gives up on sentences that are too short', () => {
    expect(extractChunk('Big ship', 1)).toBeNull();
    expect(extractChunk('I saw a ship', 9)).toBeNull();
  });
});

describe('correction templates', () => {
  it('has plain words for every rule and ends with the chunk', () => {
    for (const rule of RULES) {
      for (let n = 0; n < 3; n++) {
        const line = say.correction('ship', rule.id, 'saw a big ship', n);
        expect(line).not.toContain('a clearer sound');
        expect(line).not.toMatch(/[/ɪθʃ*_]/);
        expect(line.endsWith(' saw a big ship.')).toBe(true);
      }
    }
  });

  it('varies the wording', () => {
    expect(say.correction('a', 'th', 'x y z', 0)).not.toBe(say.correction('a', 'th', 'x y z', 1));
    expect(say.retry('x y z', 0)).toContain('x y z.');
    expect(say.unsure('x y z')).not.toMatch(/yes|great|almost|good/i);
  });
});

describe('conversation evidence', () => {
  it('asks for a margin beyond the practice thresholds', () => {
    const strict = strictConfig(config);
    for (const id of ['ih-iy', 'deletion', 'z-s']) {
      expect(thresholdsFor(strict, id).errorLlr).toBeCloseTo(thresholdsFor(config, id).errorLlr + config.conversation.extraLlr);
    }
    expect(thresholdsFor(config, 'ih-iy').errorLlr).toBe(4);
  });

  it('skips a word where most sounds look wrong', async () => {
    const result = scored(await hear('I saw a ship today', 'aɪ s ɔː ə tʃ iː p t ə d eɪ'));
    const ship = result.words.findIndex((w) => w.text === 'ship');
    expect(result.words[ship]!.phones.filter((p) => p.status !== 'ok').length).toBeGreaterThanOrEqual(2);
    const reviewed = review(result, 0.5);
    expect(reviewed.candidates.filter((c) => c.wordIndex === ship)).toEqual([]);
    expect(reviewed.words[ship]!.phones.every((p) => p.status !== 'error')).toBe(true);
  });

  it('keeps a single wrong sound', async () => {
    const result = scored(await hear('I saw a ship today', 'aɪ s ɔː ə ʃ iː p t ə d eɪ'));
    expect(review(result, 0.5).candidates[0]).toMatchObject({ word: 'ship', confusionId: 'ih-iy' });
  });
});

describe('audio stream', () => {
  it('round-trips PCM16', () => {
    const samples = Float32Array.from([0, 0.5, -1, 1]);
    expect([...pcm16ToFloat(floatToPcm16(samples))].map((v) => +v.toFixed(3))).toEqual([0, 0.5, -1, 1]);
  });

  it.each([48000, 44100])('resamples %i Hz in chunks without losing or adding time', (rate) => {
    const convert = createStreamResampler(rate, 16000);
    let out = 0;
    for (let i = 0; i < 375; i++) out += convert(new Float32Array(128)).length;
    expect(Math.abs(out - (375 * 128 * 16000) / rate)).toBeLessThan(2000);
    expect(out % 1600).toBe(0);
  });
});

describe('early first clause', () => {
  const split = (text: string) => {
    const splitter = createSentenceSplitter({ earlyClause: true });
    return [...[...text].flatMap((c) => splitter.push(c)), ...splitter.flush()];
  };

  it('cuts only the first sentence at a comma', () => {
    expect(split('That sounds delicious, especially fresh fish! Did you cook it, or did someone else?')).toEqual([
      'That sounds delicious,',
      'especially fresh fish!',
      'Did you cook it, or did someone else?',
    ]);
  });

  it('leaves short openings and short endings whole', () => {
    expect(split('Wow, that sounds great. Yes.')).toEqual(['Wow, that sounds great.', 'Yes.']);
    expect(split('That sounds really good, Ana. Bye.')).toEqual(['That sounds really good, Ana.', 'Bye.']);
    expect(split('I see. After a long day, you must be tired.')).toEqual(['I see.', 'After a long day, you must be tired.']);
  });
});
