/**
 * Converts the downloaded KoelLabs/EpaDB copy (train-*.parquet, test-*.parquet) to wav/ and
 * manifest.jsonl. Its licence is CC BY-NC 4.0: keep the data outside the project.
 * Usage: npm run import:epadb [-- --root <dir> --out <dir>]   (default: ~/english-data/epadb)
 * The label mapping and its caveats are documented in lib/epadb.ts.
 */
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { importEpadb } from './lib/epadb-import.js';

const { values } = parseArgs({ options: { root: { type: 'string' }, out: { type: 'string' } } });
const root = resolve(values.root ?? join(homedir(), 'english-data', 'epadb'));
const out = resolve(values.out ?? root);
const entries = importEpadb(root, out);
writeFileSync(join(out, 'manifest.jsonl'), entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
for (const split of ['calibration', 'test']) {
  const of = entries.filter((e) => e.split === split);
  console.log(`${split}: ${new Set(of.map((e) => e.speaker)).size} hablantes, ${of.length} grabaciones`);
}
