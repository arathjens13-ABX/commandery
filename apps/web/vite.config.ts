import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
import type { Plugin } from 'vite';

const dataDir = path.resolve(here, '../../data/generated');

/** Dev convenience: serve /data/<file>.json straight from data/generated when it exists, else fall through to the proxy. */
function localData(): Plugin {
  const map: Record<string, string> = {
    'cards.client.json': 'cards.client.json',
    'tokens.client.json': 'tokens.client.json',
    'precons.json': 'precons.json',
    'brackets.json': 'brackets.json',
    'formats.json': 'formats.json',
    'support.json': 'support.json',
    'meta.json': 'meta.json',
  };
  return {
    name: 'commandery-local-data',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /^\/data\/([\w.]+)(\?.*)?$/.exec(req.url ?? '');
        const file = m && map[m[1]];
        if (file) {
          const p = path.join(dataDir, file);
          if (fs.existsSync(p)) {
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Cache-Control', 'no-cache');
            fs.createReadStream(p).pipe(res);
            return;
          }
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localData()],
  resolve: {
    alias: { '@commandery/shared': path.resolve(here, '../../packages/shared/src/index.ts') },
  },
  worker: { format: 'es' },
  server: {
    port: 5173,
    proxy: {
      '/ws': { target: 'http://localhost:8080', ws: true, changeOrigin: true },
      '/data': { target: 'http://localhost:8080', changeOrigin: true },
    },
  },
  build: { chunkSizeWarningLimit: 1500 },
  test: { environment: 'node', include: ['src/**/*.test.{ts,tsx}'] },
});
