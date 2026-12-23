// Mana and tap symbols in game text are drawn, never shown as {G}{G}. They are part of the page, so nothing outside can block them.
import { expect, test, type Page } from '@playwright/test';
import { mockArt, startPracticeGame, untilMyMain, watchErrors } from './helpers';

const CODES = /\{(?:\d+|[WUBRGCSXTQEP]|[WUBRG\d]+\/[WUBRGP])\}/;
/** Everything a player can read or hover: text plus tooltips and screen-reader names. */
const readable = (page: Page) =>
  page.locator('body').evaluate((b) => [(b as HTMLElement).innerText, ...[...b.querySelectorAll('[title],[aria-label]')].flatMap((e) => [e.getAttribute('title') ?? '', e.getAttribute('aria-label') ?? ''])].join('\n'));

for (const [name, size] of [['computer', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`prompts, stack and log draw their symbols (${name})`, async ({ page }) => {
    await page.route(/scryfall\.(com|io)/, (r) => r.abort());
    await page.setViewportSize(size);
    for (const f of ['priority&symbols=1', 'payMana&symbols=1', 'chooseOption&symbols=1', 'manualResolve&symbols=1', 'declareBlockers&symbols=1', 'priority&variant=planechase']) {
      await page.goto(`/dev/fixtures?f=${f}`);
      await expect(page.locator('.decision').first()).toBeVisible();
      expect(await readable(page), f).not.toMatch(CODES);
    }
    await page.goto('/dev/fixtures?f=priority&symbols=1');
    if (name === 'phone') await page.getByRole('tab', { name: /^Stack/ }).click();
    const line = page.locator('.nx-ev', { hasText: 'each of your main phases' }).first();
    await expect(line.getByRole('img', { name: 'green mana' })).toHaveCount(2);
    await expect(page.locator('.nx-top-rules').getByRole('img', { name: 'tap', exact: true })).toHaveCount(1);
    expect(await readable(page)).not.toMatch(CODES);
  });
}

test('a real game never shows a symbol as a code', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await startPracticeGame(page);
  await untilMyMain(page);
  expect(await readable(page)).not.toMatch(CODES);
  expect(errs).toEqual([]);
});
