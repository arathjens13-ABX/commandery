// What somebody new meets: a deck builder with nothing in it, a sign-in window, the rules page, and the top of the game on a phone.
import { expect, test, type Page } from './base';
import { cardsLoaded, mockArt, startPracticeGame, watchErrors } from './helpers';

const SIZES = { computer: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

for (const [size, viewport] of Object.entries(SIZES)) {
  test.describe(size, () => {
    test.use({ viewport });

    test('three ways to a first deck', async ({ page }) => {
      const errs = watchErrors(page);
      await mockArt(page);
      await page.goto('/decks');
      const start = page.getByRole('region', { name: 'Start your first deck' });
      await expect(start.locator('.pick')).toHaveCount(3);
      await noSideScroll(page);

      // a ready-made deck, in another format
      await start.getByRole('button', { name: 'Oathbreaker' }).click();
      await start.locator('.pick').first().click();
      await expect(start).toHaveCount(0);
      const row = page.locator('.deck-item.on');
      await expect(row).toContainText('60/60');
      await expect(page.locator('.deck-cards')).toBeVisible();
      await cardsLoaded(page);

      // back to nothing, then the list of ready-made decks and an empty one
      if (size === 'phone') await page.getByRole('button', { name: 'Decks', exact: true }).click();
      await page.getByRole('button', { name: 'Delete' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click();
      await start.getByRole('button', { name: 'Brawl' }).click();
      await start.getByRole('button', { name: /^See all \d+/ }).click();
      const imp = page.getByRole('dialog');
      await expect(imp.locator('.precon-row').first()).toBeVisible();
      await expect(imp.getByLabel('Format', { exact: true })).toHaveValue('brawl');
      await page.keyboard.press('Escape');
      await start.getByRole('button', { name: 'Start an empty deck' }).click();
      await expect(page.locator('.deck-search')).toBeVisible();
      await expect(page.locator('.deck-search')).toContainText('Step 1');
      await expect(row).toContainText('0/100');
      await expect(row).toContainText('Brawl');
      expect(errs).toEqual([]);
    });

    test('the rules page: one format at a time, long lists folded', async ({ page }) => {
      const errs = watchErrors(page);
      await page.goto('/formats');
      const list = page.locator('#commander .name-cloud');
      await expect(list.locator('.chip')).toHaveCount(18);
      await list.getByRole('button', { name: /^Show all/ }).click();
      expect(await list.locator('.chip').count()).toBeGreaterThan(40);
      await page.getByRole('group', { name: 'Format' }).getByRole('button', { name: 'Brawl' }).click();
      await expect(page.locator('#commander')).toHaveCount(0);
      await expect(page.locator('#brawl')).toContainText('25 life');
      await expect(page.locator('.glance td.on').nth(1)).toHaveText('25');
      await expect(page.locator('.glance td:visible')).toHaveCount(size === 'phone' ? 7 : 29);
      await page.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Words in a game' }).click();
      await expect(page.getByRole('heading', { name: 'Words you meet in a game' })).toBeInViewport();
      await page.getByText('The steps of a turn').click();
      await expect(page.getByText('Declare blockers', { exact: true })).toBeVisible();
      await noSideScroll(page);
      expect(errs).toEqual([]);
    });
  });
}

test('signing in: one button for each way, and an error goes when you switch', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in' }).first().click();
  const login = page.getByRole('dialog', { name: 'Sign in' });
  await login.getByLabel('Username').fill('nobody here');
  await login.getByLabel('Password').fill('not a password');
  await login.getByLabel('Password').press('Enter');
  await expect(login.getByRole('alert')).toBeVisible();
  await login.getByRole('button', { name: "I'm new" }).click();
  const fresh = page.getByRole('dialog', { name: 'Create an account' });
  await expect(fresh.getByRole('alert')).toHaveCount(0);
  await expect(fresh.getByLabel('Username')).toHaveValue('nobody here');
  await expect(fresh.getByRole('button', { name: 'Forgot your password?' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Sign in' }).first().click();
  await expect(login).toBeVisible();
});

test('the top of the game on a phone is one short bar', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: SIZES.phone, hasTouch: true });
  try {
    const page = await ctx.newPage();
    const errs = watchErrors(page);
    await mockArt(page);
    await page.goto('/');
    await cardsLoaded(page);
    await startPracticeGame(page);
    await expect(page.locator('.steps-who')).toHaveText(/turn$/);
    await expect(page.locator('.steps-line')).toContainText(/Turn \d+/);
    expect((await page.locator('.ph-bar').boundingBox())!.height).toBeLessThanOrEqual(50);
    await expect(page.locator('.opp-meta').first()).toHaveText(/Hand \d+\s*Creatures \d+/);
    expect(errs).toEqual([]);
  } finally {
    await ctx.close();
  }
});
