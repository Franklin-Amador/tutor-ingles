/** Runs llama-server.exe as a private child: loopback, random port and key, no web UI. */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { track } from '../children.js';
import { privateEnv } from '../native.js';
import { LlmError, streamChat } from './client.js';
import type { ChatMessage, ChatOptions, LlmEngine } from './types.js';

export interface LlamaOptions {
  executable: string;
  /** Arguments before ours (tests run a script through node). */
  prefixArgs?: string[];
  model: string;
  compute: 'cpu' | 'gpu';
  threads: number;
  contextSize?: number;
  startTimeoutMs?: number;
}

const MAX_STARTS = 3;
const WINDOW_MS = 5 * 60_000;

export function serverArgs(options: LlamaOptions, port: number, compute: 'cpu' | 'gpu'): string[] {
  return [
    '-m', options.model,
    '--host', '127.0.0.1',
    '--port', String(port),
    '--no-webui',
    '--no-slots',
    '--offline',
    '--jinja',
    '--reasoning', 'off',
    '--parallel', '1',
    '-c', String(options.contextSize ?? 3072),
    '--cache-reuse', '256',
    '-t', String(options.threads),
    ...(compute === 'cpu' ? ['--device', 'none', '-ngl', '0'] : ['-ngl', '99']),
  ];
}

const freePort = () =>
  new Promise<number>((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });

export function createLlamaServer(options: LlamaOptions): LlmEngine & { pid(): number | undefined } {
  let child: ChildProcess | null = null;
  let endpoint: { url: string; key: string } | null = null;
  let starting: Promise<string | null> | null = null;
  let compute = options.compute;
  let failures: number[] = [];
  let generation = 0;

  function stop(): void {
    generation++;
    child?.kill('SIGKILL');
    child = null;
    endpoint = null;
    starting = null;
  }

  async function launch(mode: 'cpu' | 'gpu'): Promise<void> {
    const mine = ++generation;
    const port = await freePort();
    const key = randomBytes(24).toString('hex');
    // The key travels in the environment so it does not show up in the process list.
    const process_ = spawn(options.executable, [...(options.prefixArgs ?? []), ...serverArgs(options, port, mode)], {
      env: privateEnv({ ...process.env, LLAMA_API_KEY: key }),
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    track(process_);
    let tail = '';
    process_.stderr!.on('data', (d: Buffer) => (tail = (tail + d.toString()).slice(-2000)));
    let exited: string | null = null;
    process_.once('error', (e) => (exited = e.message));
    process_.once('exit', (code) => {
      exited ??= `código ${code}`;
      if (child === process_) {
        // Crashed while running: the next request starts it again, within the limit.
        failures.push(Date.now());
        child = null;
        endpoint = null;
        starting = null;
      }
    });
    child = process_;
    const url = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + (options.startTimeoutMs ?? 120_000);
    while (Date.now() < deadline) {
      if (mine !== generation) throw new LlmError('Arranque cancelado.');
      if (exited !== null) throw new LlmError(`llama-server terminó al arrancar (${exited}). ${tail.slice(-400)}`);
      try {
        const health = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
        await health.body?.cancel();
        if (health.ok) {
          endpoint = { url, key };
          return;
        }
      } catch {
        // Not listening yet.
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    child = null;
    process_.kill('SIGKILL');
    throw new LlmError('llama-server tardó demasiado en arrancar.');
  }

  async function startOnce(): Promise<string | null> {
    failures = failures.filter((t) => Date.now() - t < WINDOW_MS);
    if (failures.length >= MAX_STARTS) {
      throw new LlmError('El modelo de conversación se ha cerrado demasiadas veces. Reinicia la aplicación.');
    }
    try {
      await launch(compute);
      return null;
    } catch (error) {
      if (compute === 'gpu') {
        compute = 'cpu';
        child = null;
        await launch('cpu').catch((again) => {
          failures.push(Date.now());
          throw again;
        });
        return 'No se pudo usar la GPU; el modelo de conversación está funcionando en el procesador.';
      }
      failures.push(Date.now());
      child = null;
      throw error;
    }
  }

  const start = (): Promise<string | null> => {
    if (endpoint) return Promise.resolve(null);
    return (starting ??= startOnce().catch((error) => {
      starting = null;
      throw error;
    }));
  };

  return {
    start,
    stop,
    pid: () => child?.pid,
    async *chat(messages: ChatMessage[], chatOptions: ChatOptions = {}) {
      await start();
      chatOptions.signal?.throwIfAborted();
      yield* streamChat(endpoint!.url, endpoint!.key, messages, chatOptions);
    },
  };
}
