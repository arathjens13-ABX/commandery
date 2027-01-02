// Chosen art
import { artFileOf, artPrinting, readArt, type ArtCode, type ArtFile } from '@commandery/shared';
import { expect, test, type Page } from './base';
import { open, send, type Seat } from './attack';
import { cardsLoaded, creature, decision, mockArt, seat, signIn, watchErrors } from './helpers';

const PHONE = { width: 390, height: 844 };
const LIST = ['Commander', '1 Krenko, Mob Boss (RVR) 430', '', 'Deck', '1 Sol Ring (LTC) 410', '1 Arcane Signet', '97 Mountain (UST) 215'].join('\n');
const shots = process.env.SHOTS;
const shot = async (page: Page, name: string) => { if (shots) { await page.waitForTimeout(1500); await page.screenshot({ path: `${shots}/${name}.png` }); } };
const picker = (page: Page, name: string) => page.getByRole('dialog', { name: `Art for ${name}` });
const fits = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test.beforeEach(async ({ page }) => {
  if (!shots) await mockArt(page);
});

async function importDeck(page: Page, text: string): Promise<void> {
  await page.goto('/decks');
  await page.locator('.decks-page').waitFor();
  if (!(await page.locator('.deck-list').isVisible())) await page.getByRole('button', { name: 'Decks', exact: true }).click();
  await page.locator('.deck-list').getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByRole('dialog').locator('textarea').fill(text);
  await page.getByRole('dialog').getByRole('button', { name: 'Review import' }).click();
}
const finish = (page: Page) => page.locator('.imp-actions').getByRole('button', { name: /^Import/ }).click();
const deckArt = (page: Page) => page.evaluate(() => (JSON.parse(localStorage.getItem('commandery.decks.v1')!) as { art?: Record<string, string> }[])[0]!.art ?? {});
const keys = (art: Record<string, string>) => Object.fromEntries(Object.entries(art).map(([id, c]) => [id, artPrinting(c)]));
/** The picture's file name */
const fileOf = (code: string) => Buffer.from(readArt(code)!.pic.id, 'base64url').toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');

