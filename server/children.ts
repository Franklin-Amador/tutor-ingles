/**
 * Every child process we start, so it is killed when we exit. On Windows libuv also puts
 * non-detached children in a job object, which covers a parent that is killed or crashes.
 */
import type { ChildProcess } from 'node:child_process';

const children = new Set<ChildProcess>();
let hooked = false;

export function track(child: ChildProcess): void {
  children.add(child);
  child.once('exit', () => children.delete(child));
  if (hooked) return;
  hooked = true;
  process.on('exit', killAll);
}

export function killAll(): void {
  for (const child of children) child.kill('SIGKILL');
  children.clear();
}
