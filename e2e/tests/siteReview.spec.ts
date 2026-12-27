// Found by going through the site as a new player (Dec 27): small things that no other spec looks at.
import { expect, test, type Page } from './base';
import { cardsLoaded, decision, mockArt, startPracticeGame, watchErrors } from './helpers';

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true };

test('the browser tab names the page', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await page.goto('/');
  await expect(page).toHaveTitle('Commandery');
  await cardsLoaded(page);
  await page.getByRole('link', { name: 'Ladder', exact: true }).click();
  await expect(page).toHaveTitle('Ladder - Commandery');
  await page.goto('/player/Nobody');
  await expect(page).toHaveTitle('Nobody - Commandery');
  expect(errs).toEqual([]);
});

test('a card preview goes away with its card', async ({ page }) => {
  await mockArt(page);
  await page.goto('/dev/fixtures?f=priority&board=1');
  const card = page.locator('.hand-card').first();
  await card.hover();
  await expect(page.locator('.preview-host')).toBeVisible();
  await card.evaluate((e) => { (e as HTMLElement).style.pointerEvents = 'none'; });
  await expect(page.locator('.preview-host')).toHaveCount(0); // sanity: the usual way out
  await card.evaluate((e) => { (e as HTMLElement).style.pointerEvents = ''; });
  await page.mouse.move(5, 5);
  await card.hover();
  await expect(page.locator('.preview-host')).toBeVisible();
  await page.evaluate(() => document.querySelectorAll('.hand-card').forEach((e) => e.remove())); // as when it is played: no mouseleave
  await expect(page.locator('.preview-host')).toHaveCount(0);
});

test('jumping to a part of a page leaves its heading in sight', async ({ page }) => {
  await mockArt(page);
  await page.goto('/formats#words');
  const h = page.getByRole('heading', { name: 'Words you meet in a game' });
  await expect(h).toBeInViewport();
  const bar = await page.locator('.navbar').evaluate((e) => e.getBoundingClientRect().bottom);
  await expect.poll(() => h.evaluate((e) => e.getBoundingClientRect().top)).toBeGreaterThanOrEqual(bar);
});

test.describe('phone', () => {
  test.use(phone);

  const menu = async (page: Page) => {
    await page.getByRole('button', { name: 'Menu', exact: true }).tap();
    return page.locator('.table-menu-pop');
  };

  test('play options open in sight, the game menu can be read, and a finished game has room for its buttons', async ({ page }) => {
    const errs = watchErrors(page);
    await mockArt(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Practice options' }).tap();
    await expect(page.getByRole('group', { name: 'Practice options' })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Random battle' }).tap();
    await expect(page.getByRole('button', { name: /^Battle \d/ })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');

    await startPracticeGame(page);
    await expect(decision(page)).toBeVisible();
    const pop = await menu(page);
    const bg = await pop.evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(bg).toMatch(/^(rgb\(|color\()/); // rgba(...) would let the table shine through
    await pop.getByRole('button', { name: /^Concede/ }).tap();
    await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).tap();
    await expect(page.getByRole('dialog', { name: 'Game over' })).toBeVisible();

    await page.goto('/replays');
    const row = page.locator('.my-game').first();
    await expect(row).toBeVisible();
    const art = (await row.locator('.tr-seats').boundingBox())!;
    const buttons = (await row.locator('.tr-acts').boundingBox())!;
    expect(buttons.y).toBeGreaterThanOrEqual(art.y + art.height);
    expect(errs).toEqual([]);
  });
});
