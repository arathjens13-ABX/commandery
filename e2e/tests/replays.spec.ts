// Replays: every place a finished game can be watched or downloaded from, and opening a downloaded one.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { cardsLoaded, mockArt, startPracticeGame, watchErrors } from './helpers';

const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : undefined);

async function finishGame(page: Page): Promise<string> {
  await startPracticeGame(page);
  const id = page.url().split('/').pop()!;
  await page.waitForTimeout(1500); // a few moves
  const concede = page.getByRole('button', { name: 'Concede' }).first();
  if (!(await concede.isVisible())) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await concede.click();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Game over' })).toBeVisible();
  return id;
}

/** Presses the download button inside `scope`, picks which copy, and returns the saved file. */
async function download(page: Page, scope = page.locator('body'), copy = 'With my hand'): Promise<{ name: string; path: string }> {
  await scope.getByRole('button', { name: 'Download replay' }).first().click();
  const ask = page.getByRole('dialog', { name: 'Download this replay' });
  await expect(ask).toBeVisible();
  await expect(ask).toBeInViewport({ ratio: 1 });
  await shot(page, `ask-${page.viewportSize()!.width}${new URL(page.url()).pathname.split('/')[1]}`);
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), ask.getByRole('button', { name: copy }).click()]);
  const path = await d.path();
  expect([...readFileSync(path).subarray(0, 2)]).toEqual([0x1f, 0x8b]);
  expect(d.suggestedFilename()).toMatch(/^commandery-\d{4}-\d\d-\d\d-turn-\d+-.+-vs-.+\.cmdreplay$/);
  return { name: d.suggestedFilename(), path };
}
const count = async (page: Page) => (await page.locator('.replay-ctl').innerText()).match(/\d+\/(\d+)/)![1];
const noSideScroll = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test('computer: the end screen, the lobby, the Replays page, the ended page and the viewer', async ({ page, browser }) => {
  await mockArt(page);
  const errors = watchErrors(page);
  await page.goto('/replays');
  await expect(page.getByText('No finished games yet.')).toBeVisible();
  const id = await finishGame(page);
  await shot(page, 'end-screen');
  await download(page, page.getByRole('dialog', { name: 'Game over' }));

  // leave without looking: the lobby still has it, also after a reload
  await page.getByRole('button', { name: 'Back to lobby' }).first().click();
  await page.waitForURL((u) => u.pathname === '/');
  await page.reload();
  const last = page.getByRole('region', { name: 'Your last games' });
  await expect(last).toContainText(/won, turn \d+\s*(just now|1 min ago)/);
  await shot(page, 'lobby');
  await expect(last.getByRole('link', { name: 'Watch replay' })).toBeVisible();
  await last.getByRole('link', { name: 'All replays' }).click();
  await expect(page.locator('.my-game')).toHaveCount(1);
  await shot(page, 'replays-page');
  const saved = await download(page, page.locator('.my-game'));
  const shared = await download(page, page.locator('.my-game'), 'Without my hand');

  await page.locator('.my-game').getByRole('link', { name: 'Watch replay' }).click();
  await expect(page.locator('.replay-ctl')).toBeVisible();
  const frames = await count(page);
  await expect(page.locator('.replay-note')).toHaveCount(0);
  // from my seat, with my opening hand
  await expect(page.locator('.hand-card')).toHaveCount(7);
  await shot(page, 'viewer');
  await download(page, page.locator('.replay-ctl'));
  // in the open window, Space presses its button instead of playing the replay
  await page.locator('.replay-ctl').getByRole('button', { name: 'Download replay' }).click();
  await page.getByRole('dialog', { name: 'Download this replay' }).getByRole('button', { name: 'With my hand' }).focus();
  await Promise.all([page.waitForEvent('download'), page.keyboard.press('Space')]);
  await expect(page.locator('.replay-ctl').getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await cardsLoaded(page);
  await page.goto(`/game/${id}`);
  await expect(page.getByText('This game has ended')).toBeVisible();
  await download(page);

  // the file opens for somebody else, who never saw the game and can no longer reach the server
  const ctx = await browser.newContext();
  const friend = await ctx.newPage();
  await mockArt(friend);
  const friendErrors = watchErrors(friend);
  await friend.goto('/replays');
  await friend.getByLabel('Replay file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(friend.getByText('That is not a Commandery replay file')).toBeVisible();
  await friend.getByLabel('Replay file').setInputFiles(saved.path);
  await friend.waitForURL(/\/replay\/file$/);
  await expect(friend.locator('.replay-ctl')).toBeVisible();
  expect(await count(friend)).toBe(frames);
  await friend.getByLabel('Replay position').press('End');
  await expect(friend.locator('.replay-ctl')).toContainText(`${frames}/${frames}`);
  await friend.getByLabel('Replay position').press('Home');
  await expect(friend.locator('.hand-card')).toHaveCount(7);
  await cardsLoaded(friend);
  await friend.reload();
  await expect(friend.getByRole('heading', { name: 'Open a replay file' })).toBeVisible();
  // the copy to share shows no hand at all
  expect(shared.name).toMatch(/-hands-hidden\.cmdreplay$/);
  await friend.getByLabel('Replay file').setInputFiles(shared.path);
  await expect(friend.locator('.replay-ctl')).toBeVisible();
  await expect(friend.locator('.hand-card')).toHaveCount(0);
  await cardsLoaded(friend);
  // someone who did not play gets no choice, and no hand
  await friend.goto(`/replay/${id}`);
  await expect(friend.locator('.replay-ctl')).toBeVisible();
  await expect(friend.locator('.hand-card')).toHaveCount(0);
  await Promise.all([friend.waitForEvent('download'), friend.getByRole('button', { name: 'Download replay' }).click()]);
  await cardsLoaded(friend);
  await ctx.close();
  expect(friendErrors).toEqual([]);
  expect(errors).toEqual([]);
});

test('phone: the same, without side scrolling', async ({ browser, browserName }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, ...(browserName === 'firefox' ? {} : { isMobile: true }) });
  const page = await ctx.newPage();
  await mockArt(page);
  const errors = watchErrors(page);
  await finishGame(page);
  await shot(page, 'phone-end-screen');
  await download(page, page.getByRole('dialog', { name: 'Game over' }));
  await page.getByRole('button', { name: 'Back to lobby' }).first().click();
  const last = page.getByRole('region', { name: 'Your last games' });
  await last.scrollIntoViewIfNeeded();
  await noSideScroll(page);
  await shot(page, 'phone-lobby');
  await last.getByRole('link', { name: 'All replays' }).click();
  await noSideScroll(page);
  await shot(page, 'phone-replays');
  const saved = await download(page, page.locator('.my-game'));
  await page.getByLabel('Replay file').setInputFiles(saved.path);
  await expect(page.locator('.replay-ctl')).toBeVisible();
  await shot(page, 'phone-viewer');
  expect(errors).toEqual([]);
  await ctx.close();
});
