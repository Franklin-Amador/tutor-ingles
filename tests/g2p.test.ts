import { describe, expect, it } from 'vitest';
import { g2p } from '../server/pronunciation/g2p/g2p.js';
import { tokenize } from '../server/pronunciation/g2p/text.js';

const variantStrings = (text: string, word = 0) =>
  g2p(text)[word]!.variants.map((v) => v.map((u) => u.arpabet.join('+')).join(' '));
const realisations = (text: string, word: number, unit: number) =>
  g2p(text)[word]!.variants[0]![unit]!.realisations.map((r) => r.join(' '));

describe('g2p', () => {
  it('lists every dictionary variant', () => {
    expect(variantStrings('either').length).toBeGreaterThan(1);
  });

  it('adds weak forms of function words', () => {
    expect(variantStrings('the')).toEqual(expect.arrayContaining(['DH AH0', 'DH IY0']));
    expect(variantStrings('can')).toContain('K AH0 N');
  });

  it('handles contractions, punctuation and numbers', () => {
    expect(tokenize('“Don’t” stop, now!').map((t) => t.text)).toEqual(["Don't", 'stop', 'now']);
    expect(g2p("don't")[0]!.variants.length).toBeGreaterThan(0);
    expect(tokenize('I have 42 cats').map((t) => t.text)).toEqual(['I', 'have', 'forty', 'two', 'cats']);
    expect(tokenize('1,205').map((t) => t.text)).toEqual(['one', 'thousand', 'two', 'hundred', 'five']);
  });

  it('never guesses unknown words', () => {
    expect(g2p('the blorptz')[1]!.variants).toEqual([]);
    expect(g2p('007')[0]!.variants).toEqual([]);
    expect(g2p('constructor')[0]!.variants.length).toBeGreaterThan(0);
  });

  it('merges r-coloured vowels and keeps split realisations', () => {
    expect(variantStrings('car')[0]).toBe('K AA1+R');
    expect(realisations('car', 0, 1)).toEqual(expect.arrayContaining(['ɑːɹ', 'ɑː ɹ']));
  });

  it('accepts the flap between vowels, also across words', () => {
    expect(realisations('water', 0, 2)).toContain('ɾ');
    expect(realisations('get it', 0, 2)).toContain('ɾ');
    expect(realisations('top', 0, 0)).not.toContain('ɾ');
  });

  it('accepts reduced and tense variants', () => {
    expect(realisations('happy', 0, 3)).toEqual(expect.arrayContaining(['i', 'iː']));
    expect(realisations('about', 0, 0)).toEqual(expect.arrayContaining(['ə', 'ɐ', 'ᵻ']));
    expect(realisations('hot', 0, 1)).toContain('ɔː');
  });
});
