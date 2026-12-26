// Player pages and ranks: every way to a page, a real game on it, and what ranked players and past seasons look like.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { cardsLoaded, confirmDialog, decision, mockArt, watchErrors } from './helpers';

let n = 0;
const opened: BrowserContext[] = [];
async function visit(browser: Browser, viewport = { width: 1440, height: 900 }): Promise<Page> {
  const ctx = await browser.newContext({ viewport });
  opened.push(ctx);
  const page = await ctx.newPage();
  await mockArt(page);
  return page;
}
async function register(page: Page, name = `Pro ${Date.now() % 1e7}${n++}`): Promise<string> {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Sign in or register' }).click();
  const form = page.getByRole('dialog', { name: 'Sign in' });
  await form.getByLabel('Username').fill(name);
  await form.getByLabel('Password', { exact: true }).fill('correct horse battery');
  await form.getByRole('button', { name: 'Register' }).click();
  await page.getByRole('button', { name: 'I saved it' }).click();
  return name;
}
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); };
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const fits = (page: Page) => expect.poll(() => page.locator('.page').evaluate((p) => Math.max(...[...p.querySelectorAll('*')].map((e) => e.getBoundingClientRect().right)) - innerWidth)).toBeLessThanOrEqual(0);
test.afterEach(async () => {
  for (const ctx of opened.splice(0)) await ctx.close();
});

