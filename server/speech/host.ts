/** Client of the speech child process: lazy start, one request at a time, restart limit. */
import { fork, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { track } from '../children.js';
import { privateEnv } from '../native.js';
import type { SttEngine } from '../stt/types.js';
import type { SpeechAudio, TtsEngine } from '../tts/types.js';
import type { VadEngine } from '../vad/types.js';
import type { SpeechPaths, SpeechRequest, SpeechResponse } from './protocol.js';

export interface SpeechHost extends SttEngine, TtsEngine, VadEngine {
  stop(): void;
  pid(): number | undefined;
}

type Body = SpeechRequest extends infer R ? (R extends SpeechRequest ? Omit<R, 'id'> : never) : never;

const worker = () =>
  fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js', import.meta.url));

export function createSpeechHost(
  paths: SpeechPaths,
  options: { script?: string; execArgv?: string[]; timeoutMs?: number } = {},
): SpeechHost {
  let child: ChildProcess | null = null;
  let sequence = 0;
  let crashes: number[] = [];
  const pending = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();

  function fail(message: string): void {
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error(message));
    }
    pending.clear();
  }

  function stop(): void {
    const current = child;
    child = null;
    current?.kill('SIGKILL');
    fail('El proceso de voz se ha detenido.');
  }

  function start(): ChildProcess {
    if (child) return child;
    crashes = crashes.filter((t) => Date.now() - t < 5 * 60_000);
    if (crashes.length >= 3) throw new Error('El proceso de voz se ha cerrado demasiadas veces. Reinicia la aplicación.');
    const next = fork(options.script ?? worker(), [], {
      serialization: 'advanced',
      env: privateEnv(),
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      ...(options.execArgv ? { execArgv: options.execArgv } : {}),
    });
    track(next);
    next.on('message', (response: SpeechResponse) => {
      const waiting = pending.get(response.id);
      if (!waiting) return;
      pending.delete(response.id);
      clearTimeout(waiting.timer);
      if (response.error) waiting.reject(new Error(response.error));
      else waiting.resolve(response.value as never);
    });
    const gone = () => {
      if (child !== next) return;
      child = null;
      crashes.push(Date.now());
      fail('El proceso de voz se ha cerrado inesperadamente.');
    };
    next.on('exit', gone);
    next.on('error', gone);
    child = next;
    void call({ op: 'configure', paths }).catch(() => {});
    return next;
  }

  function call<T>(body: Body): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const target = start();
      const id = ++sequence;
      // A stuck native call cannot be cancelled: kill the process.
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('El proceso de voz no responde.'));
        stop();
      }, options.timeoutMs ?? 90_000);
      pending.set(id, { resolve, reject, timer });
      target.send({ ...body, id } as SpeechRequest, (error) => {
        if (!error) return;
        pending.delete(id);
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  return {
    transcribe: (samples) => call<string>({ op: 'stt', samples }),
    synthesize: (text, voice, speed) => call<SpeechAudio>({ op: 'tts', text, voice, speed }),
    detect: (samples) => call<boolean[]>({ op: 'vad', samples }),
    reset: async () => {
      if (child) await call({ op: 'vad-reset' });
    },
    stop,
    pid: () => child?.pid,
  };
}
