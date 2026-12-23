// Browser tests of the real app: server + built web client + real engine, driven through Chromium.
// Run: npm run build && npm run e2e   (CI installs the browser with `npx playwright install --with-deps chromium`)
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 8099);

// A fresh key per run for reading card reports back (report.spec.ts). Test workers inherit it through the environment.
process.env.E2E_REPORTS_KEY ??= generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const REPORTS_PUBLIC_KEY = createPublicKey(process.env.E2E_REPORTS_KEY).export({ type: 'spki', format: 'der' }).toString('base64');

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
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: 'node --no-warnings ../apps/server/dist/main.js',
    url: `http://localhost:${PORT}/health`,
    timeout: 60_000,
    reuseExistingServer: false,
    env: { PORT: String(PORT), DB_PATH: ':memory:', BACKUP_EVERY_MS: '0', BOT_MIN_MS: '40', BOT_MAX_MS: '80', REPORTS_PUBLIC_KEY },
  },
});