test('a rated game shows on both pages, and every name leads there', async ({ browser }) => {
  const [a, b] = [await visit(browser), await visit(browser)];
  const errs = [a, b].map(watchErrors);
  const [ann, bob] = [await register(a), await register(b)];
  // your own page: from Settings and from the top bar
  await a.locator('.account-panel').getByRole('link', { name: ann }).click();
  await expect(heading(a, ann)).toBeVisible();
  await expect(a.locator('.rank-card').first()).toContainText('No rated games yet');
  await expect(a.locator('.player-page')).toContainText('No finished games with other people yet');
  await a.getByRole('link', { name: 'Account settings' }).click();
  await a.locator('.conn-name').click();
  await expect(heading(a, ann)).toBeVisible();

  for (const p of [a, b]) {
    await p.goto('/');
    await cardsLoaded(p);
  }
  // the online list
  await a.locator('.player-btn', { hasText: bob }).click();
  await a.locator('.player-acts').getByRole('link', { name: 'Profile' }).click();
  await expect(heading(a, bob)).toBeVisible();
  await expect(a.locator('.player-head')).toContainText('Online now');
  await a.goBack();

  // a seat at a table
  await a.getByRole('button', { name: 'Host a table' }).first().click();
  const form = a.getByRole('dialog', { name: 'Set up a table' });
  await form.getByRole('group', { name: 'Seats' }).getByRole('button', { name: '2' }).click();
  await form.getByRole('checkbox', { name: /Rated game/ }).check();
  await form.getByRole('button', { name: 'Open the table' }).click();
  await b.goto(new URL(await a.locator('.invite-url').innerText()).pathname);
  await b.getByRole('button', { name: 'Take a seat' }).click();
  await b.locator('.plate').getByRole('link', { name: ann }).click();
  await expect(heading(b, ann)).toBeVisible();
  await b.goBack();
  for (const p of [a, b]) await p.getByRole('button', { name: 'I am ready' }).click();
  await a.getByRole('button', { name: 'Start the game' }).click();
  for (const p of [a, b]) await expect(decision(p)).toBeVisible({ timeout: 30_000 });
  const concede = b.getByRole('button', { name: 'Concede' }).first();
  if (!(await concede.isVisible())) await b.getByRole('button', { name: 'Menu', exact: true }).click();
  await concede.click();
  await confirmDialog(b);

  // the end screen
  await a.getByRole('dialog', { name: 'Game over' }).getByRole('link', { name: bob }).click();
  await expect(heading(a, bob)).toBeVisible();
  await expect(a.getByRole('region', { name: 'Duels (2 players)' })).toContainText('984');
  const game = a.locator('.pg-row');
  await expect(game).toHaveCount(1);
  await expect(game).toContainText('Lost');
  await expect(game).toContainText('984 (-16)');
  // from one player to the other, and into the replay
  await game.getByRole('link', { name: ann }).click();
  await expect(heading(a, ann)).toBeVisible();
  await expect(a.locator('.player-page')).toContainText('1 finished game, 1 won (100%)');
  await expect(a.locator('.pc-list li')).toHaveCount(1);
  await shot(a, 'real');
  await game.getByRole('link', { name: /Watch the replay/ }).click();
  await a.waitForURL(/\/replay\//);

  // the ladder: its rows, and looking someone up
  await cardsLoaded(a);
  await a.goto('/ladder');
  await a.getByRole('button', { name: 'Duels (2 players)' }).click();
  await expect(a.locator('.ladder-bar')).toContainText(/Season \d+, until /);
  await a.locator('.tbl').getByRole('link', { name: bob }).click();
  await expect(heading(a, bob)).toBeVisible();
  await cardsLoaded(a);
  await a.goto('/ladder');
  await a.getByLabel('Find a player').fill(ann.toUpperCase());
  await a.getByRole('button', { name: 'Find player' }).click();
  await expect(heading(a, ann)).toBeVisible();
  expect(errs.flat()).toEqual([]);
});

test('guests and unknown names', async ({ browser }) => {
  const page = await visit(browser);
  await page.goto('/player/Nobody%20At%20All');
  await expect(page.locator('.player-page')).toContainText('There is no account with that name.');
  await page.goto('/');
  await expect(page.locator('.navbar .conn')).toContainText('(guest)'); // until the server answers it says "connected", not the name
  const me = (await page.locator('.player-btn', { hasText: '(you)' }).or(page.locator('.navbar .conn')).first().innerText()).replace(/\(.*\)/, '').trim();
  await page.goto(`/player/${encodeURIComponent(me)}`);
  await expect(page.locator('.player-page')).toContainText('You are playing as a guest, and guests have no page.');
  await page.getByRole('button', { name: 'Sign in or register' }).click();
  await expect(page.getByRole('dialog', { name: 'Sign in' })).toBeVisible();
});

test('ranks and past seasons, on a computer and a phone', async ({ browser }) => {
  const at = new Date(Date.now() - 3 * 3_600_000).toISOString();
  const others = [{ name: 'Maple', commanders: ['Atraxa, Praetors\' Voice'], account: true }, { name: 'Juno of the Long Name', commanders: ['Krenko, Mob Boss'] }, { name: 'River', commanders: ['Muldrotha, the Gravetide'], account: true }];
  const game = (i: number) => ({
    gameId: `g${i}`, at, turns: 9 + i, outcome: i % 3 === 0 ? 'won' : i === 4 ? 'draw' : 'lost', placement: (i % 4) + 1, commanders: i % 2 ? ['The Ur-Dragon'] : ['Tymna the Weaver', 'Thrasios, Triton Hero'],
    others: i === 1 ? others.slice(0, 1) : others, ...(i < 6 ? { rating: { before: 1200, after: i % 3 === 0 ? 1212 : 1194 } } : {}), replay: true,
  });
  const user = {
    id: 'x', name: 'Rowan', registered: true, format: 'commander', since: '2026-11-02T10:00:00Z',
    ratings: { commander: { pod: { rating: 1212, games: 41, seasonGames: 12 }, duel: { rating: 1031, games: 6, seasonGames: 2 } } },
    seasons: [{ season: 3, kind: 'pod', rank: 2, rating: 1212, games: 12, wins: 5, allGames: 41 }, { season: 2, kind: 'pod', rank: 1, rating: 1312, games: 20, wins: 9, allGames: 29 }, { season: 1, kind: 'pod', rank: 4, rating: 1044, games: 9, wins: 2, allGames: 9 }],
    people: { games: 50, wins: 19, commanders: [{ names: ['The Ur-Dragon'], games: 31, wins: 12 }, { names: ['Tymna the Weaver', 'Thrasios, Triton Hero'], games: 19, wins: 7 }], recent: [0, 1, 2, 3, 4, 5, 6].map(game) },
    bots: { games: 3, wins: 3, commanders: [{ names: ['Krenko, Mob Boss'], games: 3, wins: 3 }], recent: [] },
  };
  const rows = [['Rowan', 1312, 29], ['Maple', 1204, 14], ['River', 1130, 12], ['Juno', 1060, 11], ['Ash', 1003, 10], ['Wren', 930, 22], ['Lark', 921, 3]].map(([name, rating, allGames], i) => ({ rank: i + 1, userId: `u${i}`, name, rating, games: 3, wins: 1, allGames }));
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const page = await visit(browser, viewport);
    const errs = watchErrors(page);
    await page.clock.setFixedTime(new Date('2027-08-10T12:00:00Z')); // season 3
    await page.routeWebSocket(/\/ws/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((raw) => {
        const m = JSON.parse(String(raw));
        if (m.t === 'getUser') ws.send(JSON.stringify({ t: 'userInfo', rid: m.rid, user }));
        else if (m.t === 'getLadder') ws.send(JSON.stringify({ t: 'ladder', rid: m.rid, format: 'commander', kind: m.kind, season: m.season ?? 3, current: 3, rows: m.season === 1 ? [] : rows }));
        else server.send(raw);
      });
    });
    const tag = viewport.width > 500 ? 'computer' : 'phone';
    await page.goto('/player/rowan');
    const pods = page.getByRole('region', { name: 'Pods (3 or 4 players)' });
    await expect(pods).toContainText('Diamond');
    await expect(pods).toContainText('88 points to Mythic');
    await expect(pods).toContainText('Number 2 on the ladder. 12 rated games this season, 5 won (42%)');
    await expect(page.getByRole('region', { name: 'Duels (2 players)' })).toContainText('6 of 10 rated games until the first rank');
    const past = page.locator('.tbl tbody tr');
    await expect(past).toHaveCount(2);
    await expect(past.first()).toContainText('Mythic');
    await expect(past.last()).toContainText('Unranked');
    await expect(page.locator('.pg-row').nth(1)).toContainText('Lost');
    await expect(page.locator('.pg-row').nth(2)).toContainText('3rd of 4');
    await fits(page);
    await shot(page, `profile-${tag}`);
    await page.getByRole('button', { name: /^Games with bots/ }).click();
    await expect(page.locator('.player-page')).toContainText('3 finished games, 3 won (100%)');

    await page.goto('/ladder');
    await expect(page.locator('.tbl .rank-name')).toHaveText(['Mythic', 'Diamond', 'Platinum', 'Gold', 'Silver', 'Bronze']);
    await expect(page.locator('.tbl tbody tr').last()).toContainText('provisional');
    await expect(page.locator('.ladder-bar')).toContainText('Season 3, until September 30, 2027');
    await fits(page);
    await shot(page, `ladder-${tag}`);
    await page.getByLabel('Season').selectOption('1');
    await expect(page.locator('.tbl')).toContainText('Nobody played a rated game here that season.');
    await page.getByRole('link', { name: 'Ranks and seasons' }).click();
    await expect(page.getByRole('heading', { name: 'Ranks and seasons' })).toBeInViewport();
    await expect(page.locator('.rank-list li')).toHaveCount(6);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/formats-${tag}.png` });
    expect(errs).toEqual([]);
  }
});
