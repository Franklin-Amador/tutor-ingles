import { describe, expect, it } from 'vitest';
import { g2p } from '../server/pronunciation/g2p/g2p.js';
import { LEVEL_LABELS, PHRASES, nextPhrase, type PhraseLevel } from '../web/src/phrases.js';
import { PRACTICE_ITEMS } from '../web/src/practice.js';

const LEVELS = Object.keys(PHRASES) as PhraseLevel[];
const ALL = LEVELS.flatMap((level) => PHRASES[level]);
const RANGES: Record<PhraseLevel, [number, number]> = { facil: [4, 6], media: [7, 10], dificil: [11, 15] };

describe('listening phrases', () => {
  it('has 20 labelled phrases per level', () => {
    expect(LEVELS.map((l) => LEVEL_LABELS[l])).toEqual(['Fácil', 'Media', 'Difícil']);
    for (const level of LEVELS) expect(PHRASES[level], level).toHaveLength(20);
  });

  it('are unique, new and of the right length', () => {
    expect(new Set(ALL).size).toBe(ALL.length);
    const practised = new Set(PRACTICE_ITEMS.map((i) => i.text));
    for (const level of LEVELS) {
      const [min, max] = RANGES[level];
      for (const phrase of PHRASES[level]) {
        const count = phrase.split(' ').length;
        expect(count, phrase).toBeGreaterThanOrEqual(min);
        expect(count, phrase).toBeLessThanOrEqual(max);
        expect(phrase, phrase).toMatch(/^[A-Z][A-Za-z ,']*[.?!]$/);
        expect(practised.has(phrase), phrase).toBe(false);
      }
    }
  });

  it('only use dictionary words', () => {
    for (const phrase of ALL) expect(g2p(phrase).filter((w) => w.variants.length === 0), phrase).toEqual([]);
  });

  it("only use 's as \"is\" and 'd as \"would\"", () => {
    for (const phrase of ALL) {
      for (const [, stem] of phrase.matchAll(/([A-Za-z]+)'s\b/g)) {
        expect(['it', 'he', 'she', 'that', 'what', 'where', 'who', 'there', 'here', 'how', 'let'], phrase).toContain(stem!.toLowerCase());
      }
      expect(phrase, phrase).not.toMatch(/'s (been|got|had)\b|'d (better|been)\b/i);
    }
  });
});

describe('next phrase', () => {
  it('goes through a whole level before repeating, never twice in a row', () => {
    const seen: string[] = [];
    for (let i = 0; i < 60; i++) seen.push(nextPhrase('facil', seen));
    for (const start of [0, 20, 40]) expect(new Set(seen.slice(start, start + 20)).size).toBe(20);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).not.toBe(seen[i - 1]);
  });

  it('does not repeat the last one when a level starts again', () => {
    for (const random of [() => 0, () => 0.999999]) {
      expect(nextPhrase('media', [...PHRASES.media], random)).not.toBe(PHRASES.media.at(-1));
    }
  });
});
