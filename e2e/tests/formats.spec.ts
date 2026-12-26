// Brawl and Oathbreaker, every way in: practice, random battle, queue, a hosted table, the open list, an invite link, a challenge, the deck
// builder, a share link and "Play again", on a computer and a phone. Then the ladder, tier, player, card and rules pages, and the command zone.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { cardsLoaded, confirmDialog, decision, mockArt, watchErrors } from './helpers';

const SIZES = { computer: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
const FORMATS = {
  brawl: { name: 'Brawl', life: '25', size: 100, seats: 2, ready: 17, other: 'Reign of Dragons' },
  oathbreaker: { name: 'Oathbreaker', life: '20', size: 60, seats: 4, ready: 10, other: "Freyalise's Elves" },
} as const;
type Format = keyof typeof FORMATS;
const opened: BrowserContext[] = [];
let n = 0;

async function player(browser: Browser, format: Format | null, opts: { viewport?: { width: number; height: number }; register?: boolean } = {}): Promise<{ page: Page; name: string; errs: string[] }> {
  const ctx = await browser.newContext({ viewport: opts.viewport ?? SIZES.computer });
  opened.push(ctx);
  const page = await ctx.newPage();
  const errs = watchErrors(page);
  await mockArt(page);
  let name = '';
  if (opts.register) {
    name = `Fmt${Date.now() % 1e7}${n++}`;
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
  if (format) await pick(page, format);
  return { page, name, errs };
}
test('the format switch fits beside the painting on every screen size', async ({ page }) => {
  await mockArt(page);
  await page.goto('/');
  await cardsLoaded(page);
  for (const width of [1920, 1440, 1181, 1024, 820, 801, 768, 700, 641, 560, 390, 360]) {
    await page.setViewportSize({ width, height: 900 });
    const cut = () => formats(page).evaluate((el) => {
      const room = el.closest('.dh-main')!.getBoundingClientRect().right;
      return [...el.querySelectorAll('button')].filter((b) => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > Math.min(room, el.getBoundingClientRect().right) + 1 || b.clientHeight < 30).map((b) => b.textContent);
    });
    await expect.poll(cut, { message: `cut off at ${width}` }).toEqual([]);
  }
});
test.afterEach(async () => {
  for (const ctx of opened.splice(0)) await ctx.close();
});

const formats = (page: Page) => page.getByRole('group', { name: 'Format' });
async function pick(page: Page, format: Format): Promise<void> {
  const b = formats(page).getByRole('button', { name: FORMATS[format].name, exact: true });
  await b.click();
  await expect(b).toHaveAttribute('aria-pressed', 'true');
}
async function noSideScroll(page: Page): Promise<void> {
  const [sw, w] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(sw, 'page does not scroll sideways').toBeLessThanOrEqual(w!);
}
async function inGame(page: Page, format: Format, players = 2): Promise<void> {
  await page.waitForURL(/\/game\//);
  await expect(decision(page)).toBeVisible({ timeout: 30_000 });
  const seats = page.locator('[data-player]');
  await expect.poll(async () => new Set(await seats.evaluateAll((els) => els.map((e) => e.getAttribute('data-player')))).size).toBe(players);
  await expect(page.locator('.table-root')).toContainText(FORMATS[format].life);
  await expect(page.locator('.table-root')).not.toContainText(/Cmdr dmg|\/21/);
  if (format === 'oathbreaker') await expect(page.getByRole('group', { name: 'Command zone' })).toContainText(/Signature spell/);
}
const over = (page: Page) => page.getByRole('dialog', { name: 'Game over' });
async function concede(page: Page): Promise<void> {
  const b = page.getByRole('button', { name: 'Concede' }).first();
  if (!(await b.isVisible())) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await b.click();
  await confirmDialog(page);
}
async function toLobby(page: Page): Promise<void> {
  // in a pod the others may play on after I concede
  await over(page).or(page.getByRole('button', { name: /Leave( game| table)?$|Back to lobby/ })).first().waitFor();
  if (await over(page).isVisible()) await over(page).getByRole('button', { name: 'Back to lobby' }).click();
  else await page.goto('/');
}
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
const finishImport = (page: Page) => page.getByRole('dialog').locator('.imp-actions').getByRole('button', { name: /^Import/ }).click();
const ELVES = ['Commander', '1 Marwyn, the Nurturer', '', 'Deck', '1 Sol Ring', '1 Llanowar Elves', '97 Forest'].join('\n');
const FIRE = ['Oathbreaker', '1 Chandra, Torch of Defiance', '1 Lightning Bolt', '', 'Deck', '1 Shock', '57 Mountain'].join('\n');

for (const format of Object.keys(FORMATS) as Format[]) {
  const F = FORMATS[format];
  const duel = F.seats === 2;
  for (const [size, viewport] of Object.entries(SIZES)) {
    test(`${F.name}: practice, Play again and random battle, on a ${size}`, async ({ browser }) => {
      const { page, errs } = await player(browser, null, { viewport });
      const name = page.locator('.lobby-hero .dh-name');
      const before = await name.innerText();
      await pick(page, format);
      await expect(page.locator('.lobby-hero .dh-stats')).toContainText(`${F.size} cards`);
      await expect(page.locator('.lobby-hero .dh-stats')).not.toContainText('Bracket');
      await expect(page.getByRole('link', { name: `How ${F.name} works` })).toBeVisible();
      await expect(page.locator('.picks .pick')).toHaveCount(3);
      await noSideScroll(page);
      await shot(page, `${format}-lobby-${size}`);
      await page.getByRole('button', { name: 'Practice options' }).click();
      const options = page.getByRole('group', { name: 'Practice options' });
      await expect(options.getByRole('group', { name: 'Variant' })).toHaveCount(0);
      await expect(options.getByRole('group', { name: 'Opponents' })).toHaveCount(duel ? 0 : 1);
      if (!duel) await options.getByRole('group', { name: 'Opponents' }).getByRole('button', { name: '1', exact: true }).click();
      await page.getByRole('button', { name: /^Play vs 1 bot/ }).click();
      await inGame(page, format);
      await shot(page, `${format}-game-${size}`);
      await concede(page);
      await toLobby(page);
      const last = page.locator('.my-game').first();
      await expect(last).toContainText(F.name);
      if (duel) await expect(name).toHaveText(/\(Brawl\)$/);
      await last.getByRole('button', { name: 'Play again' }).click();
      await inGame(page, format);
      await concede(page);
      await toLobby(page);

      await page.getByRole('button', { name: 'Random battle' }).click();
      await page.getByRole('button', { name: duel ? 'Battle 1 bot' : 'Battle 3 bots', exact: true }).click();
      await inGame(page, format, F.seats);
      await expect(page.locator('.dealt-deck strong')).toBeVisible();
      if (!duel) await shot(page, `${format}-pod-${size}`);
      await concede(page);
      await toLobby(page);
      // the format is remembered, and Commander still has its own deck
      await page.reload();
      await expect(formats(page).getByRole('button', { name: F.name, exact: true })).toHaveAttribute('aria-pressed', 'true');
      await formats(page).getByRole('button', { name: 'Commander', exact: true }).click();
      await expect(name).toHaveText(before);
      expect(errs).toEqual([]);
    });

    test(`${F.name}: the queue and a table, joined from the list and by link, on a ${size}`, { tag: '@chromium' }, async ({ browser }) => {
      // the guest's lobby is set to Commander: the table decides
      const [host, guest] = [await player(browser, format, { viewport }), await player(browser, format, { viewport })];
      const find = duel ? 'Find a match' : 'Find a pod';
      const join = async (page: Page) => {
        await page.getByRole('button', { name: find }).click();
        if (!duel) await page.getByRole('group', { name: 'Players' }).getByRole('button', { name: '2', exact: true }).click();
        await expect(page.getByRole('group', { name: find }).getByRole('group', { name: 'Bracket' })).toHaveCount(0);
        await page.getByRole('button', { name: 'Join the queue' }).click();
      };
      await join(host.page);
      await expect(host.page.locator('.queue-line')).toContainText(duel ? `a ${F.name} game` : '2-player pod');
      await host.page.getByRole('button', { name: duel ? 'Play a bot instead' : 'Play bots instead' }).click();
      await inGame(host.page, format, F.seats);
      await concede(host.page);
      await toLobby(host.page);
      for (const p of [host, guest]) await join(p.page);
      for (const p of [host, guest]) await inGame(p.page, format);
      await concede(guest.page);
      for (const p of [host, guest]) await toLobby(p.page);

      await formats(guest.page).getByRole('button', { name: 'Commander', exact: true }).click();
      await host.page.getByRole('button', { name: 'Host a table' }).first().click();
      const form = host.page.getByRole('dialog', { name: 'Set up a table' });
      await expect(form.getByLabel('Format')).toHaveValue(format);
      for (const gone of ['Bracket', 'Variant']) await expect(form.getByRole('group', { name: gone })).toHaveCount(0);
      const title = `Fmt ${Date.now() % 1e6}`;
      await form.getByLabel('Name').fill(title);
      if (!duel) await form.getByRole('group', { name: 'Seats' }).getByRole('button', { name: '2', exact: true }).click();
      await form.getByRole('button', { name: 'Open the table' }).click();
      const room = (p: Page) => p.locator('.room');
      await expect(room(host.page).locator('.tt-tags')).toContainText(F.name);
      const row = guest.page.locator('.table-row', { hasText: title });
      await guest.page.locator('.hall-filters').getByLabel('Format').selectOption(format);
      await expect(row).toContainText(F.name);
      await row.getByRole('button', { name: 'Join' }).click();
      await expect(room(guest.page)).toBeVisible();
      await guest.page.getByRole('button', { name: 'Leave table' }).click();

      await guest.page.goto(new URL(await host.page.locator('.invite-url').innerText()).pathname);
      const invite = guest.page.getByRole('dialog', { name: "You're invited to a table" });
      await expect(invite.locator('.tt-tags')).toContainText(F.name);
      await noSideScroll(guest.page);
      await invite.getByRole('button', { name: 'Change deck' }).click();
      const chooser = guest.page.getByRole('dialog', { name: `Choose your ${F.name} deck` });
      const ready = chooser.getByRole('tab', { name: /Ready-made/ });
      await expect(ready).toContainText(String(F.ready));
      await ready.click();
      await chooser.getByLabel('Filter decks').fill(F.other);
      await chooser.getByRole('option').first().getByRole('button').click();
      await expect(invite).toContainText(F.other);
      await invite.getByRole('button', { name: 'Take a seat' }).click();
      for (const p of [host, guest]) await p.page.getByRole('button', { name: 'I am ready' }).click();
      await host.page.getByRole('button', { name: 'Start the game' }).click();
      for (const p of [host, guest]) await inGame(p.page, format);
      await concede(guest.page);
      for (const p of [host, guest]) await over(p.page).getByRole('button', { name: 'Rematch' }).click();
      await expect(over(host.page)).toHaveCount(0);
      await inGame(host.page, format);
      await concede(guest.page);
      for (const p of [host, guest]) await toLobby(p.page);
      // a table filled up with bots
      await host.page.getByRole('button', { name: 'Host a table' }).first().click();
      await form.getByRole('button', { name: 'Open the table' }).click();
      await host.page.getByRole('button', { name: 'Fill with bots' }).click();
      await shot(host.page, `${format}-table-${size}`);
      await host.page.getByRole('button', { name: 'Start the game' }).click();
      await inGame(host.page, format, F.seats);
      expect([...host.errs, ...guest.errs]).toEqual([]);
    });
  }

  test(`${F.name}: a challenge, a rated game, and where it shows: ladder, tiers, player page`, { tag: '@chromium' }, async ({ browser }) => {
    const [a, b] = [await player(browser, format, { register: true }), await player(browser, null, { register: true })];
    const them = a.page.locator('.player', { hasText: b.name });
    await them.getByRole('button').first().click();
    await them.getByRole('button', { name: 'Challenge' }).click();
    const challenge = b.page.locator('.challenge-in');
    await expect(challenge).toContainText(`challenges you to a ${duel ? '' : '1-on-1 '}${F.name} game. You would play`);
    await challenge.getByRole('button', { name: 'Accept' }).click();
    for (const p of [a, b]) await inGame(p.page, format);
    await concede(b.page);
    for (const p of [a, b]) await toLobby(p.page);
    for (const p of [a, b]) {
      const leave = p.page.getByRole('button', { name: 'Leave table' });
      if (await leave.isVisible()) await leave.click();
    }
    await pick(b.page, format);
    for (const p of [a, b]) {
      await p.page.getByRole('button', { name: duel ? 'Find a match' : 'Find a pod' }).click();
      if (!duel) await p.page.getByRole('group', { name: 'Players' }).getByRole('button', { name: '2', exact: true }).click();
      await p.page.getByRole('button', { name: 'Join the queue' }).click();
    }
    for (const p of [a, b]) await inGame(p.page, format);
    await concede(b.page);
    await expect(over(a.page)).toContainText('1000 to 1016 (+16)');
    await toLobby(a.page);
    const { page } = a;
    await expect(page.locator('.conn-rank')).toHaveText(/1016/);
    await expect(page.locator('.conn-rank [title]').first()).toHaveAttribute('title', new RegExp(`^${F.name}( duel)? rating 1016`));
    await page.goto('/ladder');
    await expect(page.getByRole('heading', { name: `${F.name} ladder` })).toBeVisible();
    if (!duel) await page.getByRole('button', { name: 'Duels (2 players)' }).click();
    await expect(page.locator('.tbl tr', { hasText: a.name })).toContainText('1016');
    await page.goto('/tiers');
    await expect(page.getByText(/^[1-9]\d* games?, \d+ decks$/)).toBeVisible();
    await expect(page.getByRole('columnheader', { name: duel ? 'Commander' : 'Oathbreaker' })).toBeVisible();
    await page.goto(`/player/${a.name}`);
    await expect(page.locator('.rank-card')).toHaveCount(duel ? 1 : 2);
    await expect(page.locator('.rank-cards')).toContainText('1016');
    await expect(page.getByRole('heading', { name: `Most played ${duel ? 'commanders' : 'Oathbreakers'}` })).toBeVisible();
    await shot(page, `${format}-player`);
    expect([...a.errs, ...b.errs]).toEqual([]);
  });
}

for (const [size, viewport] of Object.entries(SIZES)) {
  const phone = size === 'phone';
  const tabs = (page: Page) => async (t: string) => { if (phone) await page.locator('.deck-tabs').getByRole('button', { name: t }).click(); };
  const waysIn = async (page: Page, format: Format, deck: RegExp) => {
    const F = FORMATS[format];
    for (const [way, check] of [
      [/^Play vs \d bots?/, async () => { await inGame(page, format, F.seats); await concede(page); await toLobby(page); }],
      [/^Find (a match|players)/, async () => { await expect(page.locator('.queue-line')).toContainText('Finding'); await page.getByRole('button', { name: 'Leave queue' }).click(); }],
      [/^Open a table/, async () => { await expect(page.locator('.room .tt-tags')).toContainText(F.name); await page.getByRole('button', { name: 'Leave table' }).click(); }],
    ] as [RegExp, () => Promise<void>][]) {
      await page.goto('/decks');
      await page.getByRole('button', { name: phone ? /^Play/ : 'Play this deck' }).first().click();
      await page.getByRole('dialog', { name: deck }).getByRole('button', { name: way }).click();
      await check();
    }
  };

  test(`the deck builder makes a Brawl version of a deck, on a ${size}`, async ({ browser }) => {
    const { page, errs } = await player(browser, null, { viewport });
    const tab = tabs(page);
    const dlg = await importDeck(page, ELVES);
    await expect(dlg).toContainText('Valid Commander deck');
    await dlg.getByLabel('Deck name').fill('Elves');
    await finishImport(page);
    await tab('Decks');
    await page.getByRole('button', { name: 'Make a Brawl version' }).click();
    await expect(page.locator('.toast', { hasText: 'Made "Elves (Brawl)"' })).toContainText('Sol Ring became Arcane Signet.');
    await expect(page.locator('.deck-item.on').getByRole('img', { name: 'Valid Brawl deck' })).toBeVisible();
    await noSideScroll(page);
    await shot(page, `brawl-decks-${size}`);
    // a planeswalker can lead it, and the search goes by the cards on Arena
    await tab('Search');
    const box = page.locator('.deck-search').getByRole('combobox', { name: /^Search cards/ });
    const row = (name: string) => page.locator('.deck-search .card-row').filter({ has: page.locator('.cr-name', { hasText: new RegExp(`^${name}$`) }) });
    await box.fill('sol ring');
    await expect(page.locator('.deck-search .csearch-status')).toContainText(/cards?/);
    await expect(row('Sol Ring')).toHaveCount(0);
    await box.fill('garruk, unleashed');
    await expect(row('Garruk, Unleashed').getByRole('button', { name: 'Set commander' })).toBeVisible();
    await waysIn(page, 'brawl', /^Play: Elves/);
    // and from the lobby's list of decks
    await page.goto('/');
    await page.getByRole('button', { name: 'All decks' }).click();
    const chooser = page.getByRole('dialog', { name: 'Choose your Brawl deck' });
    await chooser.getByRole('tab', { name: /My decks/ }).click();
    await expect(chooser).toContainText('Make a Brawl version');
    await chooser.getByRole('option', { name: /^Elves Marwyn.*Copy$/ }).getByRole('button').click();
    await expect(chooser).toHaveCount(0);
    await expect(page.locator('.lobby-hero .dh-name')).toHaveText('Elves (Brawl)');
    expect(errs).toEqual([]);
  });

  test(`an Oathbreaker deck: built step by step, imported, and shared, on a ${size}`, async ({ browser }) => {
    const { page, errs } = await player(browser, null, { viewport });
    const tab = tabs(page);
    await page.goto('/decks');
    await tab('Decks');
    await page.locator('.deck-list').getByRole('button', { name: 'New deck' }).click();
    await tab('Decks');
    await page.locator('.deck-format').getByLabel('Format').selectOption('oathbreaker');
    await tab('Search');
    const search = page.locator('.deck-search');
    const box = search.getByRole('combobox', { name: /^Search cards/ });
    const row = (name: string) => search.locator('.card-row').filter({ has: page.locator('.cr-name', { hasText: new RegExp(`^${name}$`) }) });
    await expect(search.locator('.step-banner')).toContainText('Step 1: choose your Oathbreaker.');
    await box.fill('chandra, torch');
    await shot(page, `oathbreaker-step1-${size}`);
    await row('Chandra, Torch of Defiance').getByRole('button', { name: 'Set Oathbreaker' }).click();
    await expect(search.locator('.step-banner')).toContainText('Step 2: choose a signature spell.');
    await box.fill('counterspell');
    await expect(row('Counterspell')).toHaveCount(0); // not in her colors
    await box.fill('lightning bolt');
    await row('Lightning Bolt').getByRole('button', { name: 'Set signature spell' }).click();
    await expect(search.locator('.step-banner')).toHaveCount(0);
    await box.fill('mountain');
    for (let i = 0; i < 5; i++) await row('Mountain').getByRole('button', { name: 'Add 10 Mountain' }).click();
    for (let i = 0; i < 8; i++) await row('Mountain').getByRole('button', { name: 'Add Mountain', exact: true }).click();
    await tab('Deck (');
    await expect(page.locator('.deck-edit')).toContainText('Oathbreaker and signature spell');
    await tab('Stats');
    await expect(page.locator('.validation')).toContainText('All checks pass');
    await expect(page.locator('.validation')).toContainText('60/60');
    await noSideScroll(page);
    await shot(page, `oathbreaker-deck-${size}`);

    // a pasted list says which format it is for
    let dlg = await importDeck(page, FIRE);
    await expect(dlg.getByLabel('Format')).toHaveValue('oathbreaker');
    await expect(dlg).toContainText('Valid Oathbreaker deck');
    await expect(dlg.getByLabel('Oathbreaker', { exact: true })).toHaveValue('Chandra, Torch of Defiance');
    await expect(dlg.getByLabel('Signature spell')).toHaveValue('Lightning Bolt');
    await dlg.getByLabel('Signature spell').selectOption('Shock');
    await expect(dlg).toContainText('Valid Oathbreaker deck');
    await shot(page, `oathbreaker-import-${size}`);
    await dlg.getByLabel('Deck name').fill('Fire');
    await finishImport(page);

    // a share link carries it over
    await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { (window as unknown as { copied: string }).copied = t; } }, configurable: true }); });
    await page.getByRole('button', { name: 'Export' }).first().click();
    await expect(page.getByRole('dialog').getByLabel('Decklist text')).toHaveValue(/^Oathbreaker\n1 Chandra, Torch of Defiance\n1 Shock\n/);
    await page.getByRole('dialog').getByRole('button', { name: 'Copy share link' }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { copied?: string }).copied)).toContain('/decks/import#d=');
    const url = new URL((await page.evaluate(() => (window as unknown as { copied: string }).copied))!);
    const friend = await player(browser, null, { viewport });
    await friend.page.goto(url.pathname + url.hash);
    dlg = friend.page.getByRole('dialog', { name: 'Shared deck' });
    await expect(dlg).toContainText('Valid Oathbreaker deck');
    await finishImport(friend.page);
    await expect(friend.page.locator('.deck-item.on')).toContainText('Chandra, Torch of Defiance + Shock');

    await waysIn(page, 'oathbreaker', /^Play: Fire/);
    expect([...errs, ...friend.errs]).toEqual([]);
  });

  test(`the rules and card pages, on a ${size}`, async ({ browser }) => {
    const { page, errs } = await player(browser, null, { viewport });
    for (const [format, date, banned] of [['brawl', /September.*2026/, 'Oko, Thief of Crowns'], ['oathbreaker', /October.*2024/, 'Sol Ring']] as [Format, RegExp, string][]) {
      const F = FORMATS[format];
      await page.goto(`/formats#${format}`);
      const rules = page.locator(`#${format}`);
      await expect(rules.getByRole('heading', { name: F.name, exact: true })).toBeInViewport();
      await expect(rules).toContainText(`${F.life} life`);
      await expect(rules).toContainText(date);
      await shot(page, `${format}-rules-${size}`);
      await rules.getByLabel(`Filter cards banned in ${F.name}`).fill(banned);
      await expect(rules.locator('.chip')).toHaveText([banned]);
      await noSideScroll(page);
    }
    await page.goto('/cards/chandra-torch-of-defiance');
    for (const [name, text] of [['Commander', /^Legal\s*$/i], ['Brawl', /can be your commander/], ['Oathbreaker', /can be your Oathbreaker/]] as [string, RegExp][])
      await expect(page.locator('.tbl tr').filter({ has: page.getByRole('rowheader', { name, exact: true }) }).locator('td')).toHaveText(text);
    expect(errs).toEqual([]);
  });

  test(`the command zone with an Oathbreaker and its signature spell, on a ${size}`, async ({ page }) => {
    await mockArt(page);
    await page.setViewportSize(viewport);
    const spot = page.getByRole('group', { name: 'Command zone' });
    const fits = async () => {
      const seat = (await page.locator(phone ? '.seat-you' : '.nx-seat-me').boundingBox())!;
      for (const part of await spot.locator('.tile, .cz-cost, .cz-cast, .cz-why, .cz-role').all()) {
        const b = (await part.boundingBox())!;
        expect(b.y + b.height).toBeLessThanOrEqual(seat.y + seat.height + 1);
        expect(b.x + b.width).toBeLessThanOrEqual(seat.x + seat.width + 1);
      }
    };
    await page.goto('/dev/fixtures?f=priority&board=1&oath=waits');
    await expect(spot).toContainText('Waits for Chandra');
    await expect(spot.getByRole('button', { name: 'Cast Lightning Bolt' })).toHaveCount(0);
    await fits();
    await shot(page, `oathbreaker-waits-${size}`);
    await page.goto('/dev/fixtures?f=priority&board=1&oath=ready');
    await expect(spot.getByRole('button', { name: 'Cast Lightning Bolt' })).toBeVisible();
    await expect(spot).toContainText('with +2 tax');
    await fits();
    await shot(page, `oathbreaker-ready-${size}`);
    await page.goto('/dev/fixtures?f=priority&board=1&oath=waits&partner=1');
    await expect(spot.locator('.cz-one')).toHaveCount(4);
    await fits();
    await shot(page, `oathbreaker-partners-${size}`);
  });
}
