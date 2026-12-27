// Ladder and tiers: which tables can be rated, guests, a rated duel from the lobby to the ladder, and games with bots kept apart.
import { expect, test, type Browser, type BrowserContext, type Page } from './base';
import { cardsLoaded, confirmDialog, decision, mockArt, watchErrors } from './helpers';

let n = 0;
const opened: BrowserContext[] = [];
async function player(browser: Browser, registered = true, viewport = { width: 1440, height: 900 }): Promise<{ page: Page; name: string }> {
  const ctx = await browser.newContext({ viewport });
  opened.push(ctx);
  const page = await ctx.newPage();
  await mockArt(page);
  const name = `Lad${Date.now() % 1e7}${n++}`;
  if (registered) {
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Sign in or register' }).click();
    const form = page.getByRole('dialog', { name: 'Sign in' });
    await form.getByLabel('Username').fill(name);
    await form.getByLabel('Password', { exact: true }).fill('correct horse battery');
    await form.getByRole('button', { name: 'Register' }).click();
    await page.getByRole('button', { name: 'I saved it' }).click();
  }
  await page.goto('/');
  await cardsLoaded(page);
  return { page, name };
}
test.afterEach(async () => {
  for (const ctx of opened.splice(0)) await ctx.close();
});

const hostForm = async (page: Page) => {
  await page.getByRole('button', { name: 'Host a table' }).first().click();
  return page.getByRole('dialog', { name: 'Set up a table' });
};
async function concede(page: Page): Promise<void> {
  const b = page.getByRole('button', { name: 'Concede' }).first();
  if (!(await b.isVisible())) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await b.click();
  await confirmDialog(page);
}
const over = (page: Page) => page.getByRole('dialog', { name: 'Game over' });

test('a table is rated only when anyone can join and the host has an account', async ({ browser }) => {
  const { page } = await player(browser);
  const form = await hostForm(page);
  const rated = form.getByRole('checkbox', { name: /Rated game/ });
  await rated.check();
  for (const access of ['Password', 'Invite link only']) {
    await form.getByRole('radio', { name: new RegExp(`^${access}`) }).check();
    await expect(rated).toBeDisabled();
    await expect(rated).not.toBeChecked();
    await expect(form).toContainText('only tables that anyone can join are rated');
  }
  await form.getByRole('button', { name: 'Open the table' }).click();
  await expect(page.locator('.room .tt-tags')).toContainText('Casual');

  const guest = (await player(browser, false)).page;
  const theirs = await hostForm(guest);
  await expect(theirs.getByRole('checkbox', { name: /Rated game/ })).toBeDisabled();
  await expect(theirs).toContainText('sign in to an account first');
});

