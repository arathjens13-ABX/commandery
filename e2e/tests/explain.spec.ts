// The explainers: hover, keyboard and tap, in every place a format or another word of this site shows, on a computer and a phone.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { cardsLoaded, decision, mockArt, startPracticeGame, watchErrors } from './helpers';

const bubble = (page: Page) => page.locator('.explain-pop');
const formats = (page: Page) => page.getByRole('group', { name: 'Format' });
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};
async function inView(page: Page): Promise<void> {
  const b = (await bubble(page).boundingBox())!;
  const v = page.viewportSize()!;
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(v.width);
  expect(b.y + b.height).toBeLessThanOrEqual(v.height);
}
const away = (page: Page) => page.mouse.move(2, page.viewportSize()!.height - 2);
/** Points at something, reads the text, and leaves again. */
async function says(page: Page, what: Locator, text: RegExp | string): Promise<void> {
  await what.scrollIntoViewIfNeeded();
  await what.hover();
  await expect(bubble(page)).toContainText(text);
  await inView(page);
  await away(page);
  await expect(bubble(page)).toHaveCount(0);
}
async function lobby(page: Page): Promise<string[]> {
  const errs = watchErrors(page);
  await mockArt(page);
  await page.goto('/');
  await cardsLoaded(page);
  return errs;
}

