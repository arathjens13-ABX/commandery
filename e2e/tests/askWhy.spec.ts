import { expect, test, type Page } from './base';
import { decision, mockArt, watchErrors } from './helpers';

async function open(page: Page, query: string): Promise<void> {
  await mockArt(page);
  await page.goto(`/dev/fixtures?${query}`);
  await page.addStyleTag({ content: '.dev-bar { display: none !important }' });
  await expect(decision(page)).toBeVisible();
}

for (const size of [{ width: 1366, height: 768 }, { width: 820, height: 1180 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    for (const [f, kind, words] of [['chooseTargets', 'target', 'dies this turn, return that card'], ['chooseOption', 'type', 'Creatures you control of the chosen type']] as const) {
      test(`a ${kind} says what it is for`, async ({ page }) => {
        const errs = watchErrors(page);
        await open(page, `f=${f}&pick=says`);
        const line = decision(page).locator('.pick-rest');
        await expect(line).toContainText(words);
        await expect(line).toBeInViewport();
        expect(errs).toEqual([]);
      });
    }

    test('a pick on the table names the card and what it says', async ({ page }) => {
      const errs = watchErrors(page);
      await open(page, 'f=chooseCards&why=entering');
      const why = decision(page).getByTestId('why-row');
      await expect(why).toContainText('Clone is entering the battlefield');
      await expect(why.locator('.why-text')).toBeInViewport();
      await expect(why).toContainText('enter as a copy of any creature');
      await expect(decision(page).locator('.decision-src')).toBeVisible();
      await expect(decision(page).getByRole('button', { name: /^Copy/ })).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(errs).toEqual([]);
    });

    test('a long card text leaves the buttons in view', async ({ page }) => {
      await open(page, 'f=chooseCards&why=long');
      await expect(decision(page).locator('.why-text')).toContainText('Whenever Clone attacks');
      await expect(decision(page).getByRole('button', { name: /^Copy/ })).toBeInViewport({ ratio: 0.9 });
    });

    test('a pick in a window says where the card goes', async ({ page }) => {
      await open(page, 'f=chooseCards&why=window&search=1&pick=bottom');
      const modal = page.locator('.modal');
      await expect(modal.locator('.modal-title')).toContainText('Choose a card to put on the bottom of your library');
      await expect(modal.locator('.pick-rest')).toHaveText('The other card is exiled.');
      await expect(modal.getByRole('button', { name: /^(Put on the bottom of your library|Choose none)/ })).toBeInViewport();
    });

    test('a pick on the table says what happens to it', async ({ page }) => {
      await open(page, 'f=chooseCards&why=long&pick=keep');
      await expect(decision(page).locator('.decision-title')).toHaveText('Choose a card to keep');
      await expect(decision(page).locator('.pick-rest')).toHaveText("What you don't pick is destroyed.");
      await expect(decision(page).locator('.pick-rest')).toBeInViewport();
      await expect(decision(page).getByRole('button', { name: /^Keep/ })).toBeInViewport({ ratio: 0.9 });
    });

    test('so does a pick in a window', async ({ page }) => {
      await open(page, 'f=chooseCards&why=window&search=1');
      const why = page.locator('.modal').getByTestId('why-row');
      await expect(why).toContainText('Clone is entering the battlefield');
      await expect(why.locator('.decision-src')).toBeInViewport();
      await expect(page.getByTestId('why-row')).toHaveCount(1);
      await page.locator('.modal').getByRole('button', { name: 'Look at the table' }).click();
      await expect(decision(page).getByTestId('why-row')).toContainText('Clone');
    });
  });
}

test('a token that copies as it enters says what made it, and the stack shows what is resolving', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page, 'f=chooseCards&why=because');
  await expect(decision(page).getByTestId('why-row')).toContainText('because of Rite of Replication');
  const top = page.locator('.nx-stack .nx-resolving');
  await expect(top).toContainText('Resolving now');
  await expect(top).toContainText('Rite of Replication');
  await expect(page.locator('.nx-now')).toContainText('Rite of Replication is resolving');
});

test('clicking the name opens the whole card', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page, 'f=chooseCards&why=entering');
  await decision(page).locator('.why-name').click();
  await expect(page.locator('.preview, .card-preview, [class*="preview"]').first()).toContainText('Clone');
});
