import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Directory holding package.json, both from sources and from dist/. */
export function projectRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(dir, 'package.json'))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error('package.json not found');
    dir = parent;
  }
  return dir;
}

/** Weights live outside the project (and outside OneDrive). */
export function modelDirectory(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.ENGLISH_MODELS_DIR || join(env.USERPROFILE || homedir(), 'english-models');
  return join(base, 'pronunciation');
}
