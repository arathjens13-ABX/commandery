// Guided first game
import { expect, test, type Page } from './base';
import { cardsLoaded, mockArt, startPracticeGame, watchErrors } from './helpers';

const SIZES = { computer: { width: 1440, height: 900 }, phone: { width: 390, height: 844 }, sideways: { width: 844, height: 390 } };
const coach = (page: Page) => page.getByRole('region', { name: 'Coach' });
const shots = process.env.GUIDED_SHOTS;

/** Clicks only what the coach lights up, until `stop` */
async function follow(page: Page, stop: () => Promise<boolean>, size: string): Promise<string[]> {
  const said: string[] = [];
  const began = Date.now();
  const end = began + 100_000;
  let seen = '';
  page.on('crash', () => console.log(`page crashed (${size}) after ${Date.now() - began} ms\n${said.slice(-4).join('\n')}\non screen: ${seen}`));
  while (Date.now() < end) {
    if (await stop()) return said;
    seen = await page.evaluate(() => [...document.querySelectorAll('.table-root [class*="ax-"], .table-root [class*="fx-"], body > div:not(#root)')].map((e) => e.className).filter((c) => typeof c === 'string').slice(0, 12).join(' | '));
    const at = await page.evaluate(() => {
      const now = document.querySelector('.coach-now')?.textContent ?? '';
      const sel = document.querySelector('.coach style')?.textContent?.split('{')[0];
      document.querySelector('[data-e2e-next]')?.removeAttribute('data-e2e-next');
      const lit = sel ? [...document.querySelectorAll<HTMLElement>(sel)].filter((e) => e.offsetParent && e.getBoundingClientRect().width > 0 && !(e as HTMLButtonElement).disabled) : [];
      lit[0]?.setAttribute('data-e2e-next', '');
      return { now, lit: lit.length, sel, title: document.querySelector('.coach-title')?.textContent ?? '' };
    });
    const line = `${at.title}: ${at.now}`;
    if (at.now && said.at(-1) !== line) {
      said.push(line);
      if (shots) await page.screenshot({ path: `${shots}/${size}-${String(said.length).padStart(2, '0')}.png` });
    }
    if (at.sel) expect(at.lit, `${line} lights up nothing`).toBeGreaterThan(0);
    if (at.lit) await page.locator('[data-e2e-next]').click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(at.lit ? 380 : 150);
  }
  throw new Error(`the coach never got there:\n${said.join('\n')}`);
}

for (const [size, viewport] of Object.entries(SIZES)) {
  test.describe(size, () => {
    test.use({ viewport });

    test('a newcomer learns everything by doing what lights up, then stops', async ({ page }) => {
      const errs = watchErrors(page);
      await mockArt(page);
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'New here? Learn while you play' })).toBeVisible();
      if (shots) await page.screenshot({ path: `${shots}/${size}-00-lobby.png` });
      await page.getByRole('button', { name: 'Play a guided game' }).click();
      await page.waitForURL(/\/game\//);
      await expect(coach(page)).toContainText('Your opening hand', { timeout: 30_000 });
      await expect(page.locator('.clock, [title^="Time bank"]')).toHaveCount(0);

      const said = await follow(page, () => page.locator('.coach-done').isVisible(), size);
      for (const t of ['Play a land', 'Cast your commander', 'Cast a spell', 'Attack', 'End your turn', 'You are being attacked']) expect(said.join('\n')).toContain(t);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      if (shots) await page.screenshot({ path: `${shots}/${size}-99-done.png` });

      await coach(page).getByRole('button', { name: 'Finish here' }).click();
      await page.waitForURL((u) => u.pathname === '/');
      await expect(page.getByText('Well done, you know the basics')).toBeVisible();
      // still a newcomer, and free to start another game
      await expect(page.getByRole('heading', { name: 'Good decks to start with' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Play a guided game' })).toBeEnabled();
      await cardsLoaded(page);
      expect(errs).toEqual([]);
    });
  });
}

test('the coach survives a reload, can be hidden and brought back, and stays out of other games', async ({ page }) => {
  await mockArt(page);
  await page.goto('/formats');
  await page.locator('#commander').getByRole('button', { name: 'Play a guided game' }).click();
  await page.waitForURL(/\/game\//);
  await expect(coach(page)).toContainText('0 of 7 learned', { timeout: 30_000 });
  await page.getByRole('button', { name: 'Keep hand' }).click();
  await expect(coach(page)).toContainText('Play a land');
  await page.reload();
  await expect(coach(page)).toContainText('1 of 7 learned', { timeout: 30_000 });
  await coach(page).getByRole('button', { name: 'Hide' }).click();
  await expect(coach(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByLabel('Show the coach').check();
  await page.keyboard.press('Escape');
  await expect(coach(page)).toContainText('Play a land');

  await page.goto('/');
  await expect(page.getByText('The guided game waits for you.')).toBeVisible();
  await page.getByRole('button', { name: 'Return to game' }).click();
  await page.getByRole('button', { name: 'Concede' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Back to lobby' }).click();

  await startPracticeGame(page, 'Easy');
  await expect(coach(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await expect(page.getByLabel('Show the coach')).toHaveCount(0);
});

test('the practice options also lead to it', async ({ page }) => {
  await mockArt(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Practice options' }).click();
  await page.getByRole('button', { name: 'Guided game with a coach' }).click();
  await expect(coach(page)).toContainText('Your opening hand', { timeout: 30_000 });
});
