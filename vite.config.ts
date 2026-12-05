import { defineConfig } from 'vite';
import { multiplayerPlugin } from './server/multiplayer';

const previewHost = process.env.PREVIEW_HOST ?? 'xg363rn8bd-3000.agent37.app';

export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    allowedHosts: [previewHost, 'localhost', '127.0.0.1'],
  },
  plugins: [multiplayerPlugin()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
  },
});
