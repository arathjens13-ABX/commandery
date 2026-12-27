// Decks after a game: look at everyone's list and copy it, from every place a finished game is shown.
import { expect, test, type Page } from './base';
import { cardsLoaded, confirmDialog, decision, mockArt, startPracticeGame, watchErrors } from './helpers';

const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : undefined);
const viewer = (page: Page) => page.getByRole('dialog', { name: 'Decks in this game' });
const noSideScroll = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

async function concede(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: 'Concede' }).first();
  if (!(await button.isVisible())) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await button.click();
  await confirmDialog(page);
}

/** The open window shows a whole deck; close it again. */
async function seesDecks(page: Page): Promise<void> {
  await expect(viewer(page)).toContainText('100 cards');
  await expect(viewer(page).locator('.gd-players button')).toHaveCount(2);
  await viewer(page).getByRole('button', { name: 'Close dialog' }).click();
  await expect(viewer(page)).toHaveCount(0);
}

test('computer: view and copy a deck from the end screen, the lobby, Replays, the ended page and the viewer', async ({ page, browser }) => {
  await mockArt(page);
  const errors = watchErrors(page);
  await startPracticeGame(page);
  const id = page.url().split('/').pop()!;
  await concede(page);
  const over = page.getByRole('dialog', { name: 'Game over' });
  await expect(over).toBeVisible();
  if (process.env.SHOTS) await page.waitForTimeout(600);
  await shot(page, 'decks-end-screen');
  await over.getByRole('button', { name: /^View (?!your).*'s deck$/i }).first().click(); // the winner's: the bot
  await expect(viewer(page).getByRole('button', { name: 'You', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(viewer(page).locator('.dr-name').first()).toBeVisible();
  await expect(viewer(page)).toContainText(/100 cards, bracket \d/);
  await shot(page, 'decks-window');
  const name = await viewer(page).locator('h3').innerText();
  const first = await viewer(page).locator('.deck-row .dr-name').allInnerTexts();
  await viewer(page).getByRole('button', { name: 'Copy to my decks' }).click();
  await expect(viewer(page).getByRole('button', { name: 'Copy to my decks' })).toHaveCount(0); // no second copy
  await expect(viewer(page)).toContainText('In your decks');
  // my own deck is there too, already mine
  await viewer(page).getByRole('button', { name: 'You', exact: true }).click();
  await expect(viewer(page)).toContainText('In your decks');
  await page.keyboard.press('Escape'); // closes only the top window
  await expect(viewer(page)).toHaveCount(0);
  await expect(over).toBeVisible();

  // the copy is a normal deck in the builder, card for card
  await over.getByRole('button', { name: /'s deck$/ }).first().click();
  await viewer(page).getByRole('button', { name: 'Open in deck builder' }).click();
  await page.waitForURL(/\/decks$/);
  await expect(page.locator('.deck-item.on .di-name')).toHaveText(name);
  await expect(page.locator('.deck-item.on')).toContainText('100/100');
  const built = await page.locator('.deck-edit .deck-row .dr-name').allInnerTexts();
  expect(built.sort()).toEqual(first.sort());

  await cardsLoaded(page);
  await page.goto('/');
  const last = page.getByRole('region', { name: 'Your last games' });
  await shot(page, 'decks-lobby');
  await last.getByRole('button', { name: 'View decks' }).click();
  await seesDecks(page);
  await last.getByRole('link', { name: 'All replays' }).click();
  await shot(page, 'decks-replays');
  await page.locator('.my-game').getByRole('button', { name: 'View decks' }).click();
  await seesDecks(page);
  await page.goto(`/game/${id}`);
  await page.getByRole('button', { name: 'View decks' }).click();
  await seesDecks(page);
  await page.getByRole('link', { name: 'Watch the replay' }).click();
  await expect(page.locator('.replay-ctl')).toBeVisible();
  await expect(page.locator('.replay-ctl')).not.toContainText('loading');
  await page.getByLabel('Replay position').press('End');
  await over.getByRole('button', { name: /'s deck$/ }).first().click();
  await seesDecks(page);

  // somebody who was not in the game can watch the replay but gets no decks
  const ctx = await browser.newContext();
  const other = await ctx.newPage();
  await mockArt(other);
  await other.goto(`/game/${id}`);
  await expect(other.getByText('This game has ended')).toBeVisible();
  await expect(other.getByRole('button', { name: 'View decks' })).toHaveCount(0);
  await other.goto(`/replay/${id}`);
  await expect(other.locator('.replay-ctl')).not.toContainText('loading');
  await other.getByLabel('Replay position').press('End');
  await expect(other.getByRole('dialog', { name: 'Game over' })).toBeVisible();
  await expect(other.getByRole('button', { name: /'s deck$/ })).toHaveCount(0);
  await cardsLoaded(other);
  await ctx.close();
  expect(errors).toEqual([]);
});

test('computer: knocked out of a game that goes on, there is no deck to see until it ends', async ({ page }) => {
  await mockArt(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Practice options' }).click();
  await page.getByRole('group', { name: 'Opponents' }).getByRole('button', { name: '2' }).click();
  await page.getByRole('button', { name: /^Play vs 2 (easy |hard )?bots/ }).click();
  await expect(decision(page)).toContainText(/Keep this hand/, { timeout: 30_000 });
  await concede(page);
  await expect(page.getByRole('button', { name: /leave table/i }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /deck/i })).toHaveCount(0);
  // leaving ends it, since only bots are left; the lobby then has the decks
  await page.getByRole('button', { name: /leave table/i }).first().click();
  await page.waitForURL((u) => u.pathname === '/');
  await page.getByRole('region', { name: 'Your last games' }).getByRole('button', { name: 'View decks' }).click();
  await expect(viewer(page).locator('.gd-players button')).toHaveCount(3);
  await expect(viewer(page)).toContainText('100 cards');
});

test('phone: the same window, a tap reads a card, and nothing scrolls sideways', async ({ browser, browserName }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, ...(browserName === 'firefox' ? {} : { isMobile: true }) });
  const page = await ctx.newPage();
  await mockArt(page);
  const errors = watchErrors(page);
  await startPracticeGame(page);
  await concede(page);
  const over = page.getByRole('dialog', { name: 'Game over' });
  await expect(over).toBeVisible();
  if (process.env.SHOTS) await page.waitForTimeout(600);
  await shot(page, 'phone-decks-end-screen');
  await over.getByRole('button', { name: /'s deck$/ }).first().click();
  await expect(viewer(page)).toContainText('100 cards');
  await expect(viewer(page)).toBeInViewport({ ratio: 1 });
  for (const w of [over, viewer(page)]) expect(await w.locator('.modal-body').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await shot(page, 'phone-decks-window');
  if (browserName !== 'firefox') {
    const row = viewer(page).locator('.deck-row').first();
    const card = await row.locator('.dr-name').innerText();
    await expect(row.locator('.mana-cost')).toBeVisible(); // the card's data is in: before that there is nothing to read
    await row.tap();
    const sheet = page.getByRole('dialog', { name: card });
    await sheet.getByRole('button', { name: 'Close', exact: true }).tap(); // on top of the deck, not behind it
    await expect(sheet).toHaveCount(0);
  }
  await viewer(page).getByRole('button', { name: 'Copy to my decks' }).click();
  await expect(viewer(page)).toContainText('In your decks');
  await viewer(page).getByRole('button', { name: 'Close dialog' }).click();
  await over.getByRole('button', { name: 'Back to lobby' }).click();
  await page.getByRole('region', { name: 'Your last games' }).scrollIntoViewIfNeeded();
  await noSideScroll(page);
  await shot(page, 'phone-decks-lobby');
  await page.getByRole('link', { name: 'All replays' }).click();
  await expect(page.locator('.my-game').getByRole('button', { name: 'View decks' })).toBeInViewport({ ratio: 1 });
  await noSideScroll(page);
  await shot(page, 'phone-decks-replays');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('three people: the one knocked out first sees the decks only when the whole game is over', async ({ browser }) => {
  const pages: Page[] = [];
  let refuse = true;
  const names: string[] = [];
  for (let i = 0; i < 3; i++) {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await mockArt(page);
    // the first time anybody asks for decks, the request fails
    await page.routeWebSocket(/\/ws$/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((m) => {
        const msg = JSON.parse(String(m));
        if (msg.t !== 'getGameDecks' || !refuse) return server.send(m);
        refuse = false;
        ws.send(JSON.stringify({ t: 'error', rid: msg.rid, code: 'internal', message: 'Internal error.' }));
      });
    });
    await page.goto('/');
    const pick = page.getByRole('region', { name: 'Good decks to start with' }).getByRole('button').nth(i);
    names.push(await pick.locator('strong').innerText());
    await pick.click();
    await expect(page.locator('.dh-name')).toHaveText(names[i]!);
    pages.push(page);
  }
  const [a, b, c] = pages as [Page, Page, Page];
  await a.getByRole('button', { name: /^Host a table/ }).first().click();
  await a.getByRole('button', { name: /^Open the table/ }).click();
  const host = (await a.locator('.plate-me .plate-name').first().innerText()).replace(/\s*(HOST|YOU).*$/s, '').trim();
  for (const p of [b, c]) await p.locator('.table-row').filter({ hasText: host }).getByRole('button', { name: /^Join/ }).click();
  for (const p of pages) {
    const ready = p.getByRole('button', { name: /^I am ready/ });
    await expect(ready.or(p.getByRole('button', { name: /^Not ready yet/ }))).toBeVisible();
    if (await ready.isVisible()) await ready.click();
  }
  await a.getByRole('button', { name: 'Start the game' }).click();
  for (const p of pages) await expect(decision(p)).toBeVisible({ timeout: 30_000 });

  await concede(c);
  await expect(c.getByRole('button', { name: /leave table/i }).first()).toBeVisible();
  await expect(c.getByRole('button', { name: /'s deck$/ })).toHaveCount(0);
  await concede(a);
  for (const p of pages) {
    await expect(p.getByRole('dialog', { name: 'Game over' })).toBeVisible();
    await expect(p.getByRole('button', { name: /'s deck$/ })).toHaveCount(3);
  }
  await c.getByRole('button', { name: `View ${host}'s deck` }).click();
  await expect(viewer(c)).toContainText('The decks could not be loaded');
  await viewer(c).getByRole('button', { name: 'Try again' }).click();
  await expect(viewer(c).locator('h3')).toHaveText(names[0]!);
  await viewer(c).getByRole('button', { name: 'Copy to my decks' }).click();
  await expect(viewer(c)).toContainText('In your decks');
  await shot(c, 'decks-three-people');
  await viewer(c).getByRole('button', { name: 'Close dialog' }).click();
  // a copy does not swap the deck chosen for the next game
  await c.getByRole('button', { name: 'Back to lobby' }).first().click();
  await expect(c.locator('.dh-name')).toHaveText(names[2]!);
  for (const p of pages) await p.context().close();
});
