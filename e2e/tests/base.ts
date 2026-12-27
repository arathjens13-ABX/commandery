// The `test` every spec uses. Each worker runs its own copy of the server, so spec files can run side by side without
// seeing each other's games, queue or tier list.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { test as base } from '@playwright/test';

export * from '@playwright/test';

/** Two ports per worker: the shared server, and one for a spec that starts its own (restart.spec.ts). */
export const workerPort = (): number => Number(process.env.E2E_PORT ?? 8099) + 2 * Number(process.env.TEST_PARALLEL_INDEX ?? 0);

export const test = base.extend<object, { appServer: string }>({
  appServer: [
    async ({}, use) => { // eslint-disable-line no-empty-pattern
      if (process.env.LIVE_URL) return use(process.env.LIVE_URL); // live.config.ts: a site that is already running
      const port = workerPort();
      const url = `http://localhost:${port}`;
      if (await fetch(`${url}/health`).then(() => true, () => false)) throw new Error(`Something already answers on port ${port}. Stop it, or set E2E_PORT.`);
      const server = spawn(process.execPath, ['--no-warnings', path.resolve(import.meta.dirname, '../../apps/server/dist/main.js')], {
        // the tiers are normally kept for five minutes: one test looking at them would hide the games of the next
        // every test is a new guest from one address, so a full run passes the public limit of 60 an hour
        env: { ...process.env, PORT: String(port), DB_PATH: ':memory:', GUESTS_PER_IP_PER_HOUR: '10000', AUTH_PER_IP_PER_MIN: '1000', BACKUP_EVERY_MS: '0', META_CACHE_MS: '0', RATED_MIN_TURNS_EACH: '0', BOT_MIN_MS: '40', BOT_MAX_MS: '80', REPORTS_PUBLIC_KEY: process.env.E2E_REPORTS_PUBLIC_KEY },
        stdio: ['ignore', 'ignore', 'inherit'],
      });
      const gone = new Promise((r) => server.once('exit', r));
      try {
        for (let i = 0; ; i++) {
          if (await fetch(`${url}/health`).then((r) => r.ok, () => false)) break;
          if (i > 240 || server.exitCode !== null) throw new Error('The server did not start. Run `npm run build` first.');
          await new Promise((r) => setTimeout(r, 250));
        }
        await use(url);
      } finally {
        server.kill('SIGKILL');
        await gone;
      }
    },
    { scope: 'worker', timeout: 90_000 },
  ],
  baseURL: async ({ appServer }, use) => use(appServer),
});