test('a rated duel reaches the duel ladder, repeats count less, and the tiers show it apart from bot games', async ({ browser }) => {
  const [a, b, g] = [await player(browser), await player(browser), await player(browser, false, { width: 390, height: 844 })];
  const errs = [a, b, g].map((p) => watchErrors(p.page));
  const form = await hostForm(a.page);
  const title = `Rated ${a.name}`;
  await form.getByLabel('Name').fill(title);
  await form.getByRole('group', { name: 'Seats' }).getByRole('button', { name: '2' }).click();
  await form.getByRole('checkbox', { name: /Rated game/ }).check();
  await form.getByRole('button', { name: 'Open the table' }).click();
  await expect(a.page.locator('.room .tt-tags')).toContainText('Rated');

  // a guest sits down: both are told it will not count
  const link = await a.page.locator('.invite-url').innerText();
  await g.page.goto(new URL(link).pathname);
  await expect(g.page.getByRole('dialog')).toContainText('You are a guest, so this game will not count');
  await g.page.getByRole('button', { name: 'Take a seat' }).click();
  await expect(g.page.locator('.room')).toContainText('You are a guest. Guests are not rated: the game is casual unless');
  await expect(a.page.locator('.room')).toContainText('Guests are not rated: the game is casual unless');
  await g.page.getByRole('button', { name: 'Leave table' }).click();
  await expect(a.page.locator('.room')).not.toContainText('Guests are not rated');

  await b.page.goto(new URL(link).pathname);
  await b.page.getByRole('button', { name: 'Take a seat' }).click();
  for (const p of [a, b]) await p.page.getByRole('button', { name: 'I am ready' }).click();
  await a.page.getByRole('button', { name: 'Start the game' }).click();
  for (let game = 1; game <= 3; game++) {
    for (const p of [a, b]) {
      await p.page.waitForURL(/\/game\//);
      await expect(over(p.page)).toHaveCount(0);
      await expect(decision(p.page)).toBeVisible({ timeout: 30_000 });
    }
    await expect(a.page.locator('.badge-rated')).toBeVisible();
    await concede(b.page);
    await expect(over(a.page)).toContainText(`${a.name} wins!`);
    if (game === 1) await expect(over(a.page)).toContainText('1000 to 1016 (+16)');
    await expect(over(a.page).locator('.over-rank')).toHaveText(`${10 - game} more rated games until you get a rank.`);
    const less = over(a.page).locator('.over-repeat');
    if (game < 3) await expect(less).toHaveCount(0);
    else await expect(less).toContainText('counted as 50% of a game, because you already played rated games with this player');
    if (process.env.SHOTS && game === 3) await a.page.waitForTimeout(800), await a.page.screenshot({ path: `${process.env.SHOTS}/game-over.png` });
    if (game < 3) for (const p of [a, b]) await over(p.page).getByRole('button', { name: 'Rematch' }).click();
  }

  const page = a.page;
  await over(page).getByRole('button', { name: 'Back to lobby' }).click();
  await expect(page.locator('.conn-rank')).toHaveText(/ 10[34]\d/); // without a reload
  await page.goto('/ladder');
  await expect(page.locator('.tab-on')).toHaveText('Pods (3 or 4 players)');
  await expect(page.locator('.tbl')).not.toContainText(a.name);
  await page.getByRole('button', { name: 'Duels (2 players)' }).click();
  const row = page.locator('.tbl tr', { hasText: a.name });
  await expect(row).toContainText('provisional');
  await expect(row.locator('td').nth(4)).toHaveText('3');
  await expect(page.locator('.conn-rank')).toHaveText(/ 10[34]\d/);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/ladder.png` });
  await page.getByRole('link', { name: 'How rating works' }).first().click();
  await expect(page.getByRole('heading', { name: 'Rated games and the ladder' })).toBeInViewport();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/formats.png` });

  await page.goto('/tiers');
  await expect(page.getByText(/^[1-9]\d* games, \d+ decks$/)).toBeVisible();
  await expect(page.getByLabel('Period').locator('option').first()).toHaveText('All time');
  await page.getByLabel('Period').selectOption({ index: 1 }); // this month: the same games
  await expect(page.getByText(/^[1-9]\d* games, \d+ decks$/)).toBeVisible();
  await page.getByLabel('Bracket', { exact: true }).selectOption('5');
  await expect(page.getByText('0 games, 0 decks')).toBeVisible();
  await page.getByRole('button', { name: 'Show games with bots' }).click();
  await expect(page.getByLabel('Games')).toHaveValue('bots');
  await expect(page.locator('.banner')).toContainText('Games with at least one bot');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tiers.png` });

  // phone
  await g.page.goto('/ladder');
  await g.page.getByRole('button', { name: 'Duels (2 players)' }).click();
  await expect(g.page.locator('.tbl')).toContainText(a.name);
  if (process.env.SHOTS) await g.page.screenshot({ path: `${process.env.SHOTS}/ladder-phone.png` });
  expect(await g.page.locator('.tbl').evaluate((t) => t.getBoundingClientRect().right - innerWidth)).toBeLessThanOrEqual(0);
  expect(errs.flat()).toEqual([]);
});
