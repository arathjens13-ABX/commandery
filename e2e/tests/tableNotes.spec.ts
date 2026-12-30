import { expect, test, type Page } from './base';
import { decision, mockArt, watchErrors } from './helpers';

const sent = (page: Page) => {
  const out: string[] = [];
  page.on('console', (m) => { if (m.text().startsWith('[fixture input]')) out.push(m.text()); });
  return out;
};
async function open(page: Page, query: string): Promise<void> {
  await mockArt(page);
  await page.goto(`/dev/fixtures?${query}`);
  await expect(decision(page)).toBeVisible();
}
const card = (page: Page, id: string) => page.locator(`[data-card-id="${id}"], [data-id="${id}"], [data-obj="${id}"]`).first();
const inside = (page: Page, name: string | RegExp) => decision(page).getByRole('button', { name });

for (const size of [{ width: 1366, height: 768 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test('one click taps a land for mana', async ({ page }) => {
      const errs = watchErrors(page);
      const out = sent(page);
      await open(page, 'f=priority&note=tap');
      await card(page, 'note-forest').click();
      await expect.poll(() => out.join()).toContain('act-note-forest');
      expect(errs).toEqual([]);
    });

    test("Ashnod's Altar says what it costs before it does anything", async ({ page }) => {
      const out = sent(page);
      await open(page, 'f=priority&note=tap');
      await card(page, 'note-altar').click();
      const button = decision(page).locator('.action-box').getByRole('button', { name: /Ashnod's Altar/ });
      await expect(button).toContainText('Cost: Sacrifice a creature');
      expect(out).toEqual([]);
      await button.click();
      await expect.poll(() => out.join()).toContain('act-note-altar');
    });

    test('Pass says a trigger resolves, not the creature', async ({ page }) => {
      await open(page, 'f=priority&note=trigger');
      await expect(decision(page).locator('.btn-hero')).toContainText('Mulldrifter trigger resolves');
    });

    test('one target can be used for every trigger', async ({ page }) => {
      const out = sent(page);
      await open(page, 'f=chooseTargets&note=repeat');
      await expect(decision(page)).toContainText('Blood Artist (1 of 5)');
      const all = inside(page, /Same for all 5/);
      await all.click();
      await expect(all).toHaveAttribute('aria-pressed', 'true');
      if (size.width < 500) await inside(page, 'Expand decision panel').click();
      await decision(page).locator('.chip').first().click();
      await inside(page, /^Confirm targets/).click({ timeout: 1000 }).catch(() => {});
      await expect.poll(() => out.join()).toContain('"forRest":true');
    });

    test('a copied spell offers both answers in one window', async ({ page }) => {
      const out = sent(page);
      await open(page, 'f=chooseTargets&note=copy');
      await expect(decision(page)).toContainText('the copy of Grapeshot (1 of 3');
      await expect(inside(page, /Same for all 3/)).toBeVisible();
      await inside(page, 'Keep the current target').click();
      await expect.poll(() => out.join()).toContain('"kind":"cancel"');
    });

    test('Deflecting Swat can keep the current target', async ({ page }) => {
      const out = sent(page);
      await open(page, 'f=chooseTargets&note=swat');
      await expect(inside(page, 'Cancel')).toHaveCount(0);
      await inside(page, 'Keep the current target').click();
      await expect.poll(() => out.join()).toContain('"kind":"cancel"');
    });
  });
}
