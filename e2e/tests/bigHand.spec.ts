// A very large hand: the "Open hand" button, the window, and picking what to keep instead of what to discard.
import { expect, test, type Page } from '@playwright/test';
import { decision, handNames, mockArt, startPracticeGame, untilMyMain, watchErrors } from './helpers';

const openButton = (page: Page) => page.getByRole('button', { name: /^Open hand/ });
const modal = (page: Page) => page.locator('.modal');
const pool = (page: Page) => modal(page).locator('.zone-grid .tile');
const kept = (page: Page) => modal(page).locator('.hv-keep .tile');
const answer = (page: Page) => page.locator('.dev-out');
const open = async (page: Page, query: string) => {
  await mockArt(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/dev/fixtures?${query}`);
  await expect(page.locator('.decision').first()).toBeVisible();
};
const discard20 = 'f=chooseCards&board=1&hand=20';

for (const [name, size] of [['computer', { width: 1440, height: 900 }], ['tablet', { width: 820, height: 1180 }], ['phone', { width: 390, height: 844 }], ['phone held sideways', { width: 844, height: 390 }]] as const) {
  test(`keep 7 of 20 (${name})`, async ({ page }) => {
    const errs = watchErrors(page);
    await page.setViewportSize(size);
    await open(page, discard20);
    await page.addStyleTag({ content: '.dev-bar { display: none !important; }' }); // the fixtures page's own bar pushes the table down
    // nothing of the button hangs off the screen or is covered
    const box = (await openButton(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    expect(box.y + box.height).toBeLessThanOrEqual(size.height);
    await openButton(page).click();
    await expect(modal(page)).toContainText('Keeping 0 of 7');
    const go = modal(page).getByRole('button', { name: /^Discard 13/ });
    for (let i = 0; i < 7; i++) {
      await expect(go).toBeDisabled();
      await pool(page).nth(i % 3).click();
    }
    await expect(kept(page)).toHaveCount(7);
    await expect(kept(page).locator('.pick-mark')).toHaveCount(7);
    await expect(pool(page).locator('.pick-mark')).toHaveCount(0);
    await expect(modal(page)).toContainText('The other 13 will be discarded.');
    // an eighth is refused; clicking a kept card puts it back
    await pool(page).first().click();
    await expect(kept(page)).toHaveCount(7);
    await kept(page).first().click();
    await expect(kept(page)).toHaveCount(6);
    await expect(go).toBeDisabled();
    await pool(page).first().click();
    const ids = await kept(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-id')!));
    const sideways = await modal(page).evaluate((m) => [...m.querySelectorAll('.modal-body, .modal')].some((e) => e.scrollWidth > e.clientWidth + 1));
    expect(sideways).toBe(false);
    const sent = page.waitForEvent('console', (m) => m.text().startsWith('[fixture input]'));
    await go.click();
    const cards: string[] = JSON.parse((await sent).text().slice('[fixture input]'.length)).response.cards;
    expect(cards).toHaveLength(13);
    expect(cards.filter((c) => ids.includes(c))).toEqual([]);
    await expect(modal(page)).toHaveCount(0);
    expect(errs).toEqual([]);
  });
}

test('picks survive a look at the table, and the table and the window agree', async ({ page }) => {
  await open(page, discard20);
  await decision(page).getByRole('button', { name: 'Choose in a window' }).click();
  for (let i = 0; i < 3; i++) await pool(page).first().click();
  await modal(page).getByRole('button', { name: 'Look at the table' }).click();
  await expect(modal(page)).toHaveCount(0);
  await openButton(page).click();
  await expect(kept(page)).toHaveCount(3);
  for (let i = 0; i < 4; i++) await pool(page).first().click();
  // done picking: the 13 are marked in the hand too, and dropping one there turns the window to discards
  await page.keyboard.press('Escape');
  await expect(page.locator('.wt-hand .pick-mark')).toHaveCount(13);
  await decision(page).locator('.chip-on').first().click();
  await openButton(page).click();
  await expect(modal(page)).toContainText('Discarding 12 of 13. Pick 1 more.');
  await expect(modal(page).locator('.pick-mark')).toHaveCount(12);
  // finish there, switch back: the same seven are kept, and Space confirms
  await pool(page).first().click();
  await modal(page).getByRole('button', { name: 'Pick the 7 to keep' }).click();
  await expect(kept(page)).toHaveCount(7);
  await page.keyboard.press('Space');
  await expect(answer(page)).toContainText('"kind":"cards"');
});

test('search and type filters stay while cards leave the list', async ({ page }) => {
  await open(page, discard20);
  await openButton(page).click();
  await expect(modal(page).getByRole('textbox')).not.toBeFocused(); // no phone keyboard popping up
  for (let i = 0; i < 7; i++) await pool(page).first().click();
  await expect(modal(page).getByRole('textbox')).toBeVisible();
  await modal(page).getByRole('textbox').fill('counterspell');
  await expect(pool(page)).toHaveCount(1);
});

test('few discards start with picking the discards; a hand of 7 has no button', async ({ page }) => {
  await open(page, 'f=chooseCards&board=1&hand=9');
  await openButton(page).click();
  await expect(modal(page)).toContainText('Discarding 0 of 2');
  await open(page, 'f=chooseCards&board=1&hand=7');
  await expect(page.locator('.wt-hand .tile')).toHaveCount(7);
  await expect(openButton(page)).toHaveCount(0);
});

for (const [name, size] of [['computer', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`the hand of a player I control opens too (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page, `${discard20}&theirs=1`);
    await page.getByRole('button', { name: /^Open their hand/ }).click();
    for (let i = 0; i < 7; i++) await pool(page).first().click();
    await modal(page).getByRole('button', { name: /^Discard 13/ }).click();
    await expect(answer(page)).toContainText('"kind":"cards"');
  });
}

