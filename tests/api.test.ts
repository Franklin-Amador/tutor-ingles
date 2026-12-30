import { describe, expect, it } from 'vitest';
import { createApp } from '../server/app.js';
import { createModelProvider, type ModelProvider } from '../server/model-provider.js';
import { encodeWav } from '../shared/wav.js';
import { config, speech } from './helpers.js';

const missing = createModelProvider('Z:/no-such-directory', false);
const fake = createModelProvider('Z:/no-such-directory', true);
const app = (provider: ModelProvider) => createApp({ provider, config, ports: [8787] });
const headers = { host: '127.0.0.1:8787' };

function form(text: string | null = 'ship', audio: Uint8Array<ArrayBuffer> | null = encodeWav(speech(), 16000)) {
  const data = new FormData();
  if (text !== null) data.set('text', text);
  if (audio) data.set('audio', new Blob([audio]), 'a.wav');
  return data;
}

const post = (provider: ModelProvider, body: FormData, extra: Record<string, string> = {}) =>
  app(provider).request('/api/pronunciation', { method: 'POST', body, headers: { ...headers, ...extra } });

describe('api', () => {
  it('reports a missing model and uncalibrated thresholds', async () => {
    const res = await app(missing).request('/api/status', { headers });
    expect(await res.json()).toMatchObject({
      ready: false,
      model: { installed: false, simulated: false },
      thresholds: { calibrated: false },
    });
    expect((await post(missing, form())).status).toBe(503);
  });

  it('scores with the simulated model and says so', async () => {
    const res = await post(fake, form('I saw a ship today.'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ kind: 'scored', simulated: true, shortContext: false, main: { confusionId: 'ih-iy' } });
  });

  it.each([
    ['no text', form(null)],
    ['empty text', form('   ')],
    ['long text', form('a '.repeat(200))],
    ['no audio', form('ship', null)],
    ['not a wav', form('ship', new Uint8Array(100))],
    ['wrong rate', form('ship', encodeWav(speech(), 8000))],
    ['unknown words only', form('blorptz')],
  ])('rejects %s', async (_name, body) => {
    expect((await post(fake, body)).status).toBe(400);
  });

  it('limits duration and size', async () => {
    expect((await post(fake, form('ship', encodeWav(new Float32Array(16000 * 31), 16000)))).status).toBe(413);
    expect((await post(fake, form('ship', encodeWav(new Float32Array(16000 * 40), 16000)))).status).toBe(413);
  });

  it('refuses other hosts and origins', async () => {
    expect((await post(fake, form(), { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post(fake, form(), { origin: 'http://127.0.0.1:9999' })).status).toBe(403);
    expect((await post(fake, form(), { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await app(fake).request('/api/status', { headers: { host: 'evil.example:8787' } })).status).toBe(403);
    expect((await post(fake, form(), { origin: 'http://localhost:8787' })).status).toBe(200);
  });
});
