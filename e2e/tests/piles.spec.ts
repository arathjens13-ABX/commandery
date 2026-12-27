// Anyone's graveyard, exile and command zone can be looked through at any time, also while the game waits for your answer.
import { expect, test, type Locator, type Page } from './base';
import { mockArt, startPracticeGame, untilMyMain, watchErrors } from './helpers';

const SIZES = [['computer', { width: 1440, height: 900 }], ['tablet', { width: 820, height: 1180 }], ['phone', { width: 390, height: 844 }]] as const;
const open = async (page: Page, query: string) => {
  await page.goto(`/dev/fixtures?f=${query}`);
  await expect(page.locator('.decision, .nx-now').first()).toBeVisible();
};
const viewer = (page: Page, title: RegExp) => page.locator('.modal').filter({ has: page.getByRole('heading', { name: title }) });
const pile = (page: Page, seat: number, name: 'Graveyard' | 'Exile') => page.locator('.pos-opp').nth(seat).getByRole('button', { name: new RegExp(`^${name}`) });

for (const [name, size] of SIZES) {
  test(`every opponent's piles open, whatever is being asked (${name})`, async ({ page }) => {
    const errs = watchErrors(page);
    await mockArt(page);
    await page.setViewportSize(size);
    for (const f of ['priority&board=1', 'chooseTargets&board=1', 'payMana', 'declareBlockers', 'mulligan', 'spectator&board=1', 'chooseCards&search=2', 'arrange']) {
      await open(page, f);
      const aside = page.locator('.modal').getByRole('button', { name: 'Look at the table' });
      if (/search|arrange/.test(f)) await aside.click();
      if (name === 'phone') await page.getByRole('tab', { name: /^Opps/ }).click();
      for (const seat of f.startsWith('priority') ? [0, 1, 2] : [0])
        for (const z of ['Graveyard', 'Exile'] as const) {
          await pile(page, seat, z).click();
          const box = viewer(page, new RegExp(`${z.toLowerCase()} \\(\\d+\\)`));
          await expect(box, `${f} ${z}`).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(box).toHaveCount(0);
        }
    }
    expect(errs).toEqual([]);
  });

  test(`putting a search window aside keeps the picks (${name})`, async ({ page }) => {
    await mockArt(page);
    await page.setViewportSize(size);
    await open(page, 'chooseCards&search=2');
    await page.locator('.modal .tile').nth(1).click();
    await page.locator('.modal').getByRole('button', { name: 'Look at the table' }).click();
    await expect(page.locator('.modal')).toHaveCount(0);
    if (name === 'phone') await page.getByRole('tab', { name: /^Opps/ }).click();
    // Space while reading a pile must not answer the search behind it
    await pile(page, 0, 'Graveyard').click();
    await expect(page.locator('.modal')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.locator('.dev-out')).toContainText('no input yet');
    await page.keyboard.press('Escape');
    if (await page.locator('.modal').count()) await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Back to the cards' }).click();
    await expect(page.locator('.modal .tile').nth(1)).toHaveAttribute('aria-pressed', 'true');
  });
}

test('the piles look like buttons and the opponent header stays on one line of numbers', async ({ page }) => {
  await mockArt(page);
  await open(page, 'priority&board=1');
  const gy = pile(page, 0, 'Graveyard');
  await expect(gy).toContainText('Graveyard 2');
  expect(await gy.evaluate((e) => getComputedStyle(e).borderTopWidth)).toBe('1px');
  const top = async (l: Locator) => l.evaluate((e) => { const r = e.getBoundingClientRect(); return (r.top + r.bottom) / 2; });
  expect(Math.abs((await top(gy)) - (await top(page.locator('.pos-opp').first().getByRole('button', { name: /^Commander damage/ }))))).toBeLessThan(6);
});

test('clicking a card in a pile opens it large; the command zone opens too', async ({ page }) => {
  await mockArt(page);
  await open(page, 'priority&board=1');
  await pile(page, 0, 'Graveyard').click();
  const tile = page.locator('.modal .tile').first();
  const name = (await tile.getAttribute('aria-label'))!;
  await tile.click();
  await expect(page.getByRole('dialog', { name: `Card: ${name}` })).toBeVisible();
  await page.goto('/dev/fixtures?f=priority&board=1');
  await page.locator('.pos-opp').first().getByRole('button', { name: /is in the command zone/ }).click();
  await expect(viewer(page, /command zone \(1\)/)).toBeVisible();
});

test('my own piles go by their name, not by the card on top', async ({ page }) => {
  await mockArt(page);
  await open(page, 'priority&board=1');
  const mine = page.locator('.nx-seat-me');
  await expect(mine.locator('.zpile-gy .zpile-face .card')).toBeVisible();
  await mine.getByRole('button', { name: /^Graveyard, \d+ cards/ }).click();
  await expect(viewer(page, /graveyard \([1-9]\d*\)/)).toBeVisible();
});

test('real game: my own and the bot\'s piles open on my turn', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await startPracticeGame(page);
  await untilMyMain(page);
  for (const z of ['Graveyard', 'Exile'] as const) {
    for (const seat of [page.locator('.pos-opp').first(), page.locator('.nx-seat-me')]) {
      await seat.getByRole('button', { name: new RegExp(`^${z}`) }).click();
      await expect(viewer(page, new RegExp(`${z.toLowerCase()} \\(\\d+\\)`))).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('.modal')).toHaveCount(0);
    }
  }
  expect(errs).toEqual([]);
});

test('a card exiled face down shows only its back', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await open(page, 'priority&board=1');
  await pile(page, 1, 'Exile').click();
  const tile = page.locator('.modal .tile');
  await expect(tile).toHaveCount(1);
  await expect(tile).toHaveAttribute('aria-label', /face.?down|unknown|hidden/i);
  await tile.click();
  await expect(page.locator('.preview-pinned')).toBeVisible();
  await page.screenshot({ path: 'test-results/facedown.png' });
  expect(errs).toEqual([]);
});
