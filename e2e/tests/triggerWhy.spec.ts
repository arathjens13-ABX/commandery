// "Why did this trigger more than once?": the stack and the log name the doubler and the cards that set it off.
// fixtures/doubledTriggers.json holds real engine views: Old Gnawbone and Grizzly Bears connect with Felix Five-Boots in play.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { mockArt, watchErrors } from './helpers';

const [onStack, after] = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/doubledTriggers.json', import.meta.url)), 'utf8')) as unknown[];
const WHY = '4 times: for Old Gnawbone and Grizzly Bears, and again because of Felix Five-Boots';

for (const size of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });
    for (const [where, view] of [['stack', onStack], ['log', after]] as const) {
      test(`the ${where} says why`, async ({ page }) => {
        const errs = watchErrors(page);
        await mockArt(page);
        await page.route((u) => u.pathname === '/views.json', (r) => r.fulfill({ json: [view] }));
        await page.goto('/dev/fixtures?f=priority&replay=/views.json');
        await expect(page.locator('.table-root')).toBeVisible();
        if (size.width < 600) await page.locator('.nx-bar').click();
        const line = where === 'stack' ? page.locator('.nx-times-why') : page.locator('.nx-feed .nx-ev', { hasText: 'triggers 4 times' }).last();
        await expect(line).toContainText(WHY);
        await line.scrollIntoViewIfNeeded();
        await expect(line).toBeInViewport();
        await expect(line.locator('.nx-ev-n')).toHaveCount(0);
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${where}-${size.width}.png` });
        expect(errs).toEqual([]);
      });
    }
  });
}
