// The "In effect" strip and list: what lasts, what is about to happen, and what the cards in play do to the table.
import { expect, test, type Page } from '@playwright/test';
import { mockArt, watchErrors } from './helpers';

async function open(page: Page, query: string): Promise<void> {
  await mockArt(page);
  await page.goto(`/dev/fixtures?${query}`);
  await expect(page.locator('.table-root')).toBeVisible();
}

for (const size of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }, { width: 820, height: 1180 }]) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });
    test('the strip names what is going on and opens the whole list, with the choices still on screen', async ({ page }) => {
      const errs = watchErrors(page);
      await open(page, 'f=priority&board=1&bigstack=1&going=1');
      const strip = page.locator('.nx-going');
      await expect(strip).toContainText('4 now, 2 cards always on');
      await expect(strip.locator('.nx-fx').first()).toContainText('sacrifice it at the beginning of the next end step');
      for (const sel of ['.nx-going', '.nx-feed', '.wt-dock .btn-hero']) await expect(page.locator(sel)).toBeInViewport({ ratio: 0.96 });
      const [a, b] = [await strip.boundingBox(), await page.locator('.nx-feed').boundingBox()];
      expect(a!.y + a!.height <= b!.y + 1 || a!.x + a!.width <= b!.x + 1).toBe(true);
      await strip.getByRole('button', { name: /In effect/ }).click();
      const list = page.locator('.nx-fx-all');
      await expect(list.locator('.nx-fx')).toHaveCount(6);
      await expect(list).toContainText('Creatures you control get +1/+1.');
      await list.locator('.nx-fx', { hasText: 'Overrun' }).hover();
      expect(await page.locator('.tile').evaluateAll((els) => els.filter((e) => getComputedStyle(e).outlineColor === 'rgb(255, 212, 121)').length)).toBeGreaterThan(0);
      await strip.getByRole('button', { name: /In effect/ }).click();
      await expect(page.locator('.nx-feed-box')).toBeVisible();
      expect(errs).toEqual([]);
    });
  });
}

test('nothing in effect takes no room', async ({ page }) => {
  await open(page, 'f=priority&board=1');
  await expect(page.locator('.nx-stack')).toBeVisible();
  await expect(page.locator('.nx-going')).toHaveCount(0);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('the bar counts them and the stack tab lists them', async ({ page }) => {
    await open(page, 'f=priority&board=1&going=1');
    await expect(page.locator('.nx-bar')).toContainText('4 in effect');
    await page.locator('.nx-bar').click();
    await page.locator('.nx-going').getByRole('button', { name: /In effect/ }).click();
    await expect(page.locator('.nx-fx-all .nx-fx')).toHaveCount(6);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});
