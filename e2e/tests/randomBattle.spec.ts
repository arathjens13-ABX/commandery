// Random battle: every way in (bots, a table for people, the host form, the list, an invite link), on a computer and a phone.
import { expect, test, type Page } from '@playwright/test';
import { cardsLoaded, decision, mockArt, watchErrors } from './helpers';

const SIZES = { computer: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
const dealt = (page: Page) => page.locator('.dealt-deck strong');
async function inGame(page: Page): Promise<string> {
  await page.waitForURL(/\/game\//);
  await expect(decision(page)).toContainText(/Keep this hand/, { timeout: 30_000 });
  await expect(dealt(page)).toBeVisible();
  return dealt(page).innerText();
}
async function noSideScroll(page: Page) {
  const [sw, w] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(sw, 'page does not scroll sideways').toBeLessThanOrEqual(w);
}
async function concede(page: Page) {
  const b = page.getByRole('button', { name: 'Concede' }).first();
  if (!(await b.isVisible())) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await b.click();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
}

for (const [name, viewport] of Object.entries(SIZES)) test.describe(name, () => {
  test.use({ viewport });

  test('against bots: the deck is named and listed before the opening hand, survives a reload, and a rematch deals another', async ({ page }) => {
    await mockArt(page);
    const errs = watchErrors(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Random battle' }).click();
    await noSideScroll(page);
    await page.getByRole('group', { name: 'Opponents' }).getByRole('button', { name: '1' }).click();
    await page.getByRole('group', { name: 'Bot difficulty' }).getByRole('button', { name: 'Easy' }).click();
    await page.screenshot({ path: `e2e/test-results/random-pop-${name}.png` });
    await page.getByRole('button', { name: 'Battle 1 bot' }).click();
    const first = await inGame(page);
    await page.screenshot({ path: `e2e/test-results/random-game-${name}.png` });
    await page.getByRole('button', { name: 'See its cards' }).click();
    const list = page.getByRole('dialog', { name: first });
    await expect(list).toContainText('Led by');
    expect(await list.locator('li').count()).toBeGreaterThan(20);
    await page.screenshot({ path: `e2e/test-results/random-list-${name}.png` });
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await cardsLoaded(page);
    await page.reload();
    expect(await inGame(page)).toBe(first);
    const url = page.url();
    await decision(page).getByRole('button', { name: /^Keep hand/ }).click();
    await concede(page);
    await page.getByRole('dialog', { name: 'Game over' }).getByRole('button', { name: 'Rematch with new decks' }).click();
    await page.waitForURL((u) => /\/game\//.test(u.pathname) && u.href !== url);
    await inGame(page);
    // the decks dealt to you are not added to your own
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('commandery.decks.v1') ?? '[]').length)).toBe(0);
    expect(errs).toEqual([]);
  });

  test('with people: one joins from the list without a deck, one by invite link, a bot fills in, everyone gets a different deck', async ({ browser }) => {
    const open = async () => {
      const page = await (await browser.newContext({ viewport })).newPage();
      await mockArt(page);
      return page;
    };
    const [host, lister, guest] = [await open(), await open(), await open()];
    const errs = [host, guest].map(watchErrors);
    await host.goto('/');
    await host.getByRole('button', { name: 'Random battle' }).click();
    await host.getByRole('button', { name: 'Battle other people' }).click();
    const form = host.getByRole('dialog', { name: 'Set up a table' });
    await expect(form.getByRole('button', { name: 'Random for everyone' })).toHaveAttribute('aria-pressed', 'true');
    await expect(form.getByRole('checkbox')).toBeDisabled();
    await expect(form.getByRole('group', { name: 'Bracket' })).toHaveCount(0);
    await host.screenshot({ path: `e2e/test-results/random-form-${name}.png` });
    await form.getByLabel('Name').fill(`Mystery ${name}`);
    await form.getByRole('button', { name: 'Open the table' }).click();
    await expect(host.locator('.plate-me')).toContainText('Random deck');
    // the ready-made deck list does not load for this player: joining still works
    await lister.route(/\/data\/precons\.json/, (r) => r.abort());
    await lister.goto('/');
    const row = lister.locator('.table-row', { hasText: `Mystery ${name}` });
    await expect(row).toContainText('Random decks');
    await row.getByRole('button', { name: 'Join' }).click();
    await lister.getByRole('button', { name: 'I am ready' }).click();
    await guest.goto(new URL(await host.locator('.invite-url').innerText()).pathname);
    const invite = guest.getByRole('dialog');
    await expect(invite).toContainText('No deck needed');
    await guest.screenshot({ path: `e2e/test-results/random-invite-${name}.png` });
    await invite.getByRole('button', { name: 'Take a seat' }).click();
    await guest.getByRole('button', { name: 'I am ready' }).click();
    await expect(guest.getByRole('button', { name: /^Switch to/ })).toHaveCount(0);
    await expect(host.getByLabel('Bot precon')).toHaveCount(0);
    await host.getByRole('button', { name: 'Fill with bots' }).click();
    await expect(host.locator('.plate-cmdr')).toHaveText(Array(4).fill('Random deck'));
    await noSideScroll(host);
    await host.screenshot({ path: `e2e/test-results/random-room-${name}.png`, fullPage: true });
    await host.getByRole('button', { name: 'Start the game' }).click();
    await Promise.all([host, lister, guest].map((p) => p.waitForURL(/\/game\//)));
    // opening hands are decided one after another, so take each player as their turn to choose comes
    const decks: string[] = [];
    const todo = new Set([host, lister, guest]);
    await expect.poll(async () => {
      for (const p of todo) {
        if (!(await dealt(p).isVisible())) continue;
        decks.push(await dealt(p).innerText());
        await decision(p).getByRole('button', { name: /^Keep hand/ }).click();
        todo.delete(p);
      }
      return todo.size;
    }, { timeout: 40_000 }).toBe(0);
    expect(new Set(decks).size).toBe(3);
    expect(errs.flat()).toEqual([]);
    for (const p of [host, lister, guest]) await p.context().close();
  });
});

test('the host form offers random decks from both "Host a table" buttons, and going back to your own deck works', async ({ page }) => {
  await mockArt(page);
  const errs = watchErrors(page);
  await page.goto('/');
  for (const which of [0, 1]) {
    await page.getByRole('button', { name: 'Host a table' }).nth(which).click();
    const form = page.getByRole('dialog', { name: 'Set up a table' });
    await expect(form.getByRole('button', { name: 'Bring your own' })).toHaveAttribute('aria-pressed', 'true');
    await form.getByRole('button', { name: 'Random for everyone' }).click();
    if (which) await form.getByRole('button', { name: 'Bring your own' }).click();
    await form.getByRole('button', { name: 'Open the table' }).click();
    if (which) await expect(page.locator('.plate-me .plate-cmdr')).not.toHaveText('Random deck');
    else await expect(page.locator('.plate-me .plate-cmdr')).toHaveText('Random deck');
    await expect(page.locator('.deck-hero')).toHaveCount(which); // your own deck plays no part at a random table
    await page.getByRole('button', { name: 'Leave table' }).click();
    await expect(page.getByRole('button', { name: 'Random battle' })).toBeVisible();
  }
  expect(errs).toEqual([]);
});