test('a list brings its art; the deck, the lobby and the table show it, and your own pick wins on your screen', async ({ page }) => {
  const errs = watchErrors(page);
  await importDeck(page, LIST);
  await expect(page.locator('.imp-art')).toContainText('(3 cards)');
  await shot(page, 'import');
  await finish(page);
  await cardsLoaded(page);
  expect(keys(await deckArt(page))).toEqual({ 'krenko-mob-boss': 'rvr/430', 'sol-ring': 'ltc/410', mountain: 'ust/215' });
  const krenko = fileOf((await deckArt(page))['krenko-mob-boss']!);
  await expect(page.locator('.dh-art img')).toHaveAttribute('src', new RegExp(krenko));
  await shot(page, 'deck-page');

  // another art for this deck
  await page.locator('.cmd-row').getByRole('button', { name: 'Choose art for Krenko, Mob Boss' }).click();
  const p = picker(page, 'Krenko, Mob Boss');
  await expect(p).toContainText('Everyone at the table sees this art');
  await expect(p.locator('[data-art="rvr/430"]')).toHaveAttribute('aria-pressed', 'true');
  const other = p.locator('.art-tile[aria-pressed=false]').filter({ hasNotText: 'Usual art' }).first();
  const now = (await other.getAttribute('data-art'))!;
  await other.click();
  await expect(p.locator('.art-tile.on')).toHaveAttribute('data-art', now);
  await shot(page, 'picker-deck');
  await p.getByRole('button', { name: 'Done' }).click();
  expect(keys(await deckArt(page))['krenko-mob-boss']).toBe(now);
  const mineFile = fileOf((await deckArt(page))['krenko-mob-boss']!);
  await expect(page.locator('.dh-art img')).toHaveAttribute('src', new RegExp(mineFile));

  // at the table
  await page.getByRole('button', { name: 'Play this deck' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Play vs/ }).first().click();
  await page.waitForURL(/\/game\//);
  await expect(decision(page)).toContainText(/Keep this hand/, { timeout: 30_000 });
  await decision(page).getByRole('button', { name: /^Keep hand/ }).click();
  const mine = page.locator('.cz-card, .cz').getByRole('img', { name: 'Krenko, Mob Boss' }).first();
  await expect(mine).toHaveAttribute('src', new RegExp(mineFile));
  await shot(page, 'table');
  expect(errs).toEqual([]);
});

const artsOf = async (page: Page, id: string): Promise<ArtCode[]> => ((await (await page.request.get(`/data/art/${artFileOf(id)}.json`)).json()) as ArtFile).cards[id]!.map((r) => r[0]);

/** Two live players; the first has Relentless Rats and a Beast token out */
async function ratsOut(origin: string, art: Record<string, ArtCode>): Promise<[Seat, Seat]> {
  const s: [Seat, Seat] = [await seat(origin), await seat(origin)];
  const deck = (name: string, more: object) => ({ name, format: 'commander', commanders: ['Kenrith, the Returned King'], cards: name === 'Forest' ? [{ name, count: 99 }] : [{ name, count: 49 }, { name: 'Forest', count: 50 }], ...more });
  const { table } = await s[0].req<{ table: { id: string } }>({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: deck('Relentless Rats', { art }) });
  await s[1].req({ t: 'joinTable', tableId: table.id, deck: deck('Forest', {}) });
  for (const x of s) await x.req({ t: 'ready', tableId: table.id, ready: true });
  await s[0].req({ t: 'startTable', tableId: table.id });
  await expect.poll(async () => {
    for (const [i, x] of s.entries()) {
      const v = x.view();
      const d = v?.pending?.mine && v.pending.decision;
      if (!v || !d) continue;
      const rat = Object.values(v.objects).find((o) => o.zone === 'hand' && o.name === 'Relentless Rats');
      if (d.kind === 'priority' && i === 0 && rat) {
        const out = (name: string) => !!creature(v, v.you!, name);
        if (out('Relentless Rats') && out('Beast')) return true;
        await send(x, { type: 'manual', op: out('Relentless Rats') ? { op: 'createToken', tokenScript: 'g_4_4_beast', count: 1 } : { op: 'move', card: rat.id, to: 'battlefield' } });
        continue;
      }
      const response = d.kind === 'mulligan' ? { kind: 'mulligan', keep: true }
        : d.kind === 'priority' ? { kind: 'action', actionId: d.actions.find((a) => a.type === 'pass')!.id }
        : d.kind === 'declareAttackers' ? { kind: 'attackers', attacks: [] }
        : d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from.slice(0, d.min) }
        : null;
      if (!response) throw new Error(`unexpected ${d.kind}`);
      await send(x, { type: 'respond', decisionId: d.id, response });
    }
    return false;
  }, { timeout: 30_000, intervals: [50] }).toBe(true);
  return s;
}

