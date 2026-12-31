/**
 * Blocks other websites (and DNS rebinding) from using the local server: the Host must be a
 * loopback name with one of our ports, and any Origin must be one of those same addresses.
 * WebSocket upgrades are not subject to the same-origin policy, so they must carry an Origin.
 */
import type { MiddlewareHandler } from 'hono';

export function localOnly(ports: readonly number[]): MiddlewareHandler {
  const hosts = new Set(ports.flatMap((p) => [`127.0.0.1:${p}`, `localhost:${p}`]));
  const origins = new Set([...hosts].map((h) => `http://${h}`));
  return async (c, next) => {
    const host = c.req.header('host') ?? new URL(c.req.url).host;
    const origin = c.req.header('origin');
    const site = c.req.header('sec-fetch-site');
    const upgrade = c.req.header('upgrade')?.toLowerCase() === 'websocket';
    if (!hosts.has(host) || (origin !== undefined && !origins.has(origin)) || (upgrade && origin === undefined)) {
      return c.json({ error: 'Origen no permitido.' }, 403);
    }
    if (c.req.path.startsWith('/api/') && site === 'cross-site') {
      return c.json({ error: 'Origen no permitido.' }, 403);
    }
    await next();
    // The upgrade response must not be touched.
    if (upgrade) return;
    c.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'");
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cache-Control', 'no-store');
  };
}
