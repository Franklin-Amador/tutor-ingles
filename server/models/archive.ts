/** Extraction with Windows' own tar.exe, refusing anything that could write outside the target. */
import { execFile } from 'node:child_process';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export class ArchiveError extends Error {}

export function tarPath(): string {
  return process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
}

/** True for a relative path that stays inside the directory it is extracted into. */
export function isSafeEntry(name: string): boolean {
  const path = name.replaceAll('\\', '/');
  if (!path || path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return false;
  return !path.split('/').some((part) => part === '..' || part.includes(':'));
}

/**
 * @param names `tar -tf` lines. @param verbose `tar -tvf` lines, whose first character is the type:
 * only regular files and directories are accepted (no symlinks, hard links or devices).
 */
export function checkListing(names: string[], verbose: string[]): void {
  if (names.length === 0) throw new ArchiveError('El archivo comprimido está vacío.');
  const bad = names.find((n) => !isSafeEntry(n));
  if (bad !== undefined) throw new ArchiveError(`Entrada peligrosa en el archivo comprimido: ${bad}`);
  if (verbose.length !== names.length) throw new ArchiveError('Listado del archivo comprimido incoherente.');
  const link = verbose.find((line) => !/^[-d]/.test(line) || / link to /.test(line));
  if (link !== undefined) throw new ArchiveError(`El archivo comprimido contiene un enlace o entrada especial: ${link}`);
}

const lines = (text: string) => text.split(/\r?\n/).filter((l) => l.length > 0);
const options = (signal?: AbortSignal) => ({ maxBuffer: 16 * 1024 * 1024, windowsHide: true, signal });

/** `destination` must be a new, empty directory. */
export async function extract(archive: string, destination: string, signal?: AbortSignal): Promise<void> {
  if ((await readdir(destination)).length > 0) throw new ArchiveError('La carpeta de extracción no está vacía.');
  const tar = tarPath();
  // Each listing decompresses the whole archive, so run them side by side.
  const [list, verbose] = await Promise.all([
    run(tar, ['-tf', archive], options(signal)),
    run(tar, ['-tvf', archive], options(signal)),
  ]);
  checkListing(lines(list.stdout), lines(verbose.stdout));
  await run(tar, ['-xf', archive, '-C', destination], options(signal));
  await assertPlainTree(destination);
}

/** Second line of defence: nothing on disk may be a link. */
export async function assertPlainTree(directory: string): Promise<void> {
  for (const name of await readdir(directory)) {
    const path = join(directory, name);
    const info = await lstat(path);
    if (info.isDirectory()) await assertPlainTree(path);
    else if (!info.isFile()) throw new ArchiveError(`Entrada no permitida tras extraer: ${name}`);
  }
}