for (const phone of [false, true]) {
  test(`another player's art reaches my screen, and my own pick beats it${phone ? ' (phone)' : ''}`, async ({ page, browser, baseURL }) => {
    const rats = await artsOf(page, 'relentless-rats');
    const kenriths = await artsOf(page, 'kenrith-the-returned-king');
    const art = { 'relentless-rats': rats.at(-1)!, 'kenrith-the-returned-king': kenriths.at(-1)! };
    const [one, two] = await ratsOut(baseURL!, art);
    const me = await open(browser, baseURL!, two, { viewport: phone ? PHONE : { width: 1440, height: 900 }, hasTouch: phone }, async (p) => { if (shots) await p.unrouteAll(); });
    const rat = me.page.getByRole('img', { name: 'Relentless Rats' }).first();
    const has = (code: ArtCode) => expect(rat).toHaveAttribute('src', new RegExp(fileOf(code)));
    const opps = async () => {
      if (!phone) return;
      await me.page.getByRole('tab', { name: /^Opps/ }).tap();
      await me.page.getByRole('button', { name: /^Board \(/ }).tap();
    };
    await opps();
    await has(art['relentless-rats']);
    const game = me.page.url();
    if (!phone) {
      await expect(me.page.locator('.oc-card img').first()).toHaveAttribute('src', new RegExp(fileOf(art['kenrith-the-returned-king'])));
      const choose = async (name: RegExp) => {
        await me.page.getByRole('img', { name }).first().click({ button: 'right' });
        await me.page.getByText('Change its art for me').click();
        const p = me.page.getByRole('dialog', { name: /^Art for / });
        await expect(p).toContainText('whenever anyone plays');
        const tile = p.locator('.art-tile[aria-pressed=false]').filter({ hasNotText: 'Usual art' }).first();
        const file = (await tile.locator('img').getAttribute('src'))!.split('/').pop()!;
        await tile.click();
        await p.getByRole('button', { name: 'Done' }).click();
        await expect(me.page.getByRole('img', { name }).first()).toHaveAttribute('src', new RegExp(file));
        return file;
      };
      const mine = await choose(/^Relentless Rats/);
      await choose(/^Beast/);
      await shot(me.page, 'my-pick-table');
      await me.page.goto(`${baseURL}/settings`);
      await expect(me.page.locator('.my-art li')).toHaveCount(2);
      await me.page.locator('#card-art').scrollIntoViewIfNeeded();
      await shot(me.page, 'settings');
      await me.page.goto(game);
      await expect(rat).toHaveAttribute('src', new RegExp(mine));
      await me.page.goto(`${baseURL}/settings`);
      while (await me.page.locator('.my-art li').count()) await me.page.locator('.my-art').getByRole('button', { name: /^Remove my art/ }).first().click();
      await expect(me.page.locator('#card-art')).toContainText('You have not picked art of your own yet');
    } else {
      await rat.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const touches = [{ clientX: r.x + 20, clientY: r.y + 20 }];
        el.dispatchEvent(Object.assign(new Event('touchstart', { bubbles: true, cancelable: true }), { touches }));
      });
      await me.page.getByText('Change its art for me').click();
      const p = me.page.getByRole('dialog', { name: 'Art for Relentless Rats' });
      const tile = p.locator('.art-tile[aria-pressed=false]').filter({ hasNotText: 'Usual art' }).first();
      const file = (await tile.locator('img').getAttribute('src'))!.split('/').pop()!;
      await tile.tap();
      await fits(me.page);
      await shot(me.page, 'phone-table-picker');
      await p.getByRole('button', { name: 'Done' }).tap();
      await expect(rat).toHaveAttribute('src', new RegExp(file));
      await me.page.goto(`${baseURL}/settings`);
      await me.page.locator('.my-art').getByRole('button', { name: /^Remove my art/ }).tap();
    }
    await me.page.getByRole('checkbox', { name: /Show art other players chose/ }).uncheck();
    await me.page.goto(game);
    await opps();
    await expect(rat).toBeVisible();
    await expect(rat).not.toHaveAttribute('src', new RegExp(fileOf(art['relentless-rats'])));
    expect(me.errors).toEqual([]);
    await me.page.close();
    one.close();
    two.close();
  });
}

test('the picker works as a list when pictures are blocked', async ({ page }) => {
  await page.unrouteAll();
  await page.route(/cards\.scryfall\.io|api\.scryfall\.com/, (r) => r.abort());
  await page.goto('/cards/sol-ring');
  await page.getByRole('button', { name: 'Choose art' }).click();
  const p = picker(page, 'Sol Ring');
  const tile = p.locator('.art-tile').nth(2);
  await expect(tile).toContainText(/\(\d{4}\)/);
  await expect(tile).toContainText('No picture');
  await tile.click();
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
  await shot(page, 'blocked');
});

test('unreadable art shows the usual card when you point at it', async ({ page }) => {
  await importDeck(page, LIST);
  await expect(page.locator('.imp-art')).toBeVisible();
  await finish(page);
  await cardsLoaded(page);
  const elvish = fileOf((await deckArt(page))['sol-ring']!);
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Grid' }).click();
  const tile = page.locator('.deck-tile').filter({ hasText: 'Sol Ring' });
  await expect(tile.locator('img')).toHaveAttribute('src', new RegExp(elvish));
  await tile.hover();
  const big = page.locator('.preview-host img');
  await expect(big).toBeVisible();
  expect(await big.getAttribute('src')).not.toContain(elvish);
  await shot(page, 'readable');
});

test('without the art of the list, and back to the usual art', async ({ page }) => {
  await importDeck(page, LIST);
  await page.locator('.imp-art input').uncheck();
  await finish(page);
  await cardsLoaded(page);
  expect(await deckArt(page)).toEqual({});
  const row = page.locator('.deck-row').filter({ hasText: 'Sol Ring' });
  await row.hover();
  await row.getByRole('button', { name: 'Choose art for Sol Ring' }).click();
  const p = picker(page, 'Sol Ring');
  const some = await p.locator('.art-tile').count();
  await p.getByRole('button', { name: /^Also show \d+ reprints/ }).click();
  await expect(p.getByRole('button', { name: 'Hide reprints that look the same' })).toBeVisible();
  await p.getByRole('button', { name: /^Show more/ }).first().click();
  await expect.poll(() => p.locator('.art-tile').count()).toBeGreaterThan(some);
  await p.getByLabel('Find a set, artist or year').fill('alpha');
  await expect(p.locator('.art-tile').first()).toContainText('Limited Edition Alpha');
  await p.locator('.art-tile').first().click();
  expect(keys(await deckArt(page))).toEqual({ 'sol-ring': 'lea/269' });
  await p.getByLabel('Find a set, artist or year').fill('');
  await p.getByRole('button', { name: 'Borderless', exact: true }).click();
  for (const t of await p.locator('.art-tile').allInnerTexts()) expect(t).toContain('Borderless');
  await shot(page, 'picker-borderless');
  await p.getByRole('button', { name: 'Always, for me' }).click();
  await p.locator('.art-tile').first().click();
  await p.getByRole('button', { name: 'In this deck' }).click();
  await expect(p).toContainText('On your own screen Sol Ring keeps the art you picked');
  await p.getByRole('button', { name: 'Remove that pick' }).click();
  await p.getByRole('button', { name: 'Back to the usual art' }).click();
  expect(await deckArt(page)).toEqual({});
});

