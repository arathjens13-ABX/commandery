// Checks a site that is already running, after a deploy or by hand:
//   LIVE_URL=https://commanderyagr.fly.dev npm run check:live
// Runs tests/live.spec.ts and nothing else: players may be in the middle of a game there.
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
  retries: 1, // one dropped connection is not a broken site
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  outputDir: 'test-results-live',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    actionTimeout: 20_000,
    screenshot: 'only-on-failure',
    // the browser that GitHub's machines already have, so nothing is downloaded
    ...(process.env.LIVE_CHANNEL ? { channel: process.env.LIVE_CHANNEL } : {}),
  },
});
