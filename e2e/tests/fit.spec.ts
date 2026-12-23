// The table fits the window: a long pay panel keeps Auto pay on screen, and your own board keeps real height
// even while an opponent's board is enlarged for their turn. Uses the dev fixtures page (no game needed).
import { expect, test } from '@playwright/test';
import { mockArt } from './helpers';

const SIZES = [
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

for (const size of SIZES) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test('a long pay panel keeps Auto pay on screen and your board visible', async ({ page }) => {
      await mockArt(page);
      await page.goto('/dev/fixtures?f=payMana&sources=10&board=1');
      const auto = page.locator('.wt-dock').getByRole('button', { name: /^Auto pay/ });
      await expect(auto).toBeVisible();
      await expect(auto).toBeInViewport({ ratio: 1 });
      const mine = (await page.locator('.nx-seat-me').boundingBox())!;
      expect(Math.min(mine.y + mine.height, size.height) - Math.max(mine.y, 0)).toBeGreaterThanOrEqual(150);
      await page.screenshot({ path: `e2e/test-results/fit-pay-${size.width}.png` });
    });

    test("your board keeps its height on an opponent's turn", async ({ page }) => {
      await mockArt(page);
      await page.goto('/dev/fixtures?f=priority&board=1&active=1');
      await expect(page.locator('.nx-seat-me')).toBeVisible();
      const mine = (await page.locator('.nx-seat-me').boundingBox())!;
      const board = (await page.locator('.wt-board').boundingBox())!;
      expect(mine.y + mine.height).toBeLessThanOrEqual(board.y + board.height + 1);
      expect(mine.height).toBeGreaterThanOrEqual(Math.min(180, board.height * 0.3));
      await page.screenshot({ path: `e2e/test-results/fit-opp-${size.width}.png` });
    });
  });
}
