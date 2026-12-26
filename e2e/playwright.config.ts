// Browser tests of the real app: server + built web client + real engine, driven through a browser (Chromium unless E2E_BROWSERS says otherwise).
// Run: npm run build && npm run e2e   (CI installs the browser with `npx playwright install --with-deps chromium`)
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 8099);

// A fresh key per run for reading card reports back (report.spec.ts). Test workers inherit it through the environment.
process.env.E2E_REPORTS_KEY ??= generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const REPORTS_PUBLIC_KEY = createPublicKey(process.env.E2E_REPORTS_KEY).export({ type: 'spki', format: 'der' }).toString('base64');

// Chromium runs everything. Firefox and WebKit (Safari's engine) run the site, look and table tests:
//   npx playwright install firefox webkit && E2E_BROWSERS=firefox,webkit npm run e2e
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
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]] : 'list',
  outputDir: 'test-results',
  use: {
    baseURL: `http://localhost:${PORT}`,
    actionTimeout: 10_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}),
  },
  projects: BROWSERS.map((b) => ({ name: b, ...PROJECTS[b] })),
  webServer: {
    command: 'node --no-warnings ../apps/server/dist/main.js',
    url: `http://localhost:${PORT}/health`,
    timeout: 60_000,
    reuseExistingServer: false,
    // the tiers are normally kept for five minutes: one test looking at them would hide the games of the next
    // every test is a new guest from one address, so a full run passes the public limit of 60 an hour
    env: { PORT: String(PORT), DB_PATH: ':memory:', GUESTS_PER_IP_PER_HOUR: '10000', AUTH_PER_IP_PER_MIN: '1000', BACKUP_EVERY_MS: '0', META_CACHE_MS: '0', RATED_MIN_TURNS_EACH: '0', BOT_MIN_MS: '40', BOT_MAX_MS: '80', REPORTS_PUBLIC_KEY },
  },
});
