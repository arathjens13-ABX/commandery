// The lobby on small screens and the online list, in a real browser.
import { expect, test, type Page } from '@playwright/test';
import { decision, mockArt, startPracticeGame, watchErrors } from './helpers';

async function noSideScroll(page: Page) {
  const [sw, w] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(sw, 'page does not scroll sideways').toBeLessThanOrEqual(w);
}

/** The element at the button's center is the button itself (nothing is drawn on top of it). */
async function reachable(page: Page, name: RegExp) {
  const b = page.getByRole('button', { name }).first();
  await b.scrollIntoViewIfNeeded();
  await expect(b).toBeVisible();
  const hit = await b.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top && (top === el || el.contains(top));
  });
  expect(hit, `${name} is not covered`).toBe(true);
}

for (const size of [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
]) {
  test(`lobby works at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    await mockArt(page);
    await page.goto('/');
    await expect(page.getByRole('button', { name: /^Play vs \d bots?/ })).toBeVisible();
    await noSideScroll(page);
    for (const name of [/^Play vs \d bots?/, /^Practice options/, /^Find a pod/, /^Host a table/, /^All decks/]) await reachable(page, name);
    await page.getByRole('button', { name: /^Find a pod/ }).click();
    await reachable(page, /^Join the queue/);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /^Join the queue/ })).toHaveCount(0);
    // the deck block is as wide as the page, not squeezed by the side rail
    const bar = (await page.locator('.deck-hero').first().boundingBox())!;
    expect(bar.width).toBeGreaterThan(size.width * 0.8);
    await expect(page.getByRole('button', { name: /^Pages/ })).toBeVisible();
    await page.screenshot({ path: `e2e/test-results/lobby-${size.width}.png` });
    // hosting: the setup dialog and the table room fit too
    await page.getByRole('button', { name: /^Host a table/ }).first().click();
    await reachable(page, /^Open the table/);
    await page.getByRole('button', { name: /^Open the table/ }).click();
    await reachable(page, /^I am ready/);
    await noSideScroll(page);
    await page.screenshot({ path: `e2e/test-results/room-${size.width}.png` });
  });
}

test('a player seated at a table shows as "At a table"', async ({ browser }) => {
  const a = await browser.newPage();
  const b = await browser.newPage();
  await mockArt(a);
  await mockArt(b);
  await a.goto('/');
  await b.goto('/');
  await a.getByRole('button', { name: /^Host a table/ }).first().click();
  await a.getByRole('button', { name: /^Open the table/ }).click();
  await expect(a.getByRole('button', { name: /^I am ready/ })).toBeVisible();
  const host = (await a.locator('.plate-me .plate-name').first().innerText()).replace(/\s*(HOST|YOU).*$/s, '').trim();
  await expect(b.locator('.player', { hasText: host })).toContainText('At a table');
  await a.close();
  await b.close();
});

test('on a very wide window everything lines up in the middle, with the art beside the name', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1200 });
  await mockArt(page);
  await page.goto('/');
  await expect(page.locator('.dh-aside .curve')).toBeVisible();
  const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!;
  const [brand, art, name, tile, main] = [await box('.brand'), await box('.dh-arts'), await box('.dh-name'), await box('.ds-tile'), await box('.lobby-main')];
  for (const b of [art, tile, main]) expect(Math.abs(b.x - brand.x)).toBeLessThan(2);
  expect(name.x - (art.x + art.width)).toBeLessThan(80);
  const curve = await box('.dh-aside');
  const rail = await box('.rail');
  expect(Math.abs(curve.x + curve.width - (rail.x + rail.width))).toBeLessThan(2);
  expect(curve.x + curve.width).toBeLessThan(2560 - 300);
  await noSideScroll(page);
});

test('the page menu never cuts off a page name', async ({ page }) => {
  await mockArt(page);
  await page.goto('/');
  for (const width of [1161, 1160, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const cut = await page.locator('.navbar nav').evaluateAll((els) => els.some((e) => e.scrollWidth > e.clientWidth));
    expect(cut, `at ${width}px`).toBe(false);
  }
});

test('first visit: pick a starter deck, star a deck, and the star survives a reload and playing the deck', async ({ page }) => {
  await mockArt(page);
  const errs = watchErrors(page);
  await page.goto('/');
  await page.getByRole('region', { name: 'Good decks to start with' }).getByRole('button', { name: /Grave Danger/ }).click();
  await expect(page.locator('.dh-name')).toHaveText('Grave Danger');
  const names = page.locator('.ds-name');
  await expect(names.first()).not.toHaveText('Grave Danger');
  const star = page.getByRole('button', { name: 'Keep Grave Danger first' });
  await star.press('Enter');
  await expect(names.first()).toHaveText('Grave Danger');
  await expect(star).toBeFocused();
  await page.reload();
  await expect(names.first()).toHaveText('Grave Danger');
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  // hosting saves the deck to yours; it keeps its place
  await page.getByRole('button', { name: /^Host a table/ }).first().click();
  await page.getByRole('button', { name: /^Open the table/ }).click();
  await expect(page.locator('.plate-me')).toBeVisible();
  await expect(names.first()).toHaveText('Grave Danger');
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'false');
  expect(errs).toEqual([]);
});

test('two decks with the same commander get different pictures, and each deck shows its bracket', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await mockArt(page);
  const precons = (await (await page.request.get('/data/precons.json')).json()) as { name: string; commanders: string[]; cards: { name: string; count: number }[] }[];
  const stock = precons.find((p) => p.name === 'Draconic Domination')!;
  const decks = [
    { id: 'a', name: 'Wet Toast', cards: [...stock.cards.slice(1), { name: 'Forest', count: 1 }] },
    { id: 'b', name: 'Draconic Domination', cards: stock.cards },
  ].map((d, i) => ({ ...d, format: 'commander', commanders: stock.commanders, updatedAt: 9 - i }));
  await page.addInitScript((d) => localStorage.setItem('commandery.decks.v1', JSON.stringify(d)), decks);
  await page.goto('/');
  await expect(page.locator('.ds-bracket')).toHaveCount(6);
  // the tests have no card art, so a picture is the first letter of its card
  const letter = (name: string) => page.locator('.ds-tile', { hasText: name }).locator('.portrait-face b');
  await expect(letter('Draconic Domination')).toHaveText('T'); // The Ur-Dragon
  await expect(letter('Wet Toast')).not.toHaveText('T');
});

test('play again: a new game against the same bot, with the same decks and level', async ({ page }) => {
  await mockArt(page);
  const errs = watchErrors(page);
  await page.addInitScript(() => localStorage.getItem('commandery.botLevel') ?? localStorage.setItem('commandery.botLevel', 'easy'));
  await startPracticeGame(page);
  const first = page.url();
  const seat = page.locator('.nx-opps .nx-id-text strong').first();
  const foe = await seat.innerText();
  const concede = page.getByRole('button', { name: 'Concede' }).first();
  if (!(await concede.isVisible())) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await concede.click();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await page.getByRole('dialog', { name: 'Game over' }).getByRole('button', { name: 'Back to lobby' }).click();
  await page.evaluate(() => localStorage.setItem('commandery.botLevel', 'hard'));
  await page.reload();
  // another deck is chosen by now
  await page.locator('.ds-tile:not(.on) .ds-deck').first().click();
  const row = page.getByRole('region', { name: 'Your last games' }).getByRole('listitem').first();
  await expect(row).toContainText('vs 1 easy bot');
  const pictures = await row.locator('.tr-seats').getAttribute('aria-label');
  await row.getByRole('button', { name: 'Play again' }).click();
  await page.waitForURL((u) => /\/game\//.test(u.pathname) && u.href !== first);
  await expect(decision(page)).toContainText(/Keep this hand/, { timeout: 30_000 });
  await expect(seat).toHaveText(foe);
  await decision(page).getByRole('button', { name: /^Keep hand/ }).click();
  if (!(await concede.isVisible())) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await concede.click();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await page.getByRole('dialog', { name: 'Game over' }).getByRole('button', { name: 'Back to lobby' }).click();
  await expect(page.locator('.my-game')).toHaveCount(2);
  await expect(row).toContainText('vs 1 easy bot');
  expect(await row.locator('.tr-seats').getAttribute('aria-label')).toBe(pictures);
  expect(errs).toEqual([]);
});

for (const width of [1440, 390])
  test(`register, log out and sign in from the top of the page at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockArt(page);
    const menu = async () => {
      if (width < 1160 && !(await page.locator('#nav-sheet').isVisible())) await page.getByRole('button', { name: /^Pages/ }).click();
    };
    await page.goto('/');
    const name = `Reg${width}${Date.now() % 1e6}`;
    for (const how of ['Register', 'Log in']) {
      await menu();
      await page.getByRole('button', { name: 'Sign in' }).click();
      const form = page.getByRole('dialog', { name: 'Sign in' });
      await expect(form).toBeInViewport({ ratio: 1 });
      await form.getByLabel('Username').fill(name);
      await form.getByLabel('Password').fill('correct horse battery');
      await form.getByRole('button', { name: how }).click();
      await expect(form).toHaveCount(0);
      if (how === 'Register') await page.getByRole('button', { name: 'I saved it' }).click();
      await menu();
      await expect(page.locator('.conn').first()).toContainText(name);
      await page.getByRole('button', { name: 'Log out' }).click();
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    }
  });

