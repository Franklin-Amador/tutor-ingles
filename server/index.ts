import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.js';
import { createModelProvider } from './model-provider.js';
import { modelDirectory, projectRoot } from './paths.js';
import { loadScoringConfig } from './pronunciation/config.js';

const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT ?? 8787);
const root = projectRoot();
// The simulated model is a development tool; `npm start` ignores the variable.
const simulated = dev && process.env.PRON_FAKE_MODEL === '1';
const provider = createModelProvider(modelDirectory(), simulated);
const config = loadScoringConfig(join(root, 'config', 'scoring.json'));

const app = createApp({ provider, config, ports: dev ? [port, 5173] : [port] });
const web = join(root, 'dist', 'web');
if (!dev && existsSync(web)) app.use('*', serveStatic({ root: relative(process.cwd(), web) || '.' }));

const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`API en http://127.0.0.1:${port}`);
  if (dev) console.log('Abre la interfaz en http://127.0.0.1:5173');
  if (simulated) console.warn('AVISO: modelo SIMULADO activo; los resultados no son reales.');
  else if (!provider.installed()) console.warn(`Modelo no instalado en ${provider.directory}. Ver README.`);
});
server.on('error', (error) => {
  console.error(`No se pudo iniciar el servidor: ${error.message}`);
  process.exit(1);
});