test('lobby: hover, click and keyboard', async ({ page }) => {
  const errs = await lobby(page);
  const f = formats(page);
  await says(page, f.getByRole('button', { name: 'Commander', exact: true }), /legendary creature.*40 life.*21 combat damage/);
  await says(page, f.getByRole('button', { name: 'Duel Commander' }), /20 life/);
  await says(page, f.getByRole('button', { name: 'Brawl' }), /MTG Arena.*25 life/);
  await says(page, f.getByRole('button', { name: 'Oathbreaker' }), /signature spell.*60-card/);
  await f.getByRole('button', { name: 'Duel Commander' }).hover();
  await expect(bubble(page)).toBeVisible();
  await shot(page, 'lobby-hover');

  // it covers the buttons below, but does not get in the way of them
  await page.getByRole('button', { name: 'Practice options' }).click();
  await expect(page.getByRole('group', { name: 'Practice options' })).toBeVisible();
  await expect(bubble(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  // choosing a format puts it away and it stays away
  const brawl = f.getByRole('button', { name: 'Brawl' });
  await brawl.click();
  await expect(brawl).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(600);
  await expect(bubble(page)).toHaveCount(0);
  await f.getByRole('button', { name: 'Commander', exact: true }).click();

  // keyboard: Tab shows it, screen readers get it, Escape closes it
  await page.keyboard.press('Tab');
  await expect(bubble(page)).toContainText('Duel Commander');
  await expect(f.getByRole('button', { name: 'Duel Commander' })).toHaveAccessibleDescription(/20 life/);
  await page.keyboard.press('Escape');
  await expect(bubble(page)).toHaveCount(0);

  // the "?" stays open until it is closed, and its link can be reached
  const q = page.getByRole('button', { name: 'What do these mean?' }).first();
  await q.focus();
  await page.keyboard.press('Enter');
  for (const name of ['Commander', 'Duel Commander', 'Brawl', 'Oathbreaker']) await expect(bubble(page).locator('b').getByText(name, { exact: true })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(bubble(page).getByRole('link', { name: 'Read more' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/formats$/);
  await expect(bubble(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Words you meet in a game' })).toBeAttached();
  expect(errs).toEqual([]);
});

test('the ways to play, a table and the lists', async ({ page, browser }) => {
  const errs = await lobby(page);
  await says(page, page.locator('.lobby-hero .dh-stats').getByRole('button', { name: /Bracket/ }), /Bracket [1-5]: /);
  await page.getByRole('button', { name: 'Practice options' }).click();
  const box = page.getByRole('group', { name: 'Practice options' });
  await says(page, box.getByRole('button', { name: 'Difficulty' }), 'Hard');
  await says(page, box.getByRole('button', { name: 'Variant' }), 'Extra rules');
  await says(page, box.getByRole('button', { name: 'Archenemy' }), '60 life');
  await says(page, box.getByRole('button', { name: 'Planechase' }), 'planar die');
  // reading a text by click leaves the panel open, also when Escape closes the text
  await box.getByRole('button', { name: 'Variant' }).click();
  await bubble(page).click();
  await expect(bubble(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bubble(page)).toHaveCount(0);
  await expect(box).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);

  await says(page, page.getByRole('button', { name: 'Find a pod' }), 'group of players');
  await page.getByRole('button', { name: 'Find a pod' }).click();
  const pod = page.getByRole('group', { name: 'Find a pod' });
  await says(page, pod.getByRole('button', { name: 'Bracket' }), 'rough power level');
  await says(page, pod.getByRole('button', { name: '4', exact: true }).last(), 'Bracket 4: Optimized');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Host a table' }).first().click();
  const form = page.getByRole('dialog', { name: 'Set up a table' });
  // the window opened under a resting pointer: nothing pops up by itself
  await page.waitForTimeout(600);
  await expect(bubble(page)).toHaveCount(0);
  await says(page, form.getByLabel('Format'), '40 life');
  await form.getByRole('button', { name: 'What do these mean?' }).click();
  await expect(bubble(page)).toContainText('Oathbreaker');
  await expect(bubble(page).getByRole('link')).toHaveCount(0); // it would throw the form away
  await shot(page, 'host-form');
  await page.keyboard.press('Escape');
  await expect(bubble(page)).toHaveCount(0);
  await expect(form).toBeVisible();
  const rated = form.getByRole('checkbox', { name: /Rated game/ });
  const was = await rated.isChecked();
  await form.getByRole('button', { name: /What does Rated game mean/ }).click();
  await expect(bubble(page)).toContainText('raises your rating');
  expect(await rated.isChecked()).toBe(was);
  await page.keyboard.press('Escape');
  await form.getByRole('group', { name: 'Variant' }).getByRole('button', { name: 'Planechase' }).click();
  await form.getByRole('button', { name: 'Open the table' }).click();
  const tags = page.locator('.room .tt-tags');
  await says(page, tags.getByRole('button', { name: 'Commander' }), '40 life');
  await says(page, tags.getByRole('button', { name: 'Any bracket' }), 'every power level');
  await says(page, tags.getByRole('button', { name: 'Casual' }), 'does not change');
  await says(page, tags.getByRole('button', { name: 'Planechase' }), 'planar die');

  // the open list and the invite window, seen by somebody else
  const other = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const p2 = await other.newPage();
    const errs2 = await lobby(p2);
    const row = p2.locator('.table-row').first();
    for (const [name, text] of [['Commander', '40 life'], ['Any bracket', 'every power level'], ['Casual', 'does not change'], ['Planechase', 'planar die']] as const) await says(p2, row.getByRole('button', { name }), text);
    const link = await page.locator('.invite-url').innerText();
    await p2.goto(new URL(link).pathname);
    const invite = p2.getByRole('dialog', { name: /invited/ });
    await says(p2, invite.getByRole('button', { name: 'Commander', exact: true }), '40 life');
    await says(p2, invite.getByRole('button', { name: 'Planechase' }), 'planar die');
    expect(errs2).toEqual([]);
  } finally {
    await other.close();
  }
  expect(errs).toEqual([]);
});

test('decks, ladder, tiers and settings', async ({ page }) => {
  const errs = await lobby(page);
  await page.goto('/ladder');
  await says(page, formats(page).getByRole('button', { name: 'Brawl' }), '25 life');
  await says(page, page.getByRole('button', { name: 'Rank', exact: true }), 'rating gives you a rank');
  await says(page, page.getByRole('button', { name: 'Rating', exact: true }), 'starts at 1000');
  await says(page, page.getByRole('button', { name: /^Season/ }), 'three months');
  await page.goto('/tiers');
  await says(page, formats(page).getByRole('button', { name: 'Oathbreaker' }), '60-card');
  await says(page, page.getByRole('button', { name: /What does Tiers mean/ }), 'S (best) to D');
  await says(page, page.getByRole('button', { name: /What does Brackets mean/ }), 'rough power level');
  await says(page, page.getByRole('button', { name: /What does Versus expected mean/ }), 'plain chance');
  await page.goto('/settings');
  await says(page, page.getByRole('button', { name: /What does Auto-pass mean/ }), 'passes for you');
  await says(page, page.getByRole('button', { name: /What does Auto-pay mean/ }), 'which lands to tap');
  await says(page, page.getByRole('button', { name: 'Upkeep', exact: true }), 'start of the turn');
  await page.goto('/decks');
  await page.getByRole('button', { name: /^New/ }).first().click();
  const ok = page.getByRole('dialog').getByRole('button', { name: /OK|Create|Confirm|Save/ });
  if (await ok.count()) await ok.first().click();
  await says(page, page.locator('.deck-format').getByLabel('Format'), '40 life');
  await page.locator('.deck-format').getByRole('button', { name: 'What do these mean?' }).click();
  await expect(bubble(page)).toContainText('Brawl');
  expect(errs).toEqual([]);
});

test('in a game: steps, stack, priority and the word list', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await startPracticeGame(page);
  await expect(page.locator('.wt-step').first()).toBeVisible();
  await says(page, page.locator('.wt-step', { hasText: 'Main 1' }), /First main phase.*The game stops here|First main phase/);
  await says(page, page.locator('.wt-step', { hasText: 'Upkeep' }), 'start of the turn');
  await says(page, page.getByRole('region', { name: /^Stack/ }).getByRole('button', { name: 'Stack' }), 'resolves first');
  await says(page, page.getByRole('button', { name: /^Commander damage 0/ }).first(), '21 combat damage');
  await says(page, page.getByRole('button', { name: 'Casual', exact: true }), 'All table tools');
  await page.locator('.wt-step', { hasText: 'Attack' }).hover();
  await expect(bubble(page)).toBeVisible();
  await shot(page, 'game-step');
  await away(page);
  const ask = decision(page).getByRole('button', { name: /What does Priority mean/ });
  await expect(ask).toBeVisible({ timeout: 30_000 });
  await ask.click();
  await expect(bubble(page)).toContainText('Your chance to act');
  await expect(bubble(page).getByRole('link')).toHaveCount(0); // nothing in it leads away from a running game
  await page.keyboard.press('Escape');
  await expect(bubble(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Words explained' }).click();
  const words = page.getByRole('dialog', { name: 'Words explained' });
  for (const w of ['Commander tax', 'The stack', 'Declare blockers', 'Monarch', 'Rad counters', 'Stun counter', 'Trample', 'Night']) await expect(words.getByText(w, { exact: true })).toBeAttached();
  await shot(page, 'words');
  await page.keyboard.press('Escape');
  await expect(words).toHaveCount(0);
  expect(errs).toEqual([]);
});

const PLAYER_MARKS = [['counter-RAD', 'one that is not a land, you lose 1 life'], ['counter-poison', '10 poison counters'], ['counter-ENERGY', 'spend on cards'], ['counter-EXPERIENCE', 'whole game'], ['monarch', 'extra card'], ['initiative', 'Undercity'], ['cityBlessing', 'ten permanents'], ['ring', 'first 2 so far'], ['speed', 'max speed'], ['dungeon', 'Tomb of Annihilation']] as const;

test('what sits on a player, a card and the table', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await page.goto('/dev/fixtures?f=priority&marks=1&going=1');
  const me = page.locator('.nx-seat-me');
  for (const [id, text] of PLAYER_MARKS) await says(page, me.locator(`[data-mark="${id}"] button`), text);
  await says(page, page.locator('.pos-opp [data-mark="counter-RAD"] button').first(), 'rad counter');
  await says(page, page.locator('.wt-turn [data-mark="night"] button'), 'two or more spells');
  await says(page, page.locator('.nx-going-head'), 'changing the game');
  await says(page, page.locator('.nx-fx-say', { hasText: 'goaded' }).first(), 'must attack each turn');
  const card = (id: string) => page.locator(`.tile[data-id="${id}"]`);
  for (const [id, term, text] of [
    ['mk1', 'counter-STUN', 'stays tapped'], ['mk1', 'counter-SHIELD', '2 shield counters'], ['mk1', 'keyword-flying', 'flying or reach'], ['mk4', 'keyword-ward', 'Here: Ward 2'], ['mk4', 'suspected', 'cannot block'],
    ['mk2', 'counter-P1P1', 'power by +1'], ['mk2', 'counter-FINALITY', 'exiled instead'], ['mk3', 'counter-SLIME', 'nothing by itself'], ['mk2', 'ring', 'Ring-bearer'], ['mk4', 'sick', 'cannot attack'],
    ['mk3', 'counter-LOYALTY', 'planeswalker'],
  ] as const) await says(page, card(id).locator(`[data-explain="${term}"]`), text);
  await me.locator('[data-mark="counter-RAD"] button').hover();
  await expect(bubble(page)).toBeVisible();
  await shot(page, 'marks-player');
  await card('mk1').locator('[data-explain="counter-STUN"]').hover();
  await expect(bubble(page)).toContainText('Stun');
  await shot(page, 'marks-card');
  expect(errs).toEqual([]);
});

test('phone: marks on a player by tap, on a card in its Inspect window', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  try {
    const page = await ctx.newPage();
    const errs = watchErrors(page);
    await mockArt(page);
    await page.goto('/dev/fixtures?f=priority&marks=1');
    const me = page.locator('.seat-you');
    for (const [id, text] of PLAYER_MARKS) {
      const m = me.locator(`[data-mark="${id}"] button`);
      await m.scrollIntoViewIfNeeded();
      await m.tap();
      await expect(bubble(page)).toContainText(text);
      await inView(page);
      if (id === 'counter-RAD') await shot(page, 'phone-marks');
      await m.tap();
      await expect(bubble(page)).toHaveCount(0);
    }
    await page.locator('.steps [data-mark="night"] button').tap();
    await expect(bubble(page)).toContainText('two or more spells');
    await page.locator('.steps [data-mark="night"] button').tap();
    const bear = page.locator('.tile[data-id="mk1"]');
    await bear.evaluate((e) => e.scrollIntoView({ block: 'center' })); // a scroll closes the menu
    await page.waitForTimeout(300);
    await bear.click({ button: 'right' });
    const menu = (await page.getByRole('menu').evaluate((m) => ({ right: (m as HTMLElement).offsetLeft + (m as HTMLElement).offsetWidth, bottom: (m as HTMLElement).offsetTop + (m as HTMLElement).offsetHeight })));
    expect(menu.right).toBeLessThanOrEqual(390);
    expect(menu.bottom).toBeLessThanOrEqual(844);
    await page.getByRole('menuitem', { name: 'Inspect card' }).dispatchEvent('click');
    const words = page.locator('.inspect-words');
    for (const w of ['Stun counter', 'Shield counter', 'Flying']) await expect(words.getByText(w, { exact: true })).toBeVisible();
    await shot(page, 'phone-inspect');
    const [sw, w] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    expect(sw).toBeLessThanOrEqual(w!);
    expect(errs).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('phone: a tap opens and closes it', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  try {
    const page = await ctx.newPage();
    const errs = await lobby(page);
    // a tap on a format chooses it and nothing covers the page
    await formats(page).getByRole('button', { name: 'Brawl' }).tap();
    await expect(formats(page).getByRole('button', { name: 'Brawl' })).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(500);
    await expect(bubble(page)).toHaveCount(0);
    await formats(page).getByRole('button', { name: 'Commander', exact: true }).tap();
    const q = page.getByRole('button', { name: 'What do these mean?' }).first();
    await q.tap();
    await expect(bubble(page)).toContainText('Oathbreaker');
    await inView(page);
    await shot(page, 'phone-formats');
    await q.tap();
    await expect(bubble(page)).toHaveCount(0);
    await q.tap();
    await expect(bubble(page)).toBeVisible();
    await page.touchscreen.tap(30, 90);
    await expect(bubble(page)).toHaveCount(0);
    const [sw, w] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    expect(sw).toBeLessThanOrEqual(w!);

    await startPracticeGame(page);
    await page.locator('.step-on').tap();
    await expect(bubble(page)).toBeVisible();
    await inView(page);
    await shot(page, 'phone-game');
    await page.locator('.step-on').tap();
    await decision(page).getByRole('button', { name: /What does Priority mean/ }).tap();
    await expect(bubble(page)).toContainText('Your chance to act');
    await inView(page);
    await page.getByRole('button', { name: 'Menu', exact: true }).tap();
    await page.getByRole('button', { name: 'Words explained' }).tap();
    await expect(page.getByRole('dialog', { name: 'Words explained' })).toBeVisible();
    await shot(page, 'phone-words');
    expect(errs).toEqual([]);
  } finally {
    await ctx.close();
  }
});
