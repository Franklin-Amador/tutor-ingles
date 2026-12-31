import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { LIMITS, type StatusResponse } from '../shared/types.js';
import { WavError, parseWav } from '../shared/wav.js';
import type { ModelProvider } from './model-provider.js';
import { createAssessor, type Assessor } from './assessor.js';
import { TextError, thresholdsInfo } from './pronunciation/assess.js';
import type { ScoringConfig } from './pronunciation/config.js';
import { localOnly } from './security.js';
import type { Services } from './context.js';
import { stageRoutes } from './routes.js';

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
  assessor?: Assessor;
  /** Conversation, models and settings; absent in the pronunciation-only tests. */
  services?: Services;
}

export function createApp({ provider, config, ports, services, assessor: shared }: AppOptions): Hono {
  const app = new Hono();
  const assessor = shared ?? services?.assessor ?? createAssessor(provider, config);

  app.use('*', localOnly(ports));

  app.get('/api/status', (c) => {
    const installed = provider.installed();
    const status: StatusResponse = {
      model: { installed, simulated: provider.simulated, error: provider.error(), directory: provider.directory },
      ready: provider.simulated || (installed && !provider.error()),
      thresholds: thresholdsInfo(config),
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

      try {
        const result = await assessor.assess(wav.samples, form.data.text, form.data.focus);
        if (!result) {
          return c.json({ error: provider.error() ?? 'El modelo de pronunciación no está instalado.' }, 503);
        }
        services?.engines.touch();
        return c.json(result);
      } catch (error) {
        if (error instanceof TextError) return c.json({ error: error.message }, 400);
        console.error(error);
        return c.json({ error: 'Error interno al analizar el audio.' }, 500);
      }
    },
  );

  if (services) app.route('/api', stageRoutes(services));
  app.all('/api/*', (c) => c.json({ error: 'No encontrado.' }, 404));
  return app;
}
