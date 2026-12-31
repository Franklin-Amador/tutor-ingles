/**
 * `npm run models` lists the catalogue; `npm run models:download -- <id...> --yes` installs.
 * With `--from <folder>` it installs already downloaded files and never touches the network.
 */
import { detectHardware } from '../server/hardware/detect.js';
import { recommend } from '../server/hardware/recommend.js';
import { diskBytes, downloadBytes, loadCatalog } from '../server/models/catalog.js';
import { entryDirectory, installEntry, isEntryInstalled, modelsBase } from '../server/models/install.js';
import { projectRoot } from '../server/paths.js';
import { createStore } from '../server/store.js';
import { join } from 'node:path';

const catalog = loadCatalog(projectRoot());
const base = modelsBase();
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(0)} MB`;
const LABEL = { recomendado: 'recomendado', posible: 'posible', no_recomendado: 'NO recomendado' } as const;

async function list(): Promise<void> {
  const hardware = await detectHardware(base);
  const measurements = createStore(join(projectRoot(), 'data')).measurements();
  const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  console.log(`Esta PC: ${hardware.cpu} (${hardware.cores} núcleos), RAM ${gb(hardware.totalRam)} (libre ${gb(hardware.freeRam)}), disco libre ${gb(hardware.freeDisk)}`);
  console.log(`GPU: ${hardware.gpus.map((g) => `${g.name} (${gb(g.vram)})`).join(', ') || 'no detectada'}`);
  console.log(`Carpeta: ${base}\n`);
  let warning: string | null = null;
  for (const entry of catalog) {
    const installed = isEntryInstalled(base, entry);
    const r = recommend(hardware, entry, { installed, measurement: measurements[entry.id] ?? null });
    if (r.verdict !== 'no_recomendado') warning ??= r.warning;
    console.log(`${installed ? '[x]' : '[ ]'} ${entry.id.padEnd(18)} ${entry.role.padEnd(13)} ${mb(downloadBytes(entry)).padStart(8)}  ${entry.licence}`);
    console.log(`    ${entry.name}: ${LABEL[r.verdict]}${r.measured ? ' (medido)' : ''}. ${r.reason}`);
  }
  if (warning) console.log(`\nAviso: ${warning}`);
  console.log('\nDescargar: npm run models:download -- <id> [<id>...] --yes');
}

async function download(args: string[]): Promise<void> {
  const at = args.indexOf('--from');
  const from = at < 0 ? undefined : args[at + 1];
  if (at >= 0 && (!from || from.startsWith('--'))) throw new Error('--from necesita una carpeta.');
  const yes = args.includes('--yes');
  const ids = args.filter((a, i) => a !== '--yes' && (at < 0 || (i !== at && i !== at + 1)));
  const chosen = ids.map((id) => {
    const entry = catalog.find((e) => e.id === id);
    if (!entry) throw new Error(`Id desconocido: ${id}. Usa «npm run models» para ver la lista.`);
    return entry;
  });
  if (chosen.length === 0) {
    console.log('Indica qué descargar: npm run models:download -- <id> [<id>...] --yes\n');
    await list();
    process.exitCode = 1;
    return;
  }
  for (const entry of chosen) {
    console.log(`${entry.name} (licencia ${entry.licence}), ${mb(downloadBytes(entry))}, en disco ~${mb(diskBytes(entry))}`);
    console.log(`  Destino: ${entryDirectory(base, entry)}`);
    for (const f of entry.files) console.log(`  - ${f.url}\n    ${f.bytes} bytes, sha256 ${f.sha256}`);
  }
  // Installing local files is not a download, so it needs no confirmation.
  if (!yes && !from) {
    console.log('\nNo se descargó nada. Añade --yes para descargar.');
    process.exitCode = 1;
    return;
  }
  for (const entry of chosen) {
    let shown = -1;
    const result = await installEntry(base, entry, ({ bytes, total, step }) => {
      const percent = Math.floor((bytes / total) * 100);
      const what = from && step === 'descargando' ? 'verificando' : step;
      if (percent !== shown) process.stdout.write(`\r${entry.id}: ${what} ${(shown = percent)}%   `);
    }, undefined, from);
    console.log(`\r${entry.id}: ${result === 'already' ? 'ya estaba instalado' : 'instalado y verificado'}          `);
  }
}

const [command = 'list', ...args] = process.argv.slice(2);
try {
  if (command === 'download') await download(args);
  else await list();
} catch (error) {
  console.error(`\nError: ${(error as Error).message}`);
  process.exitCode = 1;
}