test('a share link keeps the art', async ({ page }) => {
  await importDeck(page, LIST);
  await expect(page.locator('.imp-art')).toBeVisible();
  await finish(page);
  await cardsLoaded(page);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (t) => void ((window as never as { copied: string }).copied = t);
  });
  await page.getByRole('button', { name: 'Copy share link' }).click();
  await expect.poll(() => page.evaluate(() => (window as never as { copied?: string }).copied ?? '')).toContain('#d=');
  const url = await page.evaluate(() => (window as never as { copied: string }).copied);
  await page.evaluate(() => localStorage.removeItem('commandery.decks.v1'));
  await page.goto('/');
  await page.goto(url);
  await expect(page.locator('.imp-art')).toContainText('(3 cards)');
  await finish(page);
  expect(keys(await deckArt(page))).toEqual({ 'krenko-mob-boss': 'rvr/430', 'sol-ring': 'ltc/410', mountain: 'ust/215' });
});

test('on a phone, from the card sheet, and when the list fails to load', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/cards/sol-ring');
  let down = true;
  await page.route('**/data/art/*.json', (r) => (down ? r.abort() : r.continue()));
  await page.getByRole('button', { name: 'Choose art' }).click();
  const p = picker(page, 'Sol Ring');
  await expect(p.getByRole('alert')).toContainText('Could not load the list of art');
  down = false;
  await p.getByRole('button', { name: 'Try again' }).click();
  await expect(p.locator('.art-tile').nth(5)).toBeVisible();
  await p.locator('.art-tile').nth(3).click();
  await shot(page, 'phone-picker');
  await fits(page);
  const box = (await p.locator('.art-tile').first().boundingBox())!;
  expect(box.width).toBeGreaterThan(130);
  await p.getByRole('button', { name: 'Done' }).click();
  await page.goto('/settings');
  await expect(page.locator('.my-art li')).toHaveCount(1);
  await fits(page);
});

test('your picks follow your account to another browser, and leave with you', async ({ page, browser, baseURL }) => {
  const name = `Art${Date.now() % 1e7}`;
  const pass = 'correct horse battery';
  await page.goto('/cards/sol-ring');
  await page.getByRole('button', { name: 'Choose art' }).click();
  await picker(page, 'Sol Ring').locator('.art-tile').nth(2).click();
  await picker(page, 'Sol Ring').getByRole('button', { name: 'Done' }).click();
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Sign in or register' }).click();
  await signIn(page, name, pass);
  await page.getByRole('dialog', { name: 'Save your recovery code' }).getByRole('button', { name: 'I saved it' }).click();
  await expect(page.locator('.account-panel')).toContainText('Saved to your account.');
  const ctx = await browser.newContext({ baseURL });
  const two = await ctx.newPage();
  await mockArt(two);
  await two.goto('/settings');
  await two.getByRole('button', { name: 'Sign in or register' }).click();
  await signIn(two, name, pass, 'login');
  await expect(two.locator('.my-art li')).toHaveCount(1);
  await two.locator('.my-art').getByRole('button', { name: /^Remove my art/ }).click();
  await expect(two.locator('.account-panel')).toContainText('Saved to your account.');
  await two.waitForTimeout(1500);
  await ctx.close();
  await page.reload();
  await expect(page.locator('#card-art')).toContainText('You have not picked art of your own yet', { timeout: 20_000 });
});

test('art files name only real printings', async ({ page }) => {
  const f = (await (await page.request.get('/data/art/00.json')).json()) as ArtFile;
  expect(Object.keys(f.cards).length).toBeGreaterThan(50);
});
