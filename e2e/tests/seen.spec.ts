// "Seen this game": hovering a card name shows the full card, clicking pins it. Uses the dev fixtures page.
import { expect, test } from '@playwright/test';
import { mockArt, watchErrors } from './helpers';

test('hovering a seen card shows its preview', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await page.goto('/dev/fixtures?f=priority&reveal=1');
  await page.locator('.wt-rail').getByRole('button', { name: /seen/i }).click();
  const name = page.locator('.seen-name-btn').first();
  await expect(name).toBeVisible();
  await name.hover();
  await expect(page.locator('.preview-host')).toBeVisible();
  await page.screenshot({ path: 'e2e/test-results/seen-hover.png' });
  await name.click();
  await expect(page.getByRole('dialog', { name: /^Card:/ })).toBeVisible();
  expect(errs.filter((e) => !/WebSocket|ERR_/.test(e))).toEqual([]);
});