test("choosing from an opponent's hand keeps its own window, even while I hold a big hand", async ({ page }) => {
  await open(page, `${discard20}&theirs=pick`);
  await expect(modal(page)).toContainText('Choose 2 cards for');
  await expect(modal(page).locator('.tile')).toHaveCount(5);
  await modal(page).locator('.tile').nth(0).click();
  await modal(page).locator('.tile').nth(1).click();
  await modal(page).getByRole('button', { name: /^Confirm/ }).click();
  await expect(answer(page)).toContainText('op-');
});

test('picks that must fit together: the window shows the rule and greys out what no longer fits', async ({ page }) => {
  await open(page, `${discard20}&rule=total`);
  await openButton(page).click();
  await expect(modal(page).getByRole('button', { name: /to keep$/ })).toHaveCount(0);
  for (let i = 0; i < 3; i++) await pool(page).nth(i).click();
  await expect(modal(page).locator('.pick-rule')).toContainText('Total mana value 6 or less (6 so far)');
  await expect(modal(page).locator('.tile.hl-nofit')).toHaveCount(17);
  await pool(page).nth(5).click({ force: true }); // greyed out: the click only says why
  await expect(modal(page).locator('.pick-mark')).toHaveCount(3);
  await modal(page).getByRole('button', { name: /^Choose 3/ }).click();
  await expect(answer(page)).toContainText('"kind":"cards"');
});

test('the outer cards of a big hand stay out of the panels below', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await open(page, discard20);
  const drops = await page.locator('.wt-hand-slot').evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).getPropertyValue('--drop'))));
  expect(Math.max(...drops)).toBeLessThanOrEqual(30);
});

test('real game: draw a big hand, play from the window, then keep 7 at the end step', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await startPracticeGame(page);
  await untilMyMain(page);
  await page.locator('.nx-seat-me').getByText('Library', { exact: false }).first().click({ button: 'right' });
  await page.getByText('Draw cards...', { exact: true }).click();
  await modal(page).locator('input').fill('14');
  await page.keyboard.press('Enter');
  await expect(openButton(page)).toBeVisible();
  await expect.poll(async () => (await handNames(page)).length).toBeGreaterThan(19);
  // play a land from the window: it closes and the land leaves the hand (a basic if there is one: other lands may ask something first)
  const before = (await handNames(page)).length;
  await openButton(page).click();
  const lands = modal(page).locator('.tile.hl-playable[data-land]');
  const basic = lands.and(page.getByRole('button', { name: /^(Plains|Island|Swamp|Mountain|Forest)$/ }));
  await ((await basic.count()) ? basic : lands).first().click();
  await expect(modal(page)).toHaveCount(0);
  await expect(async () => {
    if ((await handNames(page)).length === before) await decision(page).locator('.opt-list button, .chip').first().click({ timeout: 500 }).catch(() => {});
    expect((await handNames(page)).length).toBe(before - 1);
  }).toPass({ timeout: 15_000 });
  // pass to the end of the turn
  for (let i = 0; i < 40 && !/Discard \d+ cards/.test(await decision(page).innerText()); i++) {
    const d = decision(page);
    const yes = d.getByRole('button', { name: /^Yes, pass/ });
    if (await yes.count()) { await page.waitForTimeout(400); await yes.click({ timeout: 2000 }).catch(() => {}); }
    else await d.getByRole('button', { name: /^(Pass priority|No attackers|Confirm|Done|OK)/ }).first().click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(250);
  }
  await expect(decision(page)).toContainText('down to your maximum hand size');
  await openButton(page).click();
  for (let i = 0; i < 7; i++) await pool(page).nth(1).click();
  const names = (await kept(page).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')!))).sort();
  await modal(page).getByRole('button', { name: /^Discard \d+/ }).click();
  await expect(modal(page)).toHaveCount(0);
  expect(names).toHaveLength(7);
  // the bot's turn is so quick that my next draw may already be in the hand: every kept card is there, with at most that one more
  await expect.poll(async () => {
    const hand = await handNames(page);
    const extra = hand.length - names.length;
    for (const n of names) { const i = hand.indexOf(n); if (i < 0) return `missing ${n}`; hand.splice(i, 1); }
    return extra <= 1 ? 'kept' : `${extra} too many`;
  }).toBe('kept');
  expect(errs).toEqual([]);
});
