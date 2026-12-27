// Passing priority while you can still play a card asks once more: by click, by key and on a phone.
import { expect, test, type Page } from './base';
import { decision, mockArt, startPracticeGame, untilMyMain, watchErrors } from './helpers';

const PASSED = /"kind":"action"/;
const check = (page: Page) => decision(page).getByText('Pass without playing a card?');
/** Longer than the time in which a second press counts as a double click. */
const settle = (page: Page) => page.waitForTimeout(450);

async function open(page: Page, query = 'f=priority&board=1'): Promise<void> {
  await mockArt(page);
  await page.goto(`/dev/fixtures?${query}`);
  await expect(decision(page)).toContainText('You have priority');
}

for (const size of [{ width: 1366, height: 768 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test('a click on Pass asks first, names the cards, and Yes passes', async ({ page }) => {
      const errs = watchErrors(page);
      await open(page);
      await decision(page).locator('.btn-hero').click();
      await expect(check(page)).toBeVisible();
      await expect(decision(page).getByText(/^You can still play .*Lightning Bolt/)).toBeVisible();
      await expect(page.getByText(PASSED)).toHaveCount(0);
      await settle(page);
      await decision(page).getByRole('button', { name: /^Yes, pass/ }).click();
      await expect(page.getByText(PASSED)).toBeVisible();
      expect(errs).toEqual([]);
    });

    test('Go back keeps priority', async ({ page }) => {
      await open(page);
      await decision(page).locator('.btn-hero').click();
      await decision(page).getByRole('button', { name: /^Go back/ }).click();
      await expect(decision(page)).toContainText('You have priority');
      await expect(page.getByText(PASSED)).toHaveCount(0);
    });
  });
}

for (const size of [{ width: 1366, height: 768 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
  test(`a notice never covers the choices at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.route(/scryfall\.(com|io)/, (r) => r.abort()); // brings up the "card art could not be loaded" notice
    await page.goto('/dev/fixtures?f=priority&board=1');
    await expect(page.locator('.toast').first()).toBeVisible({ timeout: 30_000 });
    const toast = (await page.locator('.toasts').boundingBox())!;
    const dock = (await decision(page).boundingBox())!;
    expect(toast.x).toBeGreaterThanOrEqual(0);
    expect(toast.x + toast.width).toBeLessThanOrEqual(size.width);
    expect(toast.y + toast.height <= dock.y || toast.x + toast.width <= dock.x, 'notice and choices do not overlap').toBe(true);
  });
}

test('Space asks, Escape goes back, Space twice passes', async ({ page }) => {
  await open(page);
  await page.keyboard.press('Space');
  await expect(check(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(check(page)).toHaveCount(0);
  await page.keyboard.press('Space');
  await settle(page);
  await page.keyboard.press('Space');
  await expect(page.getByText(PASSED)).toBeVisible();
});

test('a double click does not get past the check', async ({ page }) => {
  await open(page);
  await decision(page).locator('.btn-hero').dblclick();
  await expect(check(page)).toBeVisible();
  await settle(page);
  await expect(page.getByText(PASSED)).toHaveCount(0);
});

test('Stop asking turns it off for good', async ({ page }) => {
  await open(page);
  await decision(page).locator('.btn-hero').click();
  await decision(page).getByRole('button', { name: 'Stop asking' }).click();
  await expect(page.getByText(PASSED)).toHaveCount(0);
  await page.reload();
  await decision(page).locator('.btn-hero').click();
  await expect(page.getByText(PASSED)).toBeVisible();
  await page.goto('/settings');
  const box = page.getByLabel(/Check with me before I pass/);
  await expect(box).not.toBeChecked();
  await box.check();
  await open(page);
  await decision(page).locator('.btn-hero').click();
  await expect(check(page)).toBeVisible();
});

test('in a real game: the pass waits for the answer, and playing a card takes the question back', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await startPracticeGame(page);
  await untilMyMain(page);
  const land = page.locator('.hand-card.hl-playable[data-land]').first();
  test.skip((await land.count()) === 0, 'no land in the opening hand');
  const step = () => page.locator('[aria-current=step]').first().innerText();
  await page.keyboard.press('Space');
  await expect(check(page)).toBeVisible();
  expect(await step()).toBe('Main 1');
  const name = (await land.getAttribute('aria-label'))!;
  await land.click();
  await expect(check(page)).toHaveCount(0);
  // on my board, or asking for a choice first (a creature type, pay life...)
  await expect(page.locator('.nx-seat-me .bzones').getByLabel(name).or(page.locator('.decision-title').filter({ hasText: name })).first()).toBeVisible();
  expect(errs).toEqual([]);
});
