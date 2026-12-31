import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { align, labelsFor, tokens } from '../scripts/lib/epadb.js';
import { importEpadb } from '../scripts/lib/epadb-import.js';
import { readColumns, unsnappy } from '../scripts/lib/parquet.js';
import { parquet } from './parquet-fixture.js';

const folder = mkdtempSync(join(tmpdir(), 'epadb-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe('EpaDB labels', () => {
  it('splits affricates and aspiration', () => {
    expect(tokens('tʃi tʰə')).toEqual(['tʃ', 'i', 'tʰ', 'ə']);
  });

  it('aligns substitutions, omissions and insertions', () => {
    expect(align(tokens('zu'), tokens('su'))).toEqual([['z', 's'], ['u', 'u']]);
    expect(align(tokens('wɔkt'), tokens('wɔk')).at(-1)).toEqual(['t', null]);
    expect(align(tokens('stap'), tokens('ɛstap'))[0]).toEqual([null, 'ɛ']);
  });

  it('accepts allophones and judges a diphthong on its first half', () => {
    expect(labelsFor('two', 'tu', 'tʰu')).toEqual([
      { expected: 'T', label: 'correct' },
      { expected: 'UW', label: 'correct' },
    ]);
    expect(labelsFor('my', 'maɪ', 'maɪ')[1]).toEqual({ expected: 'AY', label: 'correct' });
    expect(labelsFor('very', 'vi', 'βi')[0]).toEqual({ expected: 'V', label: 'substitution', actual: 'B' });
    expect(labelsFor('cat', 'kæt', 'kət')[1]!.label).toBe('substitution');
    expect(labelsFor('that cat', 'kæt', 'kət')[1]!.label).toBe('correct');
  });
});

describe('Parquet reader', () => {
  const rows = ['one', null, 'two', 'one'];

  it.each(['plain', 'dictionary', 'snappy'] as const)('reads %s columns with nulls, nested too', (kind) => {
    const file = parquet({ text: rows, 'audio.bytes': rows }, kind);
    const out = readColumns(file, ['text', 'audio.bytes']);
    expect(out.text!.map((v) => v && v.toString())).toEqual(rows);
    expect(out['audio.bytes']!.map((v) => v && v.toString())).toEqual(rows);
  });

  it('copies overlapping snappy matches and rejects other files', () => {
    // Length 6: literal "ab", then copy 4 bytes from 2 back.
    expect(unsnappy(Buffer.from([6, 4, 97, 98, 1, 2])).toString()).toBe('ababab');
    expect(() => readColumns(Buffer.from('nothing here'), ['text'])).toThrow(/Parquet/);
  });
});

describe('EpaDB import', () => {
  it('writes the recordings and labels both groups', () => {
    const row = (speaker: string) => ({
      'audio.bytes': ['RIFF-fake'],
      ipa: ['su'],
      text: [' zoo '],
      g2p: ['zu'],
      speaker_code: [speaker],
    });
    writeFileSync(join(folder, 'train-0.parquet'), parquet(row('spkr1'), 'plain'));
    writeFileSync(join(folder, 'test-0.parquet'), parquet(row('spkr2'), 'dictionary'));
    const entries = importEpadb(folder, join(folder, 'out'));
    expect(entries.map((e) => [e.split, e.speaker, e.text])).toEqual([
      ['calibration', 'spkr1', 'zoo'],
      ['test', 'spkr2', 'zoo'],
    ]);
    expect(entries[0]!.phones[0]).toEqual({ expected: 'Z', label: 'substitution', actual: 'S' });
    expect(readFileSync(join(folder, 'out', entries[0]!.wav)).toString()).toBe('RIFF-fake');
    writeFileSync(join(folder, 'train-0.parquet'), parquet(row('../up'), 'plain'));
    expect(() => importEpadb(folder, join(folder, 'out'))).toThrow(/speaker/);
  });
});
