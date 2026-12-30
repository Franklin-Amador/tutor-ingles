import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { LIMITS, type StatusResponse } from '../shared/types.js';
import { WavError, parseWav } from '../shared/wav.js';
import type { ModelProvider } from './model-provider.js';
import { TextError, assess } from './pronunciation/assess.js';
import type { ScoringConfig } from './pronunciation/config.js';
import { localOnly } from './security.js';

const MAX_BODY_BYTES = LIMITS.maxSeconds * LIMITS.sampleRate * 2 + 64 * 1024;

const formSchema = z.object({
  text: z
    .string({ error: 'Falta el texto.' })
    .trim()
    .min(1, 'Falta el texto.')
    .max(LIMITS.maxTextLength, `El texto supera los ${LIMITS.maxTextLength} caracteres.`),
  focus: z.string().trim().max(40).optional(),
  audio: z.instanceof(File, { error: 'Falta el archivo de audio.' }),
});

export interface AppOptions {
  provider: ModelProvider;
  config: ScoringConfig;
  ports: readonly number[];
}

export function createApp({ provider, config, ports }: AppOptions): Hono {
  const app = new Hono();
  // One inference at a time keeps memory bounded.
  let queue: Promise<unknown> = Promise.resolve();

  app.use('*', localOnly(ports));

  app.get('/api/status', (c) => {
    const installed = provider.installed();
    const status: StatusResponse = {
      model: { installed, simulated: provider.simulated, error: provider.error(), directory: provider.directory },
      ready: provider.simulated || (installed && !provider.error()),
      thresholds: { version: config.version, calibrated: config.calibrated },
      limits: { maxSeconds: LIMITS.maxSeconds, maxTextLength: LIMITS.maxTextLength },
    };
    return c.json(status);
  });

  app.post(
    '/api/pronunciation',
    bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ error: 'El audio es demasiado grande.' }, 413) }),
    async (c) => {
      let body: Record<string, unknown>;
      try {
        body = await c.req.parseBody();
      } catch {
        return c.json({ error: 'Petición mal formada.' }, 400);
      }
      const form = formSchema.safeParse(body);
      if (!form.success) return c.json({ error: form.error.issues[0]!.message }, 400);

      let wav;
      try {
        wav = parseWav(new Uint8Array(await form.data.audio.arrayBuffer()));
      } catch (error) {
        if (error instanceof WavError) return c.json({ error: error.message }, 400);
        throw error;
      }
      if (wav.sampleRate !== LIMITS.sampleRate) return c.json({ error: 'El WAV debe ser de 16 kHz.' }, 400);
      if (wav.samples.length > LIMITS.maxSeconds * LIMITS.sampleRate) {
        return c.json({ error: `El audio supera los ${LIMITS.maxSeconds} segundos.` }, 413);
      }

      const model = await provider.get();
      if (!model) {
        return c.json({ error: provider.error() ?? 'El modelo de pronunciación no está instalado.' }, 503);
      }
      const samples = wav.samples;
      const run = queue.then(() => assess(model, config, samples, form.data.text, form.data.focus));
      queue = run.catch(() => undefined);
      try {
        return c.json(await run);
      } catch (error) {
        if (error instanceof TextError) return c.json({ error: error.message }, 400);
        console.error(error);
        return c.json({ error: 'Error interno al analizar el audio.' }, 500);
      }
    },
  );

  app.all('/api/*', (c) => c.json({ error: 'No encontrado.' }, 404));
  return app;
}
