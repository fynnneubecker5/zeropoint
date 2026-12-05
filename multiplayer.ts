// Vite dev plugin: mounts the same relay that `node server/relay.mjs` runs, so
// `npm run dev` has multiplayer on ws://localhost:3000/ws with zero extra setup.
// Production hosting lives in server/relay.mjs — the logic is shared.

import type { Plugin, ViteDevServer } from 'vite';
import { createRelay } from './relay-core.mjs';

export function multiplayerPlugin(): Plugin {
  return {
    name: 'zeropoint-multiplayer',
    configureServer(server: ViteDevServer) {
      const relay = createRelay();
      relay.attach(server.httpServer as unknown as { on(event: string, listener: (...args: any[]) => void): unknown });
      server.config.logger.info('  ➜  multiplayer relay: ws://<host>/ws');
    },
  };
}
