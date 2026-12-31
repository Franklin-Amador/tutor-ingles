import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { createApp } from '../server/app.js';
import { createServices, type Services } from '../server/context.js';
import { DEFAULT_SETTINGS, createStore } from '../server/store.js';
import type { ModelsResponse, ServerMessage } from '../shared/tutor.js';

let directory = '';
let server: ReturnType<typeof serve>;
let port = 0;
let app: ReturnType<typeof createApp>;
let services: Services;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'tutor-server-'));
  services = createServices({ simulated: true, dataDirectory: directory, modelsDirectory: join(directory, 'models') });
  // The port is only known after listening, so reserve one first.
  const { createServer } = await import('node:net');
  port = await new Promise<number>((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const p = (probe.address() as AddressInfo).port;
      probe.close(() => done(p));
    });
  });
  app = createApp({ provider: services.provider, config: services.config, services, ports: [port] });
  await new Promise<void>((done) => {
    server = serve(
      { fetch: app.fetch, port, hostname: '127.0.0.1', websocket: { server: new WebSocketServer({ noServer: true, maxPayload: 65536 }) } },
      () => done(),
    );
  });
});
afterAll(async () => {
  server.close();
  await rm(directory, { recursive: true, force: true });
});

const open = (headers: Record<string, string>) =>
  new Promise<WebSocket>((done, fail) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/conversation`, { headers });
    const messages: ServerMessage[] = [];
    Object.assign(socket, { messages });
    socket.on('message', (data, binary) => binary || messages.push(JSON.parse(data.toString())));
    socket.once('open', () => done(socket));
    socket.once('error', fail);
  });
const origin = () => ({ origin: `http://127.0.0.1:${port}` });
const received = (socket: WebSocket) => (socket as unknown as { messages: ServerMessage[] }).messages;
const closeCode = (socket: WebSocket) => new Promise<number>((done) => socket.once('close', done));

describe('conversation socket', () => {
  it.each([
    ['another origin', { origin: 'https://evil.example' }],
    ['no origin', {}],
    ['another host', { origin: 'http://evil.example', host: 'evil.example' }],
  ] as [string, Record<string, string>][])('refuses %s before upgrading', async (_name, headers) => {
    await expect(open(headers)).rejects.toThrow('403');
  });

  it('allows one conversation and validates messages', async () => {
    const first = await open(origin());
    first.send(JSON.stringify({ type: 'start' }));
    await expect.poll(() => received(first).map((m) => m.type)).toContain('speech_end');
    expect(received(first)[0]).toMatchObject({ type: 'ready', simulated: true });

    const second = await open(origin());
    expect(await closeCode(second)).toBe(1013);

    const closing = closeCode(first);
    first.send(JSON.stringify({ type: 'typed', text: 'x'.repeat(1000) }));
    expect(await closing).toBe(1008);

    const again = await open(origin());
    const tooBig = closeCode(again);
    again.send(new Uint8Array(70_000));
    expect(await tooBig).toBe(1009);
    const last = await open(origin());
    last.send(JSON.stringify({ type: 'start' }));
    await expect.poll(() => received(last).length).toBeGreaterThan(0);
    last.close();
  });
});

describe('stage B api', () => {
  const headers = () => ({ host: `127.0.0.1:${port}`, 'content-type': 'application/json' });
  const post = (path: string, body: unknown, extra: Record<string, string> = {}) =>
    app.request(path, { method: 'POST', headers: { ...headers(), ...extra }, body: JSON.stringify(body) });

  it('downloads only catalogue ids, only when confirmed', async () => {
    expect((await post('/api/models/download', { id: 'qwen3.5-0.8b' })).status).toBe(400);
    expect((await post('/api/models/download', { id: 'nope', confirm: true })).status).toBe(404);
    expect((await post('/api/models/download', { id: 'x', confirm: true, url: 'https://evil.example/a' })).status).toBe(400);
    expect((await post('/api/models/download', { id: 'silero-vad', confirm: true }, { 'content-type': 'text/plain' })).status).toBe(400);
    expect((await post('/api/models/download', { id: 'silero-vad', confirm: true }, { origin: 'https://evil.example' })).status).toBe(403);
  });

  it('lists models with hardware and recommendations', { timeout: 30_000 }, async () => {
    const body = await (await app.request('/api/models', { headers: headers() })).json() as ModelsResponse;
    expect(body.models.length).toBeGreaterThan(10);
    expect(body.hardware.totalRam).toBeGreaterThan(0);
    expect(body.models[0]).toMatchObject({ installed: false, recommendation: { measured: false } });
  });

  it('validates and stores settings atomically', async () => {
    const put = (body: unknown) => app.request('/api/settings', { method: 'PUT', headers: headers(), body: JSON.stringify(body) });
    expect((await put({ ...DEFAULT_SETTINGS, silenceMs: 5 })).status).toBe(400);
    expect((await put({ ...DEFAULT_SETTINGS, level: 'C1' })).status).toBe(200);
    expect(createStore(directory).settings().level).toBe('C1');
  });

  it('speaks a model phrase', async () => {
    const res = await post('/api/tts', { text: 'I saw a ship' });
    expect(res.headers.get('content-type')).toBe('audio/wav');
    expect((await post('/api/tts', { text: 'x'.repeat(400) })).status).toBe(400);
  });

  it('speaks slower when asked', async () => {
    const synthesize = vi.spyOn(services.engines.speech(), 'synthesize');
    const speedFor = async (body: object) => {
      expect((await post('/api/tts', { text: 'I saw a ship', ...body })).status).toBe(200);
      return synthesize.mock.lastCall![2];
    };
    const { speed } = services.store.settings();
    expect(await speedFor({})).toBe(speed);
    expect(await speedFor({ slow: false })).toBe(speed);
    expect(await speedFor({ slow: true })).toBeCloseTo(speed * 0.7);
    services.store.saveSettings({ ...services.store.settings(), speed: 0.6 });
    expect(await speedFor({ slow: true })).toBe(0.5);
    services.store.saveSettings({ ...services.store.settings(), speed });
    expect((await post('/api/tts', { text: 'I saw a ship', slow: 'yes' })).status).toBe(400);
    expect((await post('/api/tts', { text: 'I saw a ship', speed: 2 })).status).toBe(400);
    synthesize.mockRestore();
  });
});
