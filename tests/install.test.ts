import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkListing, extract, isSafeEntry } from '../server/models/archive.js';
import type { CatalogEntry } from '../server/models/catalog.js';
import { entryDirectory, installEntry, isEntryInstalled } from '../server/models/install.js';
import { createDownloads } from '../server/models/jobs.js';
import { makeTar, type TarEntry } from './tar.js';

let server: Server;
let origin = '';
let base = '';
const served = new Map<string, Buffer>();
let slow = false;

beforeAll(async () => {
  server = createServer((req, res) => {
    const body = served.get(req.url!);
    if (!body) return void res.writeHead(404).end();
    res.writeHead(200);
    if (!slow) return void res.end(body);
    res.write(body.subarray(0, 100));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await rm(base, { recursive: true, force: true });
});
beforeEach(async () => {
  if (base) await rm(base, { recursive: true, force: true });
  base = await mkdtemp(join(tmpdir(), 'tutor-install-'));
  slow = false;
});

function file(name: string, body: Buffer) {
  served.set(`/${name}`, body);
  return { name, url: `${origin}/${name}`, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') };
}

function archive(entries: TarEntry[], extra: CatalogEntry['files'] = []): CatalogEntry {
  return {
    id: 'voice', role: 'tts', name: 'v', licence: 'MIT', memoryMb: 1, minRamGb: 1, notes: 'n', unpackedMb: 1,
    requires: ['model.onnx', 'tokens.txt'],
    files: [file('pack.tar.bz2', makeTar(entries)), ...extra],
  };
}

const good: TarEntry[] = [
  { name: 'pack/', type: '5' },
  { name: 'pack/model.onnx', content: 'weights' },
  { name: 'pack/tokens.txt', content: 'a b c' },
  { name: 'pack/data/x', content: 'x' },
];

describe('archive safety', () => {
  it('accepts only paths that stay inside', () => {
    for (const ok of ['a', 'a/b.txt', './a', 'dir/']) expect(isSafeEntry(ok)).toBe(true);
    for (const bad of ['../a', 'a/../../b', '/etc/x', 'C:\\x', '\\\\server\\x', 'a\\..\\..\\b', 'a:stream', '']) {
      expect(isSafeEntry(bad)).toBe(false);
    }
  });

  it('refuses links and special entries in the listing', () => {
    expect(() => checkListing(['a'], ['-rw-r--r-- 0 0 0 1 a'])).not.toThrow();
    expect(() => checkListing(['a'], ['lrwxr-xr-x 0 0 0 0 a -> C:/x'])).toThrow('enlace');
    expect(() => checkListing(['a'], ['hrw-r--r-- 0 0 0 0 a link to b'])).toThrow('enlace');
    expect(() => checkListing(['a', 'b'], ['-rw- a'])).toThrow('incoherente');
    expect(() => checkListing([], [])).toThrow('vacío');
  });

  it.each<[string, TarEntry]>([
    ['a path that climbs out', { name: '../escaped.txt', content: 'no' }],
    ['a symlink', { name: 'pack/link', type: '2', link: '../../escaped.txt' }],
    ['a hard link', { name: 'pack/hard', type: '1', link: 'pack/model.onnx' }],
  ])('tar.exe never extracts %s', async (_name, hostile) => {
    const target = join(base, 'out');
    await mkdir(target);
    await writeFile(join(base, 'a.tar'), makeTar([...good, hostile]));
    await expect(extract(join(base, 'a.tar'), target)).rejects.toThrow();
    expect(await readdir(target)).toEqual([]);
    expect(existsSync(join(base, 'escaped.txt'))).toBe(false);
  });
});

describe('install', () => {
  it('verifies, extracts, adds companion files and renames into place', async () => {
    const entry = archive(good, [file('lexicon.txt', Buffer.from('word w'))]);
    expect(await installEntry(base, entry)).toBe('installed');
    const directory = entryDirectory(base, entry);
    expect(await readFile(join(directory, 'model.onnx'), 'utf8')).toBe('weights');
    expect(await readFile(join(directory, 'lexicon.txt'), 'utf8')).toBe('word w');
    expect(isEntryInstalled(base, entry)).toBe(true);
    expect(await installEntry(base, entry)).toBe('already');
    expect(await readdir(join(base, 'tts'))).toEqual(['voice']);
    expect(existsSync(join(base, '.downloads', 'voice'))).toBe(false);
    await writeFile(join(directory, 'tokens.txt'), 'damaged!');
    expect(isEntryInstalled(base, entry)).toBe(false);
  });

  it('extracts nothing when the hash does not match', async () => {
    const entry = archive(good);
    entry.files[0]!.sha256 = '0'.repeat(64);
    await expect(installEntry(base, entry)).rejects.toThrow('SHA-256');
    expect(existsSync(join(base, 'tts'))).toBe(false);
  });

  it('rejects an archive without the required files', async () => {
    const entry = archive([{ name: 'pack/model.onnx', content: 'w' }]);
    await expect(installEntry(base, entry)).rejects.toThrow('no contiene');
    expect(await readdir(join(base, 'tts'))).toEqual([]);
  });

  it('installs from a local folder without the network and leaves the source', async () => {
    const entry = archive(good, [file('lexicon.txt', Buffer.from('word w'))]);
    const from = join(base, 'downloads');
    await mkdir(from);
    for (const f of entry.files) await writeFile(join(from, f.name), served.get(`/${f.name}`)!);
    served.clear();
    expect(await installEntry(base, entry, () => {}, undefined, from)).toBe('installed');
    expect(isEntryInstalled(base, entry)).toBe(true);
    expect((await readdir(from)).sort()).toEqual(['lexicon.txt', 'pack.tar.bz2']);
  });

  it('refuses a local file that is missing or different', async () => {
    const entry = archive(good);
    const from = join(base, 'downloads');
    await mkdir(from);
    await expect(installEntry(base, entry, () => {}, undefined, from)).rejects.toThrow('No encuentro');
    await writeFile(join(from, 'pack.tar.bz2'), 'other');
    await expect(installEntry(base, entry, () => {}, undefined, from)).rejects.toThrow('SHA-256');
    expect(isEntryInstalled(base, entry)).toBe(false);
  });

  it('keeps the pronunciation model where stage A put it', () => {
    expect(entryDirectory('B', { role: 'pronunciation', id: 'x' } as CatalogEntry)).toBe(join('B', 'pronunciation'));
  });

  it('runs one download at a time and can cancel it', async () => {
    slow = true;
    const downloads = createDownloads(base);
    const entry = archive(good);
    expect(downloads.start(entry)).toBe(true);
    expect(downloads.start(entry)).toBe(false);
    await expect.poll(() => downloads.current()!.bytes).toBeGreaterThan(0);
    expect(downloads.cancel('other')).toBe(false);
    expect(downloads.cancel(entry.id)).toBe(true);
    await expect.poll(() => downloads.current()!.state).toBe('cancelado');
    slow = false;
    await expect.poll(() => downloads.start(entry)).toBe(true);
    await expect.poll(() => downloads.current()!.state, { timeout: 20_000 }).toBe('listo');
  });
});