test('the quiet chat grows as people talk, and private messages get their own tab', async ({ browser }) => {
  const open = async () => {
    const p = await (await browser.newContext()).newPage();
    await mockArt(p);
    await p.goto('/');
    await expect(p.locator('.player', { hasText: '(you)' })).toHaveCount(1);
    return p;
  };
  const a = await open();
  const b = await open();
  const nameOf = async (p: Page) => (await p.locator('.player', { hasText: '(you)' }).locator('.grow').innerText()).replace(/\s*\(you\)/, '').trim();
  const [nameA, nameB] = [await nameOf(a), await nameOf(b)];
  const height = async () => (await a.locator('.rail-chat').boundingBox())!.height;
  const quiet = await height();
  await a.getByRole('textbox', { name: /Say hello/ }).fill('anyone up for a game?');
  await a.keyboard.press('Enter');
  await expect(b.locator('.rail-chat')).toContainText('anyone up for a game?');
  await b.locator('.player-btn', { hasText: nameA }).click();
  await b.getByRole('button', { name: 'Message', exact: true }).click();
  await b.getByRole('textbox', { name: `Message ${nameA}` }).fill('me!');
  await b.keyboard.press('Enter');
  await a.getByRole('tab', { name: new RegExp(nameB) }).click();
  await expect(a.locator('.rail-chat')).toContainText('me!');
  for (let i = 0; i < 3; i++) {
    await a.getByRole('textbox', { name: `Message ${nameB}` }).fill(`line ${i}`);
    await a.keyboard.press('Enter');
  }
  await expect(a.locator('.rail-chat')).toContainText('line 2');
  expect(await height()).toBeGreaterThan(quiet);
  await a.context().close();
  await b.context().close();
});
