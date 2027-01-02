// Browser tests of the real app
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

process.env.E2E_REPORTS_KEY ??= generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
process.env.E2E_REPORTS_PUBLIC_KEY = createPublicKey(process.env.E2E_REPORTS_KEY).export({ type: 'spki', format: 'der' }).toString('base64');

if (process.env.LIVE_URL) throw new Error('LIVE_URL is only for the live site check: npm run check:live');

const viewport = { width: 1440, height: 900 };
const acrossBrowsers = /(accounts|restart|ladder|profile|look|lobby|table|blocked|bots|botSpeed|symbols|replays|gameDecks|randomBattle|duel|formats|explain|byHand|guided|sound|handAdvice|playmat|backToMain)\.spec\.ts/;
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
