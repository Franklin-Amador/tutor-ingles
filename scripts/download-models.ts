import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { MODEL } from '../server/model-files.js';
import { modelDirectory } from '../server/paths.js';
import { parseVocab } from '../server/pronunciation/acoustic/vocab.js';
import { downloadFile } from './lib/download.js';

const directory = modelDirectory();
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

console.log(`Modelo de pronunciación (licencia ${MODEL.license})`);
console.log(`Origen:  https://huggingface.co/${MODEL.repository} (revisión ${MODEL.revision})`);
console.log(`Destino: ${directory}`);
for (const f of MODEL.files) {
  console.log(`  - ${f.name}: ${f.size} bytes (${mb(f.size)})${f.sha256 ? `, sha256 ${f.sha256}` : ''}`);
}

if (!process.argv.includes('--yes')) {
  console.log('\nNo se descargó nada. Para descargar: npm run models:download -- --yes');
  process.exit(1);
}

try {
  for (const f of MODEL.files) {
    let shown = -1;
    const result = await downloadFile(MODEL.baseUrl + f.name, directory, f, (bytes) => {
      const percent = Math.floor((bytes / f.size) * 100);
      if (percent !== shown) process.stdout.write(`\r${f.name}: ${(shown = percent)}%`);
    });
    console.log(`\r${f.name}: ${result === 'already' ? 'ya estaba verificado' : 'descargado y verificado'}`);
  }
  // The checksum already matched; also make sure it is a usable token table.
  const vocabPath = join(directory, 'vocab.json');
  try {
    parseVocab(JSON.parse(readFileSync(vocabPath, 'utf8')));
  } catch (error) {
    await rm(vocabPath, { force: true });
    throw error;
  }
  console.log('Listo.');
} catch (error) {
  console.error(`\nError: ${(error as Error).message}`);
  process.exit(1);
}
