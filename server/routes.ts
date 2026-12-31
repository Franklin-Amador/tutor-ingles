/** Stage B HTTP API: models, hardware, settings, voice and the conversation socket. */
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { ModelInfo, ModelsResponse } from '../shared/tutor.js';
import { LIMITS } from '../shared/types.js';
import { encodeWav } from '../shared/wav.js';
import type { Services } from './context.js';
import { recommend } from './hardware/recommend.js';
import { diskBytes, downloadBytes } from './models/catalog.js';
import { isEntryInstalled } from './models/install.js';
import { settingsSchema } from './store.js';

const idBody = z.strictObject({ id: z.string().max(60) });
const downloadBody = idBody.extend({ confirm: z.literal(true, { error: 'Falta la confirmación.' }) });
const ttsBody = z.strictObject({
  text: z.string().trim().min(1).max(LIMITS.maxTextLength),
  slow: z.boolean().optional(),
});

export function stageRoutes(services: Services): Hono {
  const { catalog, base, store, engines, downloads, conversation } = services;
  const app = new Hono();
  let measuring = false;

  app.use('*', bodyLimit({ maxSize: 8 * 1024, onError: (c) => c.json({ error: 'Petición demasiado grande.' }, 413) }));

  const body = async <T>(request: Request, schema: z.ZodType<T>): Promise<T | string> => {
    // Requiring JSON forces a preflight for any cross-origin page.
    if (!request.headers.get('content-type')?.startsWith('application/json')) return 'Se esperaba JSON.';
    try {
      const parsed = schema.safeParse(await request.json());
      return parsed.success ? parsed.data : parsed.error.issues[0]!.message;
    } catch {
      return 'JSON mal formado.';
    }
  };

  app.get('/tutor', (c) => c.json(engines.status()));
  app.get('/hardware', async (c) => c.json(await services.hardware()));
  app.get('/settings', (c) => c.json(store.settings()));
  app.put('/settings', async (c) => {
    const settings = await body(c.req.raw, settingsSchema);
    if (typeof settings === 'string') return c.json({ error: settings }, 400);
    store.saveSettings(settings);
    return c.json(settings);
  });

  app.get('/models', async (c) => {
    const hardware = await services.hardware();
    const measurements = store.measurements();
    const models = catalog.map((entry): ModelInfo => {
      const installed = isEntryInstalled(base, entry);
      const measurement = measurements[entry.id] ?? null;
      return {
        id: entry.id,
        role: entry.role,
        name: entry.name,
        licence: entry.licence,
        notes: entry.notes,
        downloadBytes: downloadBytes(entry),
        diskBytes: diskBytes(entry),
        installed,
        recommendation: recommend(hardware, entry, { installed, measurement }),
        measurement,
      };
    });
    return c.json({ hardware, models, job: downloads.current(), directory: base } satisfies ModelsResponse);
  });

  app.get('/models/job', (c) => c.json({ job: downloads.current() }));

  app.post('/models/download', async (c) => {
    const request = await body(c.req.raw, downloadBody);
    if (typeof request === 'string') return c.json({ error: request }, 400);
    const entry = catalog.find((e) => e.id === request.id);
    if (!entry) return c.json({ error: 'Modelo desconocido.' }, 404);
    if (!downloads.start(entry)) return c.json({ error: 'Ya hay una descarga en curso.' }, 409);
    return c.json({ job: downloads.current() }, 202);
  });

  app.post('/models/cancel', async (c) => {
    const request = await body(c.req.raw, idBody);
    if (typeof request === 'string') return c.json({ error: request }, 400);
    return downloads.cancel(request.id) ? c.json({ ok: true }) : c.json({ error: 'No hay esa descarga.' }, 404);
  });

  app.post('/models/measure', async (c) => {
    const request = await body(c.req.raw, idBody);
    if (typeof request === 'string') return c.json({ error: request }, 400);
    const entry = catalog.find((e) => e.id === request.id && e.role === 'llm');
    if (!entry) return c.json({ error: 'Modelo desconocido.' }, 404);
    if (!services.simulated && !isEntryInstalled(base, entry)) return c.json({ error: 'Ese modelo no está instalado.' }, 409);
    if (measuring || conversation.active()) {
      return c.json({ error: 'Termina la conversación o la medición en curso antes de medir.' }, 409);
    }
    measuring = true;
    try {
      return c.json(await services.measure(entry.id));
    } catch (error) {
      console.error(error);
      return c.json({ error: error instanceof Error ? error.message : 'No se pudo medir.' }, 500);
    } finally {
      measuring = false;
    }
  });

  app.post('/tts', async (c) => {
    const request = await body(c.req.raw, ttsBody);
    if (typeof request === 'string') return c.json({ error: request }, 400);
    const status = engines.status();
    if (!services.simulated && status.voices.length === 0) {
      return c.json({ error: 'No hay ninguna voz instalada. Descárgala en «Modelos».' }, 503);
    }
    try {
      const { voice, speed } = store.settings();
      const rate = request.slow ? Math.max(0.5, speed * 0.7) : speed;
      const audio = await engines.speech().synthesize(request.text, voice, rate);
      engines.touch();
      return c.body(encodeWav(audio.samples, audio.sampleRate), 200, { 'content-type': 'audio/wav' });
    } catch (error) {
      console.error(error);
      return c.json({ error: 'No se pudo generar la voz.' }, 500);
    }
  });

  app.get('/conversation', conversation.handler);
  return app;
}
