import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { downloadFile } from '../scripts/lib/download.js';
import { isInstalled } from '../server/model-files.js';

const content = Buffer.from('0123456789'.repeat(1000));
const file = { name: 'm.bin', size: content.length, sha256: createHash('sha256').update(content).digest('hex') };

let server: Server;
let url = '';
let directory = '';
let mode: 'ok' | 'ignore-range' | 'truncate' | 'corrupt' | 'missing' = 'ok';
let ranges: (string | undefined)[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    ranges.push(req.headers.range);
    if (mode === 'missing') return void res.writeHead(404).end();
    const body = mode === 'corrupt' ? Buffer.alloc(content.length, 'x') : content;
    const from = mode === 'ignore-range' ? 0 : Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0);
    if (from > 0) res.writeHead(206, { 'content-range': `bytes ${from}-${body.length - 1}/${body.length}` });
    else res.writeHead(200);
    res.end(mode === 'truncate' ? body.subarray(from, from + 3000) : body.subarray(from));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/m.bin`;
});
afterAll(async () => {
  server.close();
  await rm(directory, { recursive: true, force: true });
});
beforeEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = await mkdtemp(join(tmpdir(), 'tutor-dl-'));
  mode = 'ok';
  ranges = [];
});

const target = () => join(directory, file.name);

describe('download', () => {
  it('downloads, verifies and then skips', async () => {
    expect(await downloadFile(url, directory, file)).toBe('downloaded');
    expect(await readFile(target())).toEqual(content);
    expect(isInstalled(directory, [file])).toBe(true);
    expect(await downloadFile(url, directory, file)).toBe('already');
    expect(ranges).toHaveLength(1);
  });

  it('keeps a partial file and resumes it', async () => {
    mode = 'truncate';
    await expect(downloadFile(url, directory, file)).rejects.toThrow('incompleta');
    expect(existsSync(target())).toBe(false);
    expect(isInstalled(directory, [file])).toBe(false);
    mode = 'ok';
    await downloadFile(url, directory, file);
    expect(ranges.at(-1)).toBe('bytes=3000-');
    expect(await readFile(target())).toEqual(content);
  });

  it('restarts when the server ignores the range', async () => {
    await writeFile(`${target()}.part`, content.subarray(0, 500));
    mode = 'ignore-range';
    await downloadFile(url, directory, file);
    expect(await readFile(target())).toEqual(content);
  });

  it('discards corrupt content', async () => {
    mode = 'corrupt';
    await expect(downloadFile(url, directory, file)).rejects.toThrow('SHA-256');
    expect(existsSync(target())).toBe(false);
    expect(existsSync(`${target()}.part`)).toBe(false);
  });

  it('removes a damaged installed file and reports HTTP errors', async () => {
    await writeFile(target(), 'broken');
    mode = 'missing';
    await expect(downloadFile(url, directory, file)).rejects.toThrow('404');
    expect(existsSync(target())).toBe(false);
  });
});
