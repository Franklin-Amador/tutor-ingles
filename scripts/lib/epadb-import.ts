import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { labelsFor } from './epadb.js';
import type { Entry } from './manifest.js';
import { readColumns } from './parquet.js';

/** Their "train" speakers are what thresholds may be looked at on; "test" speakers are held out. */
const SPLITS = [
  ['train', 'calibration'],
  ['test', 'test'],
] as const;

/** Writes the recordings to <out>/wav and returns the manifest entries. */
export function importEpadb(root: string, out: string): Entry[] {
  mkdirSync(join(out, 'wav'), { recursive: true });
  const files = readdirSync(root).filter((f) => f.endsWith('.parquet')).sort();
  const entries: Entry[] = [];
  for (const [name, split] of SPLITS) {
    let row = 0;
    for (const file of files.filter((f) => f.startsWith(`${name}-`))) {
      const columns = readColumns(readFileSync(join(root, file)), ['audio.bytes', 'ipa', 'text', 'g2p', 'speaker_code']);
      for (let i = 0; i < columns.text!.length; i++, row++) {
        const cell = (column: string) => {
          const value = columns[column]![i];
          if (!value) throw new Error(`Empty "${column}" in ${file}.`);
          return value;
        };
        const speaker = cell('speaker_code').toString();
        // It becomes part of a file name.
        if (!/^[\w-]+$/.test(speaker)) throw new Error(`Unexpected speaker code in ${file}.`);
        const wav = `wav/${name}_${speaker}_${String(row).padStart(4, '0')}.wav`;
        writeFileSync(join(out, wav), cell('audio.bytes'));
        const text = cell('text').toString().trim().split(/\s+/).join(' ');
        const phones = labelsFor(text, cell('g2p').toString(), cell('ipa').toString());
        entries.push({ wav, text, speaker, split, phones });
      }
    }
  }
  if (!entries.length) throw new Error(`No train-*.parquet or test-*.parquet in ${root}.`);
  return entries;
}
