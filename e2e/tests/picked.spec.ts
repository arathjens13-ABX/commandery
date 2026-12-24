// The card you picked must stand out from the ones you could pick: in windows, in your hand and on the table, in every look.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { decision, handNames, mockArt, startPracticeGame, untilMyMain, watchErrors } from './helpers';

const PICK = 'rgb(63, 220, 255)';
const shadow = (l: Locator) => l.evaluate((e) => getComputedStyle(e).boxShadow);
const open = async (page: Page, query: string) => {
  await page.goto(`/dev/fixtures?f=${query}`);
  await expect(page.locator('.decision').first()).toBeVisible();
};
/** The ring, the check and the screen-reader state all say the same thing. */
async function expectPicked(tile: Locator, on: boolean): Promise<void> {
  await expect(tile).toHaveAttribute('aria-pressed', String(on));
  await expect(tile.locator('.pick-mark')).toHaveCount(on ? 1 : 0);
  if (on) await expect.poll(() => shadow(tile)).toContain(PICK);
  else await expect.poll(() => shadow(tile)).not.toContain(PICK);
}

for (const [name, size] of [['computer', { width: 1440, height: 900 }], ['tablet', { width: 820, height: 1180 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`a card picked in a search window stands out (${name})`, async ({ page }) => {
    const errs = watchErrors(page);
    await mockArt(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize(size);
    await open(page, 'chooseCards&search=2');
    const tiles = page.locator('.modal .tile');
    await expectPicked(tiles.nth(1), false);
    await tiles.nth(1).click();
    await tiles.nth(2).click();
    await expectPicked(tiles.nth(1), true);
    await expectPicked(tiles.nth(2), true);
    await expectPicked(tiles.nth(0), false);
    // the footer names the picks, so they are readable after scrolling away
    await expect(page.locator('.modal-foot .picked-names')).toContainText((await tiles.nth(1).getAttribute('aria-label'))!);
    await tiles.nth(1).click();
    await expectPicked(tiles.nth(1), false);
    expect(errs).toEqual([]);
  });
}

test('a one-card search moves the mark to the newest pick', async ({ page }) => {
  await mockArt(page);
  await open(page, 'chooseCards&search=1');
  const tiles = page.locator('.modal .tile');
  await tiles.nth(0).click();
  await tiles.nth(3).click();
  await expectPicked(tiles.nth(0), false);
  await expectPicked(tiles.nth(3), true);
});

test('picking from the hand and picking a target use the same mark', async ({ page }) => {
  await mockArt(page);
  await open(page, 'chooseCards&board=1');
  const card = page.locator('.wt-hand .tile').first();
  await card.click();
  await expectPicked(card, true);
  await open(page, 'chooseTargets&board=1');
  const id = await page.locator('.nx .tile.hl-target').first().getAttribute('data-id');
  const target = page.locator(`.nx .tile[data-id="${id}"]`).first();
  await target.click();
  await expectPicked(target, true);
});

test('the mark never looks like "playable", whatever the look', async ({ page }) => {
  await mockArt(page);
  await open(page, 'chooseCards&board=1');
  const card = page.locator('.wt-hand .tile').first();
  await card.click();
  for (const look of [{ appTheme: 'clean', lightMode: 'dark' }, { appTheme: 'clean', lightMode: 'light', colorLevel: 'full' }, ...['starfall', 'codex', 'forge', 'atlas'].map((appTheme) => ({ appTheme }))]) {
    for (const tableTheme of ['clean', 'starfall', 'stone', 'ember', 'contrast', 'commander']) {
      await page.evaluate((s) => {
        const { appTheme, lightMode, colorLevel, tableTheme } = s as Record<string, string>;
        const d = document.documentElement.dataset;
        d.appTheme = appTheme;
        if (lightMode) d.mode = lightMode;
        if (colorLevel) d.color = colorLevel;
        document.querySelectorAll<HTMLElement>('.wt').forEach((e) => (e.dataset.wtTheme = tableTheme));
      }, { ...look, tableTheme });
      await expectPicked(card, true);
    }
  }
});

test('keyboard: Enter picks the card you tabbed to, and confirms after a mouse pick', async ({ page }) => {
  await mockArt(page);
  await open(page, 'chooseCards&search=1');
  const tiles = page.locator('.modal .tile');
  await page.locator('.picker-types .chip').last().focus();
  await page.keyboard.press('Tab');
  await expect(tiles.nth(0)).toBeFocused();
  await page.keyboard.press('Enter');
  await expectPicked(tiles.nth(0), true);
  await expect(page.locator('.dev-out')).not.toContainText('lib0');
  await tiles.nth(1).click();
  await page.keyboard.press('Enter');
  await expect(page.locator('.dev-out')).toContainText('"cards"');
});

test('real game: the card marked in a library search is the one that reaches the hand', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await startPracticeGame(page);
  await untilMyMain(page);
  const before = await handNames(page);
  await page.locator('.nx-seat-me').getByText('Library', { exact: false }).first().click({ button: 'right' });
  await page.getByText('Search your library', { exact: true }).click();
  const tiles = page.locator('.modal .tile');
  await expect(tiles.first()).toBeVisible();
  await tiles.nth(5).click();
  await expectPicked(tiles.nth(5), true);
  await expect(page.locator('.modal .pick-mark')).toHaveCount(1);
  const name = (await tiles.nth(5).getAttribute('aria-label'))!;
  await page.locator('.modal-foot').getByRole('button', { name: /^Confirm/ }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect.poll(async () => (await handNames(page)).filter((n) => n === name).length).toBe(before.filter((n) => n === name).length + 1);
  // back to choosing what to play: nothing is left marked
  await expect(decision(page)).toContainText('You have priority');
  await expect(page.locator('.pick-mark')).toHaveCount(0);
  expect(errs).toEqual([]);
});
