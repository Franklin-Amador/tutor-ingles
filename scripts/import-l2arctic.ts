/**
 * Converts L2-ARCTIC speaker folders (<root>/<speaker>/{annotation,wav,transcript}) to a manifest.
 * Usage: npm run import:l2arctic -- --root <dir> --out <manifest.jsonl> --test SPK1,SPK2
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { labelsFromTiers, textFromTiers } from './lib/l2arctic.js';
import type { Entry } from './lib/manifest.js';
import { parseTextGrid } from './lib/textgrid.js';

const { values } = parseArgs({
  options: { root: { type: 'string' }, out: { type: 'string' }, test: { type: 'string' } },
});
if (!values.root || !values.out || !values.test) {
  console.error('Uso: --root <carpeta> --out <manifest.jsonl> --test HABLANTE1,HABLANTE2');
  process.exit(1);
}

/** Praat writes UTF-8 or UTF-16 with a byte order mark. */
function readText(path: string): string {
  const bytes = readFileSync(path);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  return new TextDecoder('utf-8').decode(bytes);
}

const root = resolve(values.root);
const out = resolve(values.out);
const testSpeakers = new Set(values.test.split(',').map((s) => s.trim()));
const entries: Entry[] = [];
let skipped = 0;

for (const speaker of readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())) {
  const folder = join(root, speaker.name);
  const annotations = join(folder, 'annotation');
  if (!existsSync(annotations)) continue;
  for (const file of readdirSync(annotations).filter((f) => f.endsWith('.TextGrid'))) {
    const id = file.replace(/\.TextGrid$/, '');
    const wav = join(folder, 'wav', `${id}.wav`);
    if (!existsSync(wav)) {
      skipped++;
      continue;
    }
    try {
      const tiers = parseTextGrid(readText(join(annotations, file)));
      const transcript = join(folder, 'transcript', `${id}.txt`);
      const text = existsSync(transcript) ? readText(transcript).trim() : textFromTiers(tiers);
      entries.push({
        wav: relative(dirname(out), wav).replaceAll('\\', '/'),
        text,
        speaker: speaker.name,
        split: testSpeakers.has(speaker.name) ? 'test' : 'calibration',
        phones: labelsFromTiers(tiers),
      });
    } catch (error) {
      console.warn(`${speaker.name}/${file}: ${(error as Error).message}`);
      skipped++;
    }
  }
}

writeFileSync(out, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
console.log(`${entries.length} grabaciones escritas en ${out}; ${skipped} omitidas.`);
