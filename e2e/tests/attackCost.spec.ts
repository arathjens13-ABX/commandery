// Ghostly Prison and the like: with several attackers, each ask shows which one it is for, on the table and in the prompt.
import { expect, test, type Page } from './base';
import { mockArt, watchErrors } from './helpers';

async function open(page: Page, query: string): Promise<void> {
  await mockArt(page);
  await page.goto(`/dev/fixtures?${query}`);
  await expect(page.locator('.table-root')).toBeVisible();
}
const mine = (page: Page) => page.locator('.tile.pay-now');

for (const kind of ['chooseOption', 'payMana']) {
  test(`${kind}: only the creature being paid for is marked, and the others say where they are`, async ({ page }) => {
    const errors = watchErrors(page);
    await open(page, `f=${kind}&prison=4`);
    await expect(page.locator('.decision-title')).toContainText('for Goblin to attack');
    const row = page.getByTestId('combat-cost');
    await expect(row).toContainText('Attacker 4 of 5 for Ghostly Prison');
    await expect(row.locator('.cc-word')).toHaveText(['Paid', 'Not paid', 'Paid', 'Paying now', 'Next']);
    // two Goblins: the one being paid for is taken out of the pile
    await expect(mine(page)).toHaveCount(1);
    await expect(mine(page)).toHaveAttribute('data-id', 'pr3');
    await expect(mine(page).locator('.tag-badge')).toHaveText('Paying');
    expect(await mine(page).evaluate((e) => getComputedStyle(e).boxShadow)).toContain('rgb(255, 154, 60)');
    await expect(page.locator('.tile[data-id=pr4] .tag-badge')).toHaveText('Next');
    await expect(page.locator('.tile[data-id=pr1] .tag-badge')).toHaveText('Not paid');
    await expect(mine(page)).toBeInViewport({ ratio: 0.9 });
    await expect(page.locator('.decision').getByRole('button', { name: kind === 'payMana' ? /^Auto pay/ : /^Don't pay/ })).toBeInViewport({ ratio: 0.9 });
    expect(errors).toEqual([]);
  });
}

test('the attacker that makes the mana for itself keeps both labels', async ({ page }) => {
  await open(page, 'f=payMana&prison=3');
  await expect(mine(page).locator('.tag-badge')).toHaveText('Paying · auto G');
});

test('all of them together', async ({ page }) => {
  await open(page, 'f=chooseOption&prison=all');
  await expect(page.getByTestId('combat-cost')).toContainText('All 5 attackers for Ghostly Prison');
  expect(await page.locator('.tile.pay-now').evaluateAll((els) => els.reduce((n, e) => n + Number(e.getAttribute('data-count') ?? 1), 0))).toBe(5);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const kind of ['chooseOption', 'payMana']) {
    test(`${kind}: the creature and its place in line show without opening anything`, async ({ page }) => {
      await open(page, `f=${kind}&prison=4`);
      await expect(page.getByTestId('combat-cost')).toContainText('Attacker 4 of 5');
      await expect(page.locator('.decision-src-pay')).toBeInViewport({ ratio: 0.9 });
      await expect(page.locator('.decision .btn').first()).toBeInViewport({ ratio: 0.9 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }
});
