import { describe, expect, it } from 'vitest';
import { framesForTokens, type Frame } from '../server/pronunciation/acoustic/fake.js';
import { g2p } from '../server/pronunciation/g2p/g2p.js';
import { RULES } from '../server/pronunciation/rules/spanish-l1.js';
import { config, hear, scored } from './helpers.js';

const phones = async (text: string, heard: string | Frame[]) => scored(await hear(text, heard)).words.flatMap((w) => w.phones);
const statuses = async (text: string, heard: string) => (await phones(text, heard)).map((p) => p.status);

describe('scoring', () => {
  it('flags "ship" said as "sheep"', async () => {
    const result = scored(await hear('ship', 'ʃ iː p'));
    expect(result.words[0]!.phones.map((p) => p.status)).toEqual(['ok', 'error', 'ok']);
    expect(result.main).toMatchObject({ confusionId: 'ih-iy', expected: 'ɪ', heard: 'iː' });
    expect(result.main!.tip).toContain('/ɪ/');
    expect(result.thresholds.calibrated).toBe(false);
  });

  it('accepts a correct "ship" with plausible timings', async () => {
    const result = scored(await hear('ship', 'ʃ ɪ p'));
    expect(result.words[0]!.status).toBe('ok');
    expect(result.main).toBeNull();
    const times = result.words[0]!.phones.map((p) => [p.startMs, p.endMs]);
    expect(times.every(([a, b]) => a! < b!)).toBe(true);
    expect(times[1]![0]).toBeGreaterThanOrEqual(times[0]![1]!);
  });

  it('marks an ambiguous vowel as dudoso without a correction', async () => {
    const frames = framesForTokens(['ʃ', 'ɪ', 'p']);
    for (const frame of frames) if (frame['ɪ']) Object.assign(frame, { ɪ: 0.48, iː: 0.49 });
    const result = scored(await hear('ship', frames));
    expect(result.words[0]!.phones[1]).toMatchObject({ status: 'dudoso', heard: null });
    expect(result.main).toBeNull();
    expect(result.secondary).toEqual([]);
  });

  it('detects the prothetic vowel in "school"', async () => {
    const result = scored(await hear('school', 'ɛ s k uː l'));
    expect(result.main).toMatchObject({ confusionId: 'prothetic-e', heard: 'ɛs' });
    expect(await statuses('school', 's k uː l')).toEqual(['ok', 'ok', 'ok', 'ok']);
  });

  it('detects dropped final consonants and endings', async () => {
    expect(scored(await hear('five', 'f aɪ')).main?.confusionId).toBe('final-deletion');
    expect(scored(await hear('walked', 'w ɔː k')).main?.confusionId).toBe('ed-deletion');
    expect(scored(await hear('works', 'w ɜː k')).main?.confusionId).toBe('s-ending-deletion');
    expect(await statuses('five', 'f aɪ v')).toEqual(['ok', 'ok', 'ok']);
  });

  it('detects an added syllable in -ed', async () => {
    expect(scored(await hear('walked', 'w ɔː k ɛ d')).main).not.toBeNull();
  });

  it('never calls an unheard final stop an error before a consonant', async () => {
    const result = scored(await hear('stop now', 's t ɑː n aʊ'));
    expect(result.words[0]!.phones.at(-1)!.status).toBe('dudoso');
  });

  it('does not call a sound dropped when it blends into the next word', async () => {
    const result = scored(await hear('please sit', 'p l iː s ɪ t'));
    expect(result.words[0]!.phones.at(-1)!.status).toBe('dudoso');
  });

  it('accepts legitimate variants', async () => {
    expect(await statuses('water', 'w ɔː ɾ ɚ')).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect((await statuses('the car', 'ð ə k ɑː ɹ')).every((s) => s === 'ok')).toBe(true);
    expect((await statuses('to go', 't ə ɡ oʊ')).every((s) => s === 'ok')).toBe(true);
  });

  it('flags typical consonant confusions', async () => {
    expect(scored(await hear('very', 'b ɛ ɹ i')).main?.confusionId).toBe('v-b');
    expect(scored(await hear('think', 't ɪ ŋ k')).main?.confusionId).toBe('th');
    expect(scored(await hear('house', 'aʊ s')).main?.confusionId).toBe('h-drop');
  });

  it('skips unknown words without disturbing the rest', async () => {
    const result = scored(await hear('blorptz ship', 'b l ɔː p ʃ ɪ p'));
    expect(result.words[0]).toMatchObject({ status: 'no_evaluada', phones: [] });
    expect(result.words[1]!.status).not.toBe('error');
  });

  it.each([
    ['one word', 'ship', 'ʃ iː p'],
    ['two words', 'big ship', 'b ɪ ɡ ʃ iː p'],
    ['three words but few sounds', 'I see a', 'iː s iː ə'],
  ])('never reports an error in a too-short target: %s', async (_name, text, heard) => {
    const result = scored(await hear(text, heard, config));
    expect(result.shortContext).toBe(true);
    expect(result.main).toBeNull();
    expect(result.secondary).toEqual([]);
    expect(result.words.flatMap((w) => w.phones).some((p) => p.status === 'error')).toBe(false);
  });

  it('reports errors in a phrase and puts the focus word first', async () => {
    const heard = 'b ɛ ɹ i s m ɔː l ʃ iː p';
    const plain = scored(await hear('very small ship', heard, config));
    expect(plain.shortContext).toBe(false);
    expect(plain.main?.word).toBe('ship');
    expect(scored(await hear('very small ship', heard, config, 'very')).main?.word).toBe('very');
  });

  const rulesOnLastSound = async (word: string) => {
    const tokens = g2p(word)[0]!.variants[0]!.flatMap((u) => u.realisations[0]!);
    const result = scored(await hear(word, tokens.join(' ')));
    return result.words[0]!.phones.at(-1)!.scores.candidates.map((c) => c.confusionId);
  };

  it.each(['hundred', 'sacred', 'naked', 'wicked', 'shed'])('does not treat "%s" as an -ed ending', async (word) => {
    expect((await rulesOnLastSound(word)).filter((id) => id.startsWith('ed-'))).toEqual([]);
  });

  it.each(['walked', 'wanted', 'needed', 'played', 'called'])('treats "%s" as an -ed ending', async (word) => {
    expect(await rulesOnLastSound(word)).toContain('ed-deletion');
  });

  it('does not let part of a split sound count as the whole one', async () => {
    const result = scored(await hear('watch', 'w ɑː ʃ'));
    expect(result.main?.confusionId).toBe('ch-sh');
  });

  it('accepts devoicing before a voiceless consonant', async () => {
    const result = scored(await hear('please sit', 'p l iː s s ɪ t'));
    expect(result.words[0]!.phones.at(-1)!.status).toBe('dudoso');
    expect(scored(await hear('please go', 'p l iː s ɡ oʊ')).main?.confusionId).toBe('z-s');
  });

  it.each([
    ['ice', 'aɪ z', 's-z'],
    ['sink', 'θ ɪ ŋ k', 's-th'],
    ['den', 'ð ɛ n', 'd-dh'],
    ['sin', 's ɪ ŋ', 'n-ng'],
  ])('names the reverse confusion in "%s"', async (text, heard, id) => {
    expect(scored(await hear(text, heard)).main?.confusionId).toBe(id);
  });

  it('rejects audio that says something else', async () => {
    expect(await hear('ship', 'm æ n d oʊ ɡ')).toMatchObject({ kind: 'rejected', reason: 'mismatch' });
    expect(await hear('ship', [{ '<pad>': 0.99 }, { '<pad>': 0.99 }, { '<pad>': 0.99 }])).toMatchObject({ reason: 'mismatch' });
  });
});

describe('function words', () => {
  it('never calls the strong form of a function word an error', async () => {
    const result = scored(await hear('at', 'æ t'));
    expect(result.words[0]!.phones[0]!.status).not.toBe('error');
    expect(result.main).toBeNull();
  });

  it('caps any other vowel difference in them at dudoso', async () => {
    const result = scored(await hear('is', 'iː z'));
    expect(result.words[0]!.phones[0]).toMatchObject({ status: 'dudoso', heard: null });
    expect(result.main).toBeNull();
  });

  it('keeps consonant errors in function words and vowel errors in content words', async () => {
    expect(scored(await hear('this', 'd ɪ s')).main?.confusionId).toBe('dh');
    expect(scored(await hear('ship', 'ʃ iː p')).main?.confusionId).toBe('ih-iy');
  });

  it('ranks schwa in content words below every other sound', () => {
    const schwa = RULES.find((r) => r.id === 'schwa')!;
    expect(RULES.filter((r) => r !== schwa).every((r) => r.impact > schwa.impact)).toBe(true);
  });
});
