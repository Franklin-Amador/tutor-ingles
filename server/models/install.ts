/** Where models live, whether they are installed, and how to install them. */
import { statSync, readFileSync } from 'node:fs';
import { copyFile, link, mkdir, mkdtemp, readdir, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { extract } from './archive.js';
import { diskBytes, downloadBytes, isArchive, type CatalogEntry } from './catalog.js';
import { downloadFile, verified } from './download.js';

export function modelsBase(env: NodeJS.ProcessEnv = process.env): string {
  return env.ENGLISH_MODELS_DIR || join(env.USERPROFILE || homedir(), 'english-models');
}

/** The pronunciation model keeps its stage A location. */
export function entryDirectory(base: string, entry: CatalogEntry): string {
  return entry.role === 'pronunciation' ? join(base, 'pronunciation') : join(base, entry.role, entry.id);
}

const MARKER = 'installed.json';
const markerSchema = z.object({ sha256: z.array(z.string()), files: z.array(z.object({ path: z.string(), size: z.number() })) });

const sizeOf = (path: string) => {
  try {
    return statSync(path).size;
  } catch {
    return -1;
  }
};

const isArchiveEntry = (entry: CatalogEntry) => entry.files.some((f) => isArchive(f.name));

export function isEntryInstalled(base: string, entry: CatalogEntry): boolean {
  const directory = entryDirectory(base, entry);
  if (!isArchiveEntry(entry)) return entry.files.every((f) => sizeOf(join(directory, f.name)) === f.bytes);
  try {
    const marker = markerSchema.parse(JSON.parse(readFileSync(join(directory, MARKER), 'utf8')));
    return (
      entry.files.every((f) => marker.sha256.includes(f.sha256)) &&
      marker.files.every((f) => sizeOf(join(directory, f.path)) === f.size)
    );
  } catch {
    return false;
  }
}

async function walk(directory: string, found: string[] = []): Promise<string[]> {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, item.name);
    if (item.isDirectory()) await walk(path, found);
    else found.push(path);
  }
  return found;
}

/** Archives usually hold a single folder; the files we need may be there or at the root. */
async function contentRoot(directory: string, required: readonly string[]): Promise<string> {
  const files = await walk(directory);
  const roots = files.filter((f) => f.endsWith(required[0]!)).map((f) => dirname(f));
  const root = roots.find((r) => required.every((name) => sizeOf(join(r, name)) >= 0));
  if (!root) throw new Error(`El archivo comprimido no contiene: ${required.join(', ')}`);
  return root;
}

export async function freeDiskBytes(path: string): Promise<number> {
  let current = path;
  for (;;) {
    try {
      const info = await statfs(current);
      return info.bavail * info.bsize;
    } catch (error) {
      const parent = dirname(current);
      if (parent === current) throw error;
      current = parent;
    }
  }
}

export interface InstallProgress {
  bytes: number;
  total: number;
  step: 'descargando' | 'extrayendo';
}

/** Takes an already downloaded file instead of the network: same hash check, source left in place. */
async function importFile(from: string, staging: string, file: CatalogEntry['files'][number]): Promise<void> {
  const source = join(from, file.name);
  const expected = { name: file.name, size: file.bytes, sha256: file.sha256 };
  if (sizeOf(source) < 0) throw new Error(`No encuentro ${source}.`);
  if (!(await verified(source, expected))) throw new Error(`${file.name}: el tamaño o la suma SHA-256 no coinciden.`);
  const target = join(staging, file.name);
  if (resolve(source) === resolve(target)) return;
  await rm(target, { force: true });
  // A hard link avoids a second copy; it is not possible across drives.
  await link(source, target).catch(() => copyFile(source, target));
}

export async function installEntry(
  base: string,
  entry: CatalogEntry,
  onProgress: (p: InstallProgress) => void = () => {},
  signal?: AbortSignal,
  from?: string,
): Promise<'already' | 'installed'> {
  if (isEntryInstalled(base, entry)) return 'already';
  const directory = entryDirectory(base, entry);
  const total = downloadBytes(entry);
  const staging = isArchiveEntry(entry) ? join(base, '.downloads', entry.id) : directory;
  await mkdir(staging, { recursive: true });
  const partial = entry.files.reduce(
    (n, f) => n + Math.max(0, sizeOf(join(staging, f.name)), sizeOf(join(staging, `${f.name}.part`))),
    0,
  );
  const free = await freeDiskBytes(staging);
  if (free < diskBytes(entry) - (from ? downloadBytes(entry) : partial) + 100e6) {
    throw new Error(`No hay espacio en disco suficiente (hacen falta ${Math.ceil(diskBytes(entry) / 1e6)} MB).`);
  }
  let done = 0;
  for (const file of entry.files) {
    signal?.throwIfAborted();
    if (from) {
      await importFile(from, staging, file);
      done += file.bytes;
      onProgress({ bytes: done, total, step: 'descargando' });
      continue;
    }
    await downloadFile(
      file.url,
      staging,
      { name: file.name, size: file.bytes, sha256: file.sha256 },
      (bytes) => onProgress({ bytes: done + bytes, total, step: 'descargando' }),
      signal,
    );
    done += file.bytes;
  }
  if (!isArchiveEntry(entry)) return 'installed';

  onProgress({ bytes: total, total, step: 'extrayendo' });
  // Hashes were verified above; only now is anything unpacked.
  await mkdir(dirname(directory), { recursive: true });
  const temporary = await mkdtemp(join(dirname(directory), '.extract-'));
  try {
    const archive = entry.files.find((f) => isArchive(f.name))!;
    await extract(join(staging, archive.name), temporary, signal);
    const root = await contentRoot(temporary, entry.requires ?? []);
    for (const file of entry.files.filter((f) => !isArchive(f.name))) {
      await rename(join(staging, file.name), join(root, file.name));
    }
    const files = (await walk(root)).map((path) => ({ path: relative(root, path), size: sizeOf(path) }));
    await writeFile(join(root, MARKER), JSON.stringify({ sha256: entry.files.map((f) => f.sha256), files }));
    signal?.throwIfAborted();
    await rm(directory, { recursive: true, force: true });
    await rename(root, directory);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  if (!from || resolve(from) !== resolve(staging)) await rm(staging, { recursive: true, force: true });
  return 'installed';
}
