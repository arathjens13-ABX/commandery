// Duel Commander, every way in: practice, random, queue, a hosted table, the open list, an invite link, a challenge, the deck builder and
// "Play again", on a computer and a phone. Then what a finished game leaves on the ladder, tier and player pages, and the rules page.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { cardsLoaded, confirmDialog, decision, mockArt, watchErrors } from './helpers';

const SIZES = { computer: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
const DUEL = 'Duel Commander';
const opened: BrowserContext[] = [];
let n = 0;
async function player(browser: Browser, opts: { viewport?: { width: number; height: number }; register?: boolean; duel?: boolean } = {}): Promise<{ page: Page; name: string; errs: string[] }> {
  const ctx = await browser.newContext({ viewport: opts.viewport ?? SIZES.computer });
  opened.push(ctx);
  const page = await ctx.newPage();
  const errs = watchErrors(page);
  await mockArt(page);
  let name = '';
  if (opts.register) {
    name = `Duel${Date.now() % 1e7}${n++}`;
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
  if (opts.duel !== false) await pickDuel(page);
  return { page, name, errs };
}
test.afterEach(async () => {
  for (const ctx of opened.splice(0)) await ctx.close();
});

const formats = (page: Page) => page.getByRole('group', { name: 'Format' });
async function pickDuel(page: Page): Promise<void> {
  await formats(page).getByRole('button', { name: DUEL }).click();
  await expect(formats(page).getByRole('button', { name: DUEL })).toHaveAttribute('aria-pressed', 'true');
}
async function noSideScroll(page: Page): Promise<void> {
  const [sw, w] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(sw, 'page does not scroll sideways').toBeLessThanOrEqual(w!);
}
/** The game is on, with two players at 20 life and no commander damage counter. */
async function inDuel(page: Page, players = 2): Promise<void> {
  await page.waitForURL(/\/game\//);
  await expect(decision(page)).toBeVisible({ timeout: 30_000 });
  const seats = page.locator('[data-player]');
  await expect.poll(async () => new Set(await seats.evaluateAll((els) => els.map((e) => e.getAttribute('data-player')))).size).toBe(players);
  await expect(page.locator('.table-root')).toContainText('20');
  await expect(page.locator('.table-root')).not.toContainText(/Cmdr dmg|\/21/);
}
async function concede(page: Page): Promise<void> {
  const b = page.getByRole('button', { name: 'Concede' }).first();
  if (!(await b.isVisible())) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await b.click();
  await confirmDialog(page);
}
const over = (page: Page) => page.getByRole('dialog', { name: 'Game over' });
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};
const importDeck = async (page: Page, text: string) => {
  await page.goto('/decks');
  if (page.viewportSize()!.width < 800) await page.getByRole('button', { name: 'Decks', exact: true }).click();
  await page.locator('.deck-list').getByRole('button', { name: 'Import', exact: true }).click();
  const dlg = page.getByRole('dialog');
  await dlg.locator('textarea').fill(text);
  await dlg.getByRole('button', { name: 'Review import' }).click();
  return dlg;
};
const DOGS = ['Commander', '1 Isamaru, Hound of Konda', '', 'Deck', '1 Sol Ring', '1 Mana Tithe', '97 Plains'].join('\n');

for (const [size, viewport] of Object.entries(SIZES)) {
  test(`practice against a bot, Play again, and back to Commander, on a ${size}`, async ({ browser }) => {
    const { page, errs } = await player(browser, { viewport, duel: false });
    const name = page.locator('.lobby-hero .dh-name');
    const before = await name.innerText();
    await expect(page.locator('.lobby-hero .dh-stats')).toContainText('Bracket');
    await pickDuel(page);
    await expect(page.locator('.lobby-hero .dh-stats')).toContainText('100 cards');
    await expect(page.locator('.lobby-hero .dh-stats')).not.toContainText('Bracket');
    await noSideScroll(page);
    await shot(page, `lobby-${size}`);
    await page.getByRole('button', { name: 'Practice options' }).click();
    const options = page.getByRole('group', { name: 'Practice options' });
    await expect(options).toContainText('Practice games never touch your rating');
    for (const gone of ['Opponents', 'Variant']) await expect(options.getByRole('group', { name: gone })).toHaveCount(0);
    await page.getByRole('button', { name: /^Play vs 1 bot/ }).click();
    await inDuel(page);
    await shot(page, `game-${size}`);
    await concede(page);
    await over(page).getByRole('button', { name: 'Back to lobby' }).click();
    const last = page.locator('.my-game').first();
    await expect(last).toContainText(DUEL);
    await expect(name).toHaveText(/\(Duel\)$/);
    await last.getByRole('button', { name: 'Play again' }).click();
    await inDuel(page);
    await concede(page);
    await over(page).getByRole('button', { name: 'Back to lobby' }).click();
    // the format is remembered, and Commander still has its own deck
    await page.reload();
    await expect(formats(page).getByRole('button', { name: DUEL })).toHaveAttribute('aria-pressed', 'true');
    await formats(page).getByRole('button', { name: 'Commander', exact: true }).click();
    await expect(name).toHaveText(before);
    await expect(page.getByRole('button', { name: /^Play vs 3 bots/ })).toBeVisible();
    expect(errs).toEqual([]);
  });

  test(`random battle and the queue, on a ${size}`, async ({ browser }) => {
    const [a, b] = [await player(browser, { viewport }), await player(browser, { viewport })];
    await a.page.getByRole('button', { name: 'Random battle' }).click();
    await a.page.getByRole('button', { name: 'Battle 1 bot', exact: true }).click();
    await inDuel(a.page);
    await expect(a.page.locator('.dealt-deck strong')).toBeVisible();
    await concede(a.page);
    await over(a.page).getByRole('button', { name: 'Back to lobby' }).click();

    // waiting, then a bot after all
    await a.page.getByRole('button', { name: 'Find a match' }).click();
    const box = a.page.getByRole('group', { name: 'Find a match' });
    for (const gone of ['Players', 'Bracket']) await expect(box.getByRole('group', { name: gone })).toHaveCount(0);
    await noSideScroll(a.page);
    await shot(a.page, `queue-${size}`);
    await a.page.getByRole('button', { name: 'Join the queue' }).click();
    await expect(a.page.locator('.queue-line')).toContainText('Finding an opponent for a Duel Commander game');
    await expect(formats(a.page).getByRole('button', { name: 'Commander', exact: true })).toBeDisabled();
    await a.page.getByRole('button', { name: 'Play a bot instead' }).click();
    await inDuel(a.page);
    await concede(a.page);
    await over(a.page).getByRole('button', { name: 'Back to lobby' }).click();

    for (const p of [a, b]) {
      await p.page.getByRole('button', { name: 'Find a match' }).click();
      await p.page.getByRole('button', { name: 'Join the queue' }).click();
    }
    for (const p of [a, b]) await inDuel(p.page);
    await concede(b.page);
    await over(a.page).getByRole('button', { name: 'Back to lobby' }).click();
    await over(b.page).getByRole('button', { name: 'Back to lobby' }).click();

    // random decks against a person, started from both buttons
    await a.page.getByRole('button', { name: 'Find a match' }).click();
    await a.page.getByRole('group', { name: 'Decks' }).getByRole('button', { name: 'Random for everyone' }).click();
    await b.page.getByRole('button', { name: 'Random battle' }).click();
    await b.page.getByRole('button', { name: 'Find another player' }).click();
    for (const p of [a, b]) await p.page.getByRole('button', { name: 'Join the queue' }).click();
    for (const p of [a, b]) await inDuel(p.page);
    expect([...a.errs, ...b.errs]).toEqual([]);
  });

  test(`a table: hosted, joined from the list and by link, with a bot, on a ${size}`, async ({ browser }) => {
    // the guests' lobbies are set to Commander: the table decides
    const [host, guest] = [await player(browser, { viewport }), await player(browser, { viewport, duel: false })];
    await host.page.getByRole('button', { name: 'Host a table' }).first().click();
    const form = host.page.getByRole('dialog', { name: 'Set up a table' });
    await expect(form.getByLabel('Format')).toHaveValue('duel-commander');
    for (const gone of ['Seats', 'Bracket', 'Variant']) await expect(form.getByRole('group', { name: gone })).toHaveCount(0);
    const title = `Duel ${Date.now() % 1e6}`;
    await form.getByLabel('Name').fill(title);
    await form.getByLabel('Format').selectOption('commander');
    await expect(form.getByRole('group', { name: 'Seats' })).toBeVisible();
    await form.getByLabel('Format').selectOption('duel-commander');
    await shot(host.page, `host-${size}`);
    await form.getByRole('button', { name: 'Open the table' }).click();
    const room = (p: Page) => p.locator('.room');
    await expect(room(host.page).locator('.tt-tags')).toContainText(DUEL);
    await expect(room(host.page).locator('.tt-tags')).not.toContainText('racket');
    await expect(room(host.page).locator('.plate')).toHaveCount(2);

    const row = guest.page.locator('.table-row', { hasText: title });
    await expect(row).toContainText(DUEL);
    await noSideScroll(guest.page);
    await guest.page.locator('.hall-filters').getByLabel('Format').selectOption('commander');
    await expect(row).toHaveCount(0);
    await guest.page.locator('.hall-filters').getByLabel('Format').selectOption('duel-commander');
    await row.getByRole('button', { name: 'Join' }).click();
    await expect(room(guest.page)).toBeVisible();
    await shot(guest.page, `table-${size}`);
    await guest.page.getByRole('button', { name: 'Leave table' }).click();

    const link = new URL(await host.page.locator('.invite-url').innerText()).pathname;
    await formats(guest.page).getByRole('button', { name: 'Commander', exact: true }).click();
    await guest.page.goto(link);
    const invite = guest.page.getByRole('dialog', { name: "You're invited to a table" });
    await expect(invite.locator('.tt-tags')).toContainText(DUEL);
    await noSideScroll(guest.page);
    await invite.getByRole('button', { name: 'Change deck' }).click();
    const chooser = guest.page.getByRole('dialog', { name: `Choose your ${DUEL} deck` });
    await chooser.getByRole('tab', { name: /Ready-made/ }).click();
    await chooser.getByLabel('Filter decks').fill('Edgar Markov'); // leads a ready-made deck, and is banned as a commander here
    await expect(chooser.locator('.chooser-empty')).toBeVisible();
    await chooser.getByLabel('Filter decks').fill('Draconic Dissent');
    await chooser.getByRole('option').first().getByRole('button').click();
    await invite.getByRole('button', { name: 'Take a seat' }).click();
    for (const p of [host, guest]) await p.page.getByRole('button', { name: 'I am ready' }).click();
    await host.page.getByRole('button', { name: 'Start the game' }).click();
    for (const p of [host, guest]) await inDuel(p.page);
    await concede(guest.page);
    // a rematch is a Duel again
    for (const p of [host, guest]) await over(p.page).getByRole('button', { name: 'Rematch' }).click();
    await expect(over(host.page)).toHaveCount(0);
    await inDuel(host.page);
    await concede(guest.page);
    for (const p of [host, guest]) await over(p.page).getByRole('button', { name: 'Back to lobby' }).click();
    await host.page.getByRole('button', { name: 'Host a table' }).first().click();
    await form.getByRole('button', { name: 'Open the table' }).click();
    await host.page.getByRole('button', { name: 'Fill with bots' }).click();
    await host.page.getByRole('button', { name: 'Start the game' }).click();
    await inDuel(host.page);
    expect([...host.errs, ...guest.errs]).toEqual([]);
  });

  test(`the deck builder: a Duel version of your deck, banned cards, and all three ways to play it, on a ${size}`, async ({ browser }) => {
    const { page, errs } = await player(browser, { viewport, duel: false });
    const phone = size === 'phone';
    const tab = async (t: string) => { if (phone) await page.locator('.deck-tabs').getByRole('button', { name: t }).click(); };
    let dlg = await importDeck(page, DOGS);
    await expect(dlg).toContainText('Valid Commander deck');
    await dlg.getByLabel('Format').selectOption('duel-commander');
    await expect(dlg).toContainText('1 rule problem');
    await dlg.getByLabel('Format').selectOption('commander');
    await dlg.getByLabel('Deck name').fill('Dogs');
    await dlg.locator('.modal-foot, .row').getByRole('button', { name: /^Import/ }).last().click();
    await tab('Decks');
    await page.getByRole('button', { name: 'Make a Duel version' }).click();
    await expect(page.locator('.toast', { hasText: 'Made "Dogs (Duel)"' })).toContainText('Sol Ring became Arcane Signet.');
    await expect(page.locator('.deck-item.on')).toContainText('Dogs (Duel)');
    await expect(page.locator('.deck-item.on')).toContainText(DUEL);
    await noSideScroll(page);
    await shot(page, `decks-${size}`);
    await expect(page.locator('.deck-item.on').getByRole('img', { name: `Valid ${DUEL} deck` })).toBeVisible();
    await tab('Deck (');
    await expect(page.locator('.deck-edit')).toContainText('Arcane Signet');
    await expect(page.locator('.deck-edit')).not.toContainText('Sol Ring');

    // the original as a Duel deck itself: its banned card can be exchanged in place
    await tab('Decks');
    await page.locator('.deck-item', { hasText: 'Dogs' }).filter({ hasNotText: 'Duel' }).click();
    await tab('Decks');
    await page.locator('.deck-format').getByLabel('Format').selectOption('duel-commander');
    await tab('Stats');
    await expect(page.locator('.validation')).toContainText('1 issue: 1 banned / illegal');
    await page.getByRole('button', { name: 'Exchange banned cards' }).click();
    await expect(page.locator('.validation')).toContainText('All checks pass');

    // the card search goes by the deck's banlist
    await tab('Search');
    await page.locator('.deck-search').getByRole('combobox', { name: /^Search cards/ }).fill('sol ring');
    const found = page.locator('.deck-search .cr-name');
    await expect(found.filter({ hasText: /^Solemn|Ring/ }).first()).toBeVisible();
    await expect(found.filter({ hasText: /^Sol Ring$/ })).toHaveCount(0);
    await expect(page.locator('.deck-search')).toContainText(`Legal in ${DUEL}`);

    for (const [way, check] of [
      [/^Play vs 1 bot/, async () => { await inDuel(page); await concede(page); await over(page).getByRole('button', { name: 'Back to lobby' }).click(); }],
      [/^Find a match/, async () => { await expect(page.locator('.queue-line')).toContainText('Finding an opponent'); await page.getByRole('button', { name: 'Leave queue' }).click(); }],
      [/^Open a table/, async () => { await expect(page.locator('.room .tt-tags')).toContainText(DUEL); await page.getByRole('button', { name: 'Leave table' }).click(); }],
    ] as [RegExp, () => Promise<void>][]) {
      await page.goto('/decks');
      await page.getByRole('button', { name: phone ? /^Play/ : 'Play this deck' }).first().click();
      dlg = page.getByRole('dialog', { name: /^Play: Dogs/ });
      await dlg.getByRole('button', { name: way }).click();
      await check();
    }
    expect(errs).toEqual([]);
  });
}

test('the lobby turns a Commander deck into a Duel deck, once, and says why some cannot', async ({ browser }) => {
  const { page, errs } = await player(browser, { duel: false });
  for (const [name, leader] of [['Dogs', 'Isamaru, Hound of Konda'], ['Vampires', 'Edgar Markov']]) {
    const dlg = await importDeck(page, DOGS.replace('Isamaru, Hound of Konda', leader!));
    await dlg.getByLabel('Deck name').fill(name!);
    await dlg.locator('.modal-foot, .row').getByRole('button', { name: /^Import/ }).last().click();
  }
  await page.goto('/');
  await pickDuel(page);
  const open = async () => {
    await page.getByRole('button', { name: 'All decks' }).click();
    const dlg = page.getByRole('dialog', { name: `Choose your ${DUEL} deck` });
    await dlg.getByRole('tab', { name: /My decks/ }).click();
    return dlg;
  };
  let dlg = await open();
  await expect(dlg).toContainText(`Make a ${DUEL} version`);
  await shot(page, 'chooser');
  await dlg.getByRole('option', { name: /^Vampires/ }).getByRole('button').click();
  await expect(page.locator('.toast', { hasText: 'Edgar Markov cannot lead' })).toContainText('banned as a commander');
  for (let i = 0; i < 2; i++) {
    await dlg.getByRole('option', { name: /^Dogs Isamaru.*Copy$/ }).getByRole('button').click();
    await expect(dlg).toHaveCount(0);
    await expect(page.locator('.lobby-hero .dh-name')).toHaveText('Dogs (Duel)');
    dlg = await open();
    await expect(dlg.getByRole('option', { name: /^Dogs \(Duel\)/ })).toHaveCount(1);
  }
  expect(errs).toEqual([]);
});

test('a challenge, a rated game from the queue, and where it shows: ladder, tiers, player page', async ({ browser }) => {
  const [a, b] = [await player(browser, { register: true }), await player(browser, { register: true, duel: false })];
  const them = a.page.locator('.player', { hasText: b.name });
  await them.getByRole('button').first().click();
  await them.getByRole('button', { name: 'Challenge' }).click();
  const challenge = b.page.locator('.challenge-in');
  await expect(challenge).toContainText(`${a.name} challenges you to a ${DUEL} game. You would play`);
  await challenge.getByRole('button', { name: 'Accept' }).click();
  for (const p of [a, b]) await inDuel(p.page);
  await concede(b.page);
  for (const p of [a, b]) await over(p.page).getByRole('button', { name: 'Back to lobby' }).click();
  for (const p of [a, b]) {
    const leave = p.page.getByRole('button', { name: 'Leave table' });
    if (await leave.isVisible()) await leave.click();
  }

  await pickDuel(b.page);
  for (const p of [a, b]) {
    await p.page.getByRole('button', { name: 'Find a match' }).click();
    await p.page.getByRole('button', { name: 'Join the queue' }).click();
  }
  for (const p of [a, b]) await inDuel(p.page);
  await concede(b.page);
  await expect(over(a.page)).toContainText('1000 to 1016 (+16)');
  await over(a.page).getByRole('button', { name: 'Back to lobby' }).click();

  const page = a.page;
  await expect(page.locator('.conn-rank')).toHaveText(/1016/);
  await page.goto('/ladder');
  await expect(page.getByRole('heading', { name: `${DUEL} ladder` })).toBeVisible();
  await expect(page.locator('.tbl tr', { hasText: a.name })).toContainText('1016');
  await expect(page.getByRole('button', { name: 'Pods (3 or 4 players)' })).toHaveCount(0);
  await shot(page, 'ladder');
  await formats(page).getByRole('button', { name: 'Commander', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Commander ladder', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Duels (2 players)' }).click();
  await expect(page.locator('.tbl')).not.toContainText(a.name);

  await page.goto('/tiers');
  await expect(page.getByText(/^[1-9]\d* games, \d+ decks$/)).toBeVisible();
  await expect(page.getByLabel('Bracket')).toHaveCount(0);
  await page.goto(`/player/${a.name}`);
  await expect(page.locator('.rank-card')).toHaveCount(1);
  await expect(page.locator('.rank-card')).toContainText('1016');
  await shot(page, 'player');
  await formats(page).getByRole('button', { name: 'Commander', exact: true }).click();
  await expect(page.locator('.rank-card')).toHaveCount(2);
  await expect(page.locator('.rank-cards')).not.toContainText('1016');
  expect([...a.errs, ...b.errs]).toEqual([]);
});

for (const [size, viewport] of Object.entries(SIZES))
  test(`the rules page and card pages, on a ${size}`, async ({ browser }) => {
    const { page, errs } = await player(browser, { viewport, duel: false });
    await page.goto('/formats#duel-commander');
    const rules = page.locator('#duel-commander');
    await expect(rules.getByRole('heading', { name: DUEL, exact: true })).toBeInViewport();
    await expect(rules).toContainText('20 life');
    await expect(rules).toContainText(/announced on .*November.*2026/);
    await shot(page, `rules-${size}`);
    await rules.getByLabel('Filter cards banned in Duel Commander').fill('sol ring');
    await expect(rules.locator('.chip')).toHaveText(['Sol Ring']);
    await noSideScroll(page);
    expect(errs).toEqual([]);
  });

for (const [size, viewport] of Object.entries(SIZES))
  test(`two commanders: only the first one cast can be cast from the command zone, on a ${size}`, async ({ page }) => {
    await mockArt(page);
    await page.setViewportSize(viewport);
    const spot = page.getByRole('group', { name: 'Command zone' });
    const fits = async () => {
      const seat = (await page.locator(size === 'phone' ? '.seat-you' : '.nx-seat-me').boundingBox())!;
      for (const part of await spot.locator('.tile, .cz-cost, .cz-cast, .cz-why, .cz-choose').all()) {
        const b = (await part.boundingBox())!;
        expect(b.y + b.height).toBeLessThanOrEqual(seat.y + seat.height + 1);
        expect(b.x + b.width).toBeLessThanOrEqual(seat.x + seat.width + 1);
      }
    };
    await page.goto('/dev/fixtures?f=priority&board=1&cmdr=ready&partner=1&duel=1');
    await expect(spot).toContainText('Only the first one you cast can be cast from here this game.');
    await fits();
    await shot(page, `two-commanders-${size}`);
    await page.goto('/dev/fixtures?f=priority&board=1&cmdr=ready&partner=1&duel=1&locked=1');
    await expect(spot).toContainText('Your other commander was cast first');
    await expect(spot).not.toContainText('Only the first one');
    await expect(spot.getByRole('button', { name: /^Cast / })).toHaveCount(1);
    await fits();
    await shot(page, `locked-${size}`);
  });
