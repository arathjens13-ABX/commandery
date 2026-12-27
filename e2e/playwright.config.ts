// Browser tests of the real app: server + built web client + real engine, driven through a browser (Chromium unless E2E_BROWSERS says otherwise).
// Run: npm run build && npm run e2e   (CI installs the browser with `npx playwright install --with-deps chromium`)
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

// A fresh key per run for reading card reports back (report.spec.ts). Test workers inherit it through the environment.
process.env.E2E_REPORTS_KEY ??= generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
process.env.E2E_REPORTS_PUBLIC_KEY = createPublicKey(process.env.E2E_REPORTS_KEY).export({ type: 'spki', format: 'der' }).toString('base64');

// Chromium runs everything. Firefox and WebKit (Safari's engine) run the site, look and table tests:
//   npx playwright install firefox webkit && E2E_BROWSERS=firefox,webkit npm run e2e
// Everything here plays, registers and fills up the server it runs against.
if (process.env.LIVE_URL) throw new Error('LIVE_URL is only for the live site check: npm run check:live');

const viewport = { width: 1440, height: 900 };
const acrossBrowsers = /(accounts|restart|ladder|profile|look|lobby|table|blocked|bots|symbols|replays|gameDecks|randomBattle|duel|formats|explain)\.spec\.ts/;
// Tests of ways to play that duel.spec.ts already covers in those two are tagged @chromium, to save CI minutes.
const PROJECTS = {
  desktop: { use: { ...devices['Desktop Chrome'], viewport } },
  firefox: { testMatch: acrossBrowsers, grepInvert: /@chromium/, use: { ...devices['Desktop Firefox'], viewport } },
  webkit: { testMatch: acrossBrowsers, grepInvert: /@chromium/, use: { ...devices['Desktop Safari'], viewport } },
};
const BROWSERS = (process.env.E2E_BROWSERS ?? 'desktop').split(',') as (keyof typeof PROJECTS)[];

export default defineConfig({
  testDir: './tests',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  // Spec files run side by side, each worker with a server of its own (tests/base.ts). The tests mostly wait for the game, so
  // four fit on a small machine; with six on four cores some ran out of time. WebKit draws on the
  // processor and needs far more of it: four at once made tests with three windows run out of time and saved nothing over two.
  // E2E_WORKERS sets another number.
  fullyParallel: false,
  workers: Number(process.env.E2E_WORKERS) || (BROWSERS.includes('webkit') ? 2 : 4),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]] : 'list',
  outputDir: 'test-results',
  use: {
    actionTimeout: 10_000,
    trace: process.env.CI ? 'on-first-retry' : 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}),
  },
  projects: BROWSERS.map((b) => ({ name: b, ...PROJECTS[b] })),
});
