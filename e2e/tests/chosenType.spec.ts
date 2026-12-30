import { expect, test, type Page } from './base';
import { mockArt, watchErrors } from './helpers';

async function open(page: Page, query: string): Promise<void> {
  await mockArt(page);
  await page.goto(`/dev/fixtures?${query}`);
  await expect(page.locator('.table-root')).toBeVisible();
}

const badLabels = (page: Page) => page.locator('.chosen-type').evaluateAll((els) => els.flatMap((e) => {
  const b = e.querySelector('b')!, r = e.getBoundingClientRect(), t = e.closest('.tile')!;
  const cut = b.scrollWidth > b.clientWidth + 1, upright = r.width > r.height;
  const over = [...t.querySelectorAll('.pt-badge, .ctr, .ctr-shield, .atk-traits-tile')].some((o) => { const q = o.getBoundingClientRect(); return q.left < r.right - 1 && q.right > r.left + 1 && q.top < r.bottom - 1 && q.bottom > r.top + 1; });
  const clash = els.some((x) => { const q = x.getBoundingClientRect(); return x !== e && q.left < r.right - 1 && q.right > r.left + 1 && q.top < r.bottom - 1 && q.bottom > r.top + 1; });
  return cut || !upright || over || clash ? [`${t.getAttribute('aria-label')}: ${[cut && 'cut', !upright && 'sideways', over && 'covered', clash && 'clash'].filter(Boolean).join(' ')}`] : [];
}));

for (const size of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }, { width: 820, height: 1180 }]) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });
    test('every board shows the picked types in full, tapped cards too', async ({ page }) => {
      const errs = watchErrors(page);
      await open(page, 'f=priority&board=1&chosen=1');
      await expect(page.getByRole('button', { name: /, chosen type Goblin$/ }).first()).toBeVisible();
      expect(await page.locator('.chosen-type').count()).toBeGreaterThan(8);
      expect(await page.locator('.tile.tapped > .chosen-type').count()).toBeGreaterThan(0);
      expect(await badLabels(page)).toEqual([]);
      expect(errs).toEqual([]);
    });
  });
}

test('Space Beleren sectors show in full on creatures', async ({ page }) => {
  const errs = watchErrors(page);
  await open(page, 'f=priority&board=1&sector=1');
  await expect(page.getByRole('button', { name: /, sector Gamma$/ }).first()).toBeVisible();
  expect(await badLabels(page)).toEqual([]);
  expect(errs).toEqual([]);
});

test('a pick for a spell is said to the table for a few seconds, for every player who picked', async ({ page }) => {
  await open(page, 'f=priority&board=1&chosen=2');
  const now = page.locator('.nx-now');
  await expect(now).toHaveText(/You chose Elf and .+ chose Goblin for Patriarch's Bidding/);
  await expect(now).not.toContainText('chose', { timeout: 9000 });
});

test('text-only cards and the card preview say it too', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('commandery.settings.v1', JSON.stringify({ textOnly: true })));
  await open(page, 'f=priority&board=1&chosen=1');
  const label = page.locator('.chip-chosen').first();
  await expect(label).toBeVisible();
  await page.locator('.tile', { has: label }).first().hover();
  await expect(page.locator('.preview-notes')).toContainText('Chosen type: ');
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('labels on the board and the pick in the bar', async ({ page }) => {
    await open(page, 'f=priority&board=1&chosen=2');
    await expect(page.locator('.nx-bar')).toContainText("chose Goblin for Patriarch's Bidding");
    await expect(page.locator('.chosen-type').first()).toBeVisible();
    expect(await badLabels(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});
