// ZEROPOINT multiplayer server — standalone entry point.
//
//   node server/relay.mjs            # listens on :8787
//   PORT=8080 node server/relay.mjs  # custom port
//
// Deploy this file (plus server/relay-core.mjs, package.json and node_modules
// with `ws`) to any host that keeps a Node process running — Fly.io, Render,
// Railway, a VPS. Clients connect to wss://<your-host>/ws and the game picks the
// URL up from VITE_RELAY_URL at build time or window.__ZEROPOINT_RELAY__ at run
// time (see README).
//
// Behind TLS the host's proxy must forward WebSocket upgrades for /ws.

import { createServer } from 'node:http';
import { createRelay } from './relay-core.mjs';

const port = Number(process.env.PORT ?? 8787);
const allowedOrigins = String(process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const relay = createRelay({ allowedOrigins });

const http = createServer((req, res) => {
  if (req.url === '/health' || req.url === '/') {
    res.writeHead(200, {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
    });
    res.end(JSON.stringify({ ok: true, service: 'zeropoint-relay', ...relay.stats() }));
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('ZEROPOINT relay — connect with a WebSocket to /ws');
});

relay.attach(http);

http.listen(port, '0.0.0.0', () => {
  console.log(`[relay] listening on :${port} — ws://localhost:${port}/ws — health http://localhost:${port}/health`);
  if (allowedOrigins.length) console.log(`[relay] allowed origins: ${allowedOrigins.join(', ')}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`[relay] ${signal} — shutting down`);
    http.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000);
  });
}
