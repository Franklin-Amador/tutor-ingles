import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { WebSocketServer } from 'ws';
import { CONVERSATION } from '../shared/tutor.js';
import { createApp } from './app.js';
import { killAll } from './children.js';
import { createServices } from './context.js';
import { projectRoot } from './paths.js';

const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT ?? 8787);
const root = projectRoot();
// Simulated models are a development tool; `npm start` ignores the variables.
const simulated = dev && process.env.TUTOR_FAKE === '1';
const simulatedPronunciation = dev && process.env.PRON_FAKE_MODEL === '1';
const services = createServices({ simulated, simulatedPronunciation });
const { provider, config } = services;
const url = `http://127.0.0.1:${port}`;

const app = createApp({ provider, config, services, ports: dev ? [port, 5173] : [port] });
const web = join(root, 'dist', 'web');
if (!dev && existsSync(web)) app.use('*', serveStatic({ root: relative(process.cwd(), web) || '.' }));

const sockets = new WebSocketServer({ noServer: true, maxPayload: CONVERSATION.maxMessageBytes });
const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1', websocket: { server: sockets } }, () => {
  console.log(`API en ${url}`);
  if (dev) console.log('Abre la interfaz en http://127.0.0.1:5173');
  if (simulated) console.warn('AVISO: modelos SIMULADOS; nada de lo que se ve es real.');
  else if (simulatedPronunciation) console.warn('AVISO: modelo de pronunciación SIMULADO.');
  const missing = services.engines.status().missing;
  if (missing.length) console.warn(`Faltan modelos (${missing.join(', ')}). Abre «Modelos» o ejecuta: npm run models`);
  if (process.argv.includes('--open') && process.platform === 'win32') {
    spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  }
});
server.on('error', (error) => {
  console.error(`No se pudo iniciar el servidor: ${error.message}`);
  process.exit(1);
});

let stopping = false;
function shutdown(): void {
  if (stopping) return;
  stopping = true;
  services.downloads.close();
  killAll();
  process.exit(0);
}
// SIGHUP is what closing the console window sends on Windows.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) process.on(signal, shutdown);
