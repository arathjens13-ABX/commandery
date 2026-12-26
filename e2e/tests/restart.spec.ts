// Real restarts under a running game: this file starts and stops a server of its own, with its database on disk.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { decision, handNames, mockArt, startPracticeGame, untilMyMain, watchErrors } from './helpers';

const PORT = Number(process.env.E2E_PORT ?? 8099) + 1;
test.use({ baseURL: `http://localhost:${PORT}` });

let dir = '';
let server: ChildProcess | null = null;

async function start(): Promise<void> {
  server = spawn(process.execPath, ['--no-warnings', path.resolve(import.meta.dirname, '../../apps/server/dist/main.js')], {
    env: { ...process.env, PORT: String(PORT), DB_PATH: path.join(dir, 'live.db'), BACKUP_EVERY_MS: '0', BOT_MIN_MS: '40', BOT_MAX_MS: '80' }, stdio: 'ignore',
  });
  await expect.poll(() => fetch(`http://localhost:${PORT}/health`).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
}
async function stop(signal: 'SIGTERM' | 'SIGKILL'): Promise<void> {
  const p = server;
  server = null;
  if (!p || p.exitCode !== null) return;
  const gone = new Promise((r) => p.once('exit', r));
  p.kill(signal);
  await gone;
}

test.beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmdry-e2e-'));
  await start();
});
test.afterEach(async () => {
  await stop('SIGKILL');
  fs.rmSync(dir, { recursive: true, force: true });
});

const turn = (page: Page) => page.locator('.wt-turn-who').innerText();
const lost = (e: string) => /WebSocket|ERR_CONNECTION|Failed to load resource|NetworkError|can.t establish/i.test(e);

test('a game goes on after an orderly restart and after the server is killed', async ({ page }) => {
  test.setTimeout(240_000);
  const errs = watchErrors(page);
  await mockArt(page);
  await startPracticeGame(page);
  await untilMyMain(page);
  const hand = await handNames(page);
  const who = await turn(page);

  await stop('SIGTERM');
  await expect(page.locator('.conn-banner')).toContainText(/The server is restarting.*Your game is saved/);
  await start();
  await expect(page.getByText(/The server restarted\. Your game goes on where you left it/).first()).toBeVisible({ timeout: 40_000 });
  await expect(page.locator('.conn-banner')).toHaveCount(0);
  await expect(decision(page)).toContainText('You have priority');
  expect(await handNames(page)).toEqual(hand);
  expect(await turn(page)).toBe(who);

  // the game takes moves again
  await decision(page).getByRole('button', { name: /^Pass priority/ }).click();
  const sure = decision(page).getByRole('button', { name: /^Yes, pass/ });
  if (await sure.isVisible({ timeout: 1500 }).catch(() => false)) { await page.waitForTimeout(400); await sure.click(); }
  await untilMyMain(page);
  const later = await handNames(page);

  // no warning this time, and the page is loaded afresh
  await stop('SIGKILL');
  await start();
  await page.reload();
  await expect(decision(page)).toContainText('You have priority', { timeout: 40_000 });
  expect(await handNames(page)).toEqual(later);
  await untilMyMain(page);
  expect(errs.filter((e) => !lost(e))).toEqual([]);
});
