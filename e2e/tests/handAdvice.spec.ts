// Keep or mulligan
import { expect, test, type Page } from './base';
import { cardsLoaded, decision, mockArt, watchErrors } from './helpers';

const SIZES = { computer: { width: 1440, height: 900 }, laptop: { width: 1280, height: 720 }, phone: { width: 390, height: 844 }, sideways: { width: 844, height: 390 } };
const advice = (page: Page) => page.getByRole('status', { name: 'Advice on this hand' });
const shots = process.env.SHOTS;

async function toOpeningHand(page: Page): Promise<void> {
  if (!shots) await mockArt(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Practice options' }).click();
  await page.getByRole('group', { name: 'Opponents' }).getByRole('button', { name: '1' }).click();
  await page.getByRole('button', { name: /^Play vs 1 (easy |hard )?bot/ }).click();
  await page.waitForURL(/\/game\//);
  await expect(decision(page)).toContainText(/Keep this hand/, { timeout: 30_000 });
}

const facts = async (page: Page) => Number(/(\d+) lands?/.exec(await advice(page).locator('.ha-facts').innerText())![1]);

for (const [size, viewport] of Object.entries(SIZES)) {
  test.describe(size, () => {
    test.use({ viewport, deviceScaleFactor: shots ? 2 : 1 });
    test('the opening hand gets a verdict, after each mulligan too', async ({ page }) => {
      const errs = watchErrors(page);
      await toOpeningHand(page);
      for (let taken = 0; taken < 3; taken++) {
        await expect(advice(page)).toHaveText(/^(Keep|Close call|Mulligan) \S/);
        await expect(advice(page)).toBeInViewport({ ratio: 0.99 });
        await expect(decision(page).getByRole('button', { name: 'Keep hand' })).toBeInViewport({ ratio: 0.99 });
        await expect(advice(page).locator('.ha-more')).toHaveCount(taken > 1 ? 1 : 0);
        const lands = await facts(page);
        expect(lands).toBeLessThanOrEqual(7 - Math.max(0, taken - 1));
        if (shots) {
          await page.waitForTimeout(1500);
          await page.screenshot({ path: `${shots}/${size}-${taken}.png` });
        }
        if (taken === 0) {
          await advice(page).getByRole('button', { name: 'Why?' }).click();
          await expect(advice(page).getByRole('listitem').last()).toHaveText('Your next mulligan is free: you would still keep seven cards.');
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
          if (shots) await page.screenshot({ path: `${shots}/${size}-why.png` });
          await advice(page).getByRole('button', { name: 'Less' }).click();
        }
        if (size === 'phone') await decision(page).getByRole('button', { name: 'Expand decision panel' }).click();
        await decision(page).getByRole('button', { name: /^Mulligan/ }).click();
        await expect(decision(page)).toContainText(`(${taken + 1} taken)`);
      }
      await decision(page).getByRole('button', { name: 'Keep hand' }).click();
      await expect(advice(page)).toHaveCount(0);
      expect(errs).toEqual([]);
    });
  });
}

test('it can be turned off in the table menu, and stays off', async ({ page }) => {
  await toOpeningHand(page);
  await expect(advice(page)).toBeVisible();
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Keep-or-mulligan advice' }).uncheck();
  await expect(advice(page)).toHaveCount(0);
  await page.reload();
  await expect(decision(page)).toContainText(/Keep this hand/, { timeout: 30_000 });
  await expect(advice(page)).toHaveCount(0);
  await page.goto('/settings');
  await expect(page.getByRole('checkbox', { name: /keep or mulligan my opening hand/ })).not.toBeChecked();
});

test('the guided game leaves it to the coach', async ({ page }) => {
  await mockArt(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Play a guided game' }).click();
  await expect(page.getByRole('region', { name: 'Coach' })).toContainText('Your opening hand', { timeout: 30_000 });
  await expect(advice(page)).toHaveCount(0);
});

test('Test hand on the deck page gives the same verdict', async ({ page }) => {
  const errs = watchErrors(page);
  if (!shots) await mockArt(page);
  await page.goto('/decks');
  await page.locator('.decks-page').waitFor();
  if (!(await page.locator('.deck-list').isVisible())) await page.getByRole('button', { name: 'Decks', exact: true }).click();
  await page.locator('.deck-list').getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByRole('dialog').locator('textarea').fill('Commander\n1 Ezuri, Renegade Leader\n\nDeck\n1 Sol Ring\n1 Llanowar Elves\n30 Grizzly Bears\n67 Forest');
  await page.getByRole('dialog').getByRole('button', { name: 'Review import' }).click();
  await page.locator('.imp-actions').getByRole('button', { name: /^(Import|Replace deck)/ }).click();
  await cardsLoaded(page);
  await page.getByRole('button', { name: /test hand/i }).first().click();
  const box = page.getByRole('dialog');
  await expect(advice(page)).toHaveText(/^(Keep|Close call|Mulligan) \S/);
  if (shots) await page.screenshot({ path: `${shots}/test-hand.png` });
  await box.getByRole('button', { name: /^Mulligan/ }).click();
  await box.getByRole('button', { name: /^Mulligan/ }).click();
  await expect(advice(page).locator('.ha-more')).toContainText('put on the bottom');
  await box.getByRole('button', { name: 'Keep', exact: true }).click();
  await expect(advice(page)).toHaveCount(0);
  expect(errs).toEqual([]);
});
