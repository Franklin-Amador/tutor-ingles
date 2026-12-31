import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { streamChat } from '../server/llm/client.js';
import { createLlamaServer, serverArgs } from '../server/llm/llama-server.js';
import { createSpeechHost } from '../server/speech/host.js';

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const messages = [{ role: 'user' as const, content: 'hi' }];
const collect = async (stream: AsyncIterable<string>) => {
  let out = '';
  for await (const part of stream) out += part;
  return out;
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('llama client', () => {
  let server: Server;
  let url = '';
  let seen: { auth?: string | undefined; body?: Record<string, unknown> } = {};
  let closed = false;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        seen = { auth: req.headers.authorization, body: JSON.parse(raw) };
        if (req.url!.startsWith('/broken')) return void res.writeHead(500).end();
        res.writeHead(200);
        if (req.url!.startsWith('/endless')) {
          res.on('close', () => (closed = true));
          return void res.write('data: {"choices":[{"delta":{"content":"a"}}]}\n\n');
        }
        // Events split across packets, a role-only delta, reasoning and timings.
        res.write('data: {"choices":[{"delta":{"role":"assistant"}}]}\n\ndata: {"choices":[{"delta":{"con');
        res.write('tent":"Hel"}}]}\n\n: comment\ndata: {"choices":[{"delta":{"reasoning_content":"x"}}]}\n\n');
        res.end('data: {"choices":[{"delta":{"content":"lo"}}],"timings":{"prompt_n":5,"predicted_n":2,"predicted_per_second":9}}\n\ndata: [DONE]\n\n');
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  it('streams content only, with the key and no thinking', async () => {
    let rate = 0;
    expect(await collect(streamChat(url, 'k', messages, { onStats: (s) => (rate = s.tokensPerSecond) }))).toBe('Hello');
    expect(rate).toBe(9);
    expect(seen.auth).toBe('Bearer k');
    expect(seen.body).toMatchObject({ stream: true, cache_prompt: true, chat_template_kwargs: { enable_thinking: false } });
  });

  it('reports HTTP errors', async () => {
    await expect(collect(streamChat(`${url}/broken`, 'k', messages))).rejects.toThrow('500');
  });

  it('can be aborted mid-stream', async () => {
    const abort = new AbortController();
    const stream = streamChat(`${url}/endless`, 'k', messages, { signal: abort.signal });
    await expect(
      (async () => {
        for await (const _ of stream) abort.abort();
      })(),
    ).rejects.toThrow();
    await expect.poll(() => closed).toBe(true);
  });
});

describe('llama-server process', () => {
  let engine: ReturnType<typeof createLlamaServer> | null = null;
  afterEach(() => {
    engine?.stop();
    for (const name of ['FAKE_FAIL_ALWAYS', 'FAKE_FAIL_GPU', 'FAKE_CRASH_AFTER_CHAT']) delete process.env[name];
  });
  const create = (compute: 'cpu' | 'gpu' = 'cpu') =>
    (engine = createLlamaServer({
      executable: process.execPath,
      prefixArgs: [fixture('fake-llama-server.mjs')],
      model: 'm.gguf',
      compute,
      threads: 2,
      startTimeoutMs: 15_000,
    }));

  it('binds loopback only, with one slot, no web UI and no thinking', () => {
    const args = serverArgs({ executable: '', model: 'm', compute: 'cpu', threads: 4 }, 1234, 'cpu').join(' ');
    expect(args).toContain('--host 127.0.0.1 --port 1234 --no-webui');
    expect(args).toContain('--reasoning off');
    expect(args).toContain('--parallel 1 -c 3072');
    expect(args).toContain('--device none');
  });

  it('starts, chats with its random key and dies on stop', async () => {
    const server = create();
    expect(await collect(server.chat(messages))).toBe('Hello there.');
    const pid = server.pid()!;
    expect(alive(pid)).toBe(true);
    server.stop();
    await expect.poll(() => alive(pid)).toBe(false);
  });

  it('falls back from GPU to CPU and says so', async () => {
    process.env.FAKE_FAIL_GPU = '1';
    expect(await create('gpu').start()).toContain('procesador');
  });

  it('restarts after a crash, up to a limit', async () => {
    process.env.FAKE_CRASH_AFTER_CHAT = '1';
    const server = create();
    for (let i = 0; i < 3; i++) {
      expect(await collect(server.chat(messages))).toBe('Hello there.');
      await expect.poll(() => server.pid()).toBeUndefined();
    }
    await expect(collect(server.chat(messages))).rejects.toThrow('demasiadas veces');
  });

  it('gives up when it cannot start', async () => {
    process.env.FAKE_FAIL_ALWAYS = '1';
    await expect(create().start()).rejects.toThrow('al arrancar');
  });

  it.runIf(process.platform === 'win32')('leaves no child behind when the parent is killed', async () => {
    const parent = spawn(process.execPath, [fixture('parent.mjs')], { stdio: ['ignore', 'pipe', 'ignore'] });
    const pid = await new Promise<number>((done) => parent.stdout.once('data', (d) => done(Number(d))));
    expect(alive(pid)).toBe(true);
    parent.kill('SIGKILL');
    await expect.poll(() => alive(pid), { timeout: 5000 }).toBe(false);
  });
});

describe('speech process', () => {
  const host = () =>
    createSpeechHost({ stt: null, tts: null, vad: null, threads: 1 }, { script: fixture('speech-worker.mjs'), execArgv: [], timeoutMs: 1500 });

  it('forwards requests and errors, and stops the child', async () => {
    const speech = host();
    expect(await speech.transcribe(new Float32Array(10))).toBe('heard 10');
    await expect(speech.synthesize('x', 0, 1)).rejects.toThrow('sin voz');
    const pid = speech.pid()!;
    speech.stop();
    await expect.poll(() => alive(pid)).toBe(false);
  });

  it('recovers from a crash and a hang, then stops retrying', async () => {
    const speech = host();
    await expect(speech.transcribe(new Float32Array(1))).rejects.toThrow('inesperadamente');
    expect(await speech.transcribe(new Float32Array(3))).toBe('heard 3');
    await expect(speech.transcribe(new Float32Array(2))).rejects.toThrow('no responde');
    for (let i = 0; i < 2; i++) await expect(speech.transcribe(new Float32Array(1))).rejects.toThrow();
    await expect(speech.transcribe(new Float32Array(3))).rejects.toThrow('demasiadas veces');
    speech.stop();
  });
});
