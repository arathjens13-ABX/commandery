// The lobby on small screens and the online list, in a real browser.
import { expect, test, type Page } from '@playwright/test';
import { mockArt } from './helpers';

async function noSideScroll(page: Page) {
  const [sw, w] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(sw, 'page does not scroll sideways').toBeLessThanOrEqual(w);
}

/** The element at the button's center is the button itself (nothing is drawn on top of it). */
async function reachable(page: Page, name: RegExp) {
  const b = page.getByRole('button', { name }).first();
  await b.scrollIntoViewIfNeeded();
  await expect(b).toBeVisible();
  const hit = await b.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top && (top === el || el.contains(top));
  });
  expect(hit, `${name} is not covered`).toBe(true);
}

for (const size of [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
]) {
  test(`lobby works at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    await mockArt(page);
    await page.goto('/');
    await expect(page.getByRole('button', { name: /^Play vs \d bots?/ })).toBeVisible();
    await noSideScroll(page);
    for (const name of [/^Play vs \d bots?/, /^Practice options/, /^Find a pod/, /^Host a table/, /^All decks/]) await reachable(page, name);
    await page.getByRole('button', { name: /^Find a pod/ }).click();
    await reachable(page, /^Join the queue/);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /^Join the queue/ })).toHaveCount(0);
    // the deck block is as wide as the page, not squeezed by the side rail
    const bar = (await page.locator('.deck-hero').first().boundingBox())!;
    expect(bar.width).toBeGreaterThan(size.width * 0.8);
    await expect(page.getByRole('button', { name: /^Pages/ })).toBeVisible();
    await page.screenshot({ path: `e2e/test-results/lobby-${size.width}.png` });
    // hosting: the setup dialog and the table room fit too
    await page.getByRole('button', { name: /^Host a table/ }).first().click();
    await reachable(page, /^Open the table/);
    await page.getByRole('button', { name: /^Open the table/ }).click();
    await reachable(page, /^I am ready/);
    await noSideScroll(page);
    await page.screenshot({ path: `e2e/test-results/room-${size.width}.png` });
  });
}

test('a player seated at a table shows as "At a table"', async ({ browser }) => {
  const a = await browser.newPage();
  const b = await browser.newPage();
  await mockArt(a);
  await mockArt(b);
  await a.goto('/');
  await b.goto('/');
  await a.getByRole('button', { name: /^Host a table/ }).first().click();
  await a.getByRole('button', { name: /^Open the table/ }).click();
  await expect(a.getByRole('button', { name: /^I am ready/ })).toBeVisible();
  const host = (await a.locator('.plate-me .plate-name').first().innerText()).replace(/\s*(HOST|YOU).*$/s, '').trim();
  await expect(b.locator('.player', { hasText: host })).toContainText('At a table');
  await a.close();
  await b.close();
});
