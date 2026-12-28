import { defineConfig, devices } from '@playwright/test';

const url = process.env.LIVE_URL;
if (!url) throw new Error('Set LIVE_URL to the address of the site to check, e.g. LIVE_URL=https://commanderyagr.fly.dev');
process.env.LIVE_URL = new URL(url).origin;

export default defineConfig({
  testDir: './tests',
  testMatch: 'live.spec.ts',
  globalSetup: './liveSetup.ts',
  timeout: 240_000,
  expect: { timeout: 30_000 },
  workers: 1,
  retries: 1,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  outputDir: 'test-results-live',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    actionTimeout: 20_000,
    screenshot: 'only-on-failure',
    ...(process.env.LIVE_CHANNEL ? { channel: process.env.LIVE_CHANNEL } : {}),
  },
});
