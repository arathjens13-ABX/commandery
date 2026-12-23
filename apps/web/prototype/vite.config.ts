// Standalone build of the table prototype: `npx vite build -c prototype/vite.config.ts` -> prototype/dist
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({
  root: here, base: './', plugins: [react()],
  resolve: { alias: { '@commandery/shared': path.resolve(here, '../../../packages/shared/src/index.ts') } },
  worker: { format: 'es' },
  build: { outDir: path.join(here, 'dist'), emptyOutDir: true, rollupOptions: { input: { index: path.join(here, 'index.html'), table: path.join(here, 'table.html') } } },
  server: { port: 5199 },
});
