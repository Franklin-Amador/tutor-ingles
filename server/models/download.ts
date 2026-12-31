/** Resumable, verified download: a file only gets its final name once it is known to be good. */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelFile } from '../model-files.js';

export class DownloadError extends Error {}

async function sizeOf(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export async function verified(path: string, file: ModelFile): Promise<boolean> {
  if ((await sizeOf(path)) !== file.size) return false;
  return !file.sha256 || (await sha256(path)) === file.sha256;
}

export async function downloadFile(
  url: string,
  directory: string,
  file: ModelFile,
  onProgress: (bytes: number) => void = () => {},
  signal?: AbortSignal,
): Promise<'already' | 'downloaded'> {
  await mkdir(directory, { recursive: true });
  const target = join(directory, file.name);
  const part = `${target}.part`;
  if (await verified(target, file)) return 'already';
  // A damaged file must not look installed while we fetch a new one.
  await rm(target, { force: true });

  let have = await sizeOf(part);
  if (have > file.size) {
    await rm(part);
    have = 0;
  }
  if (have < file.size) {
    const response = await fetch(url, {
      headers: have > 0 ? { Range: `bytes=${have}-` } : {},
      signal: signal ?? null,
    });
    const resumed =
      response.status === 206 && response.headers.get('content-range')?.startsWith(`bytes ${have}-`) === true;
    if (!response.ok || (response.status === 206 && !resumed) || !response.body) {
      await response.body?.cancel();
      throw new DownloadError(`${file.name}: respuesta HTTP ${response.status}`);
    }
    if (!resumed) have = 0; // the server ignored the range: start over
    const handle = await open(part, resumed ? 'a' : 'w');
    try {
      for await (const chunk of response.body) {
        signal?.throwIfAborted();
        have += chunk.byteLength;
        if (have > file.size) break;
        await handle.write(chunk);
        onProgress(have);
      }
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      throw new DownloadError(
        `${file.name}: descarga interrumpida (${(error as Error).message}). Vuelve a ejecutar para continuar.`,
      );
    } finally {
      await handle.close();
    }
    if (have > file.size) {
      await rm(part);
      throw new DownloadError(`${file.name}: el servidor envió más datos de lo esperado.`);
    }
    if (have < file.size) {
      throw new DownloadError(`${file.name}: descarga incompleta. Vuelve a ejecutar para continuar.`);
    }
  }
  if (!(await verified(part, file))) {
    await rm(part);
    throw new DownloadError(`${file.name}: la suma SHA-256 no coincide; se descartó el archivo.`);
  }
  await rename(part, target);
  return 'downloaded';
}
