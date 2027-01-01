import { expect, test, type Page } from './base';
import { mockArt, watchErrors } from './helpers';

const LIST = ['Commander', '1 Baba Lysaga, Night Witch', '', 'Deck', '1 Sol Ring', '1 Panglacial Wurm', '1 Caller of the Hunt', '1 Word of Command', '47 Swamp', '48 Forest'].join('\n');
const CLEAN = ['Commander', '1 Marwyn, the Nurturer', '', 'Deck', '1 Sol Ring', '98 Forest'].join('\n');
const SIZES = { computer: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
const shots = process.env.SHOTS;

const shot = async (page: Page, name: string) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/${name}.png` }); } };
const dialog = (page: Page) => page.getByRole('dialog');
const finish = (page: Page) => page.locator('.imp-actions').getByRole('button', { name: /^(Import|Replace deck)/ }).click();
const openImport = async (page: Page) => {
  await page.goto('/decks');
  await page.locator('.decks-page').waitFor();
  if (!(await page.locator('.deck-list').isVisible())) await page.getByRole('button', { name: 'Decks', exact: true }).click();
  await page.locator('.deck-list').getByRole('button', { name: 'Import', exact: true }).click();
};
const paste = async (page: Page, text: string) => {
  await dialog(page).locator('textarea').fill(text);
  await dialog(page).getByRole('button', { name: 'Review import' }).click();
};
const warned = async (page: Page) => {
  const box = dialog(page).locator('.imp-by-hand');
  await expect(box).toContainText("3 cards the game can't fully play for you");
  await expect(box.locator('summary strong')).toHaveText(['Caller of the Hunt', 'Panglacial Wurm', 'Word of Command']);
  await expect(box).toContainText("While you're searching your library");
  await expect(box).not.toContainText('Trample');
  await expect(box).not.toContainText('Sol Ring');
};
const note = (page: Page) => page.locator('.by-hand-note');
const fits = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

for (const [size, viewport] of Object.entries(SIZES))
  test(`pasting a list warns before it is saved, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    if (!shots) await mockArt(page);
    const errs = watchErrors(page);
    await openImport(page);
    await paste(page, LIST);
    await warned(page);
    await expect(dialog(page).locator('.imp-summary')).toContainText('3 not fully automatic');
    await dialog(page).locator('.imp-by-hand').scrollIntoViewIfNeeded();
    await fits(page);
    await shot(page, `review-${size}`);
    await finish(page);
    await expect(note(page)).toContainText("3 cards the game can't fully play for you");
    await expect(note(page).getByText("While you're searching your library")).toBeHidden();
    await shot(page, `deck-${size}`);
    await note(page).locator('summary').first().click();
    await expect(note(page).getByText("While you're searching your library")).toBeVisible();
    await fits(page);
    await shot(page, `deck-open-${size}`);
    await note(page).locator('summary').first().click();
    await expect(note(page).getByText("While you're searching your library")).toBeHidden();
    if (!shots) expect(errs).toEqual([]);
  });

test('a file, a link, a share link and replacing a deck warn too; a clean list does not', async ({ page, browser }) => {
  await mockArt(page);
  await page.route('**/api/import?**', (r) => r.fulfill({ json: { ok: true, site: 'moxfield', id: 'abc', name: 'Night', text: LIST, cards: 100 } }));
  await openImport(page);
  await paste(page, `${CLEAN}\n1 Volatile Chimera`);
  await expect(dialog(page).locator('.imp-by-hand')).toContainText('Part of this card.');
  await dialog(page).getByRole('button', { name: 'Back' }).click();
  await paste(page, CLEAN);
  await expect(dialog(page).locator('.imp-summary')).toContainText('100 matched');
  await expect(dialog(page).locator('.imp-by-hand')).toHaveCount(0);
  await finish(page);
  await expect(page.locator('.deck-item.on')).toContainText('Marwyn');
  await expect(note(page)).toHaveCount(0);

  await page.locator('.decks-hero').getByRole('button', { name: 'Import' }).click();
  await dialog(page).getByRole('radio', { name: /^Replace/ }).check();
  await dialog(page).locator('input[type=file]').setInputFiles({ name: 'deck.txt', mimeType: 'text/plain', buffer: Buffer.from(LIST) });
  await warned(page);
  await finish(page);
  await expect(note(page)).toContainText('3 cards');

  await openImport(page);
  await dialog(page).getByRole('tab', { name: 'From link' }).click();
  await dialog(page).getByLabel('Deck link').fill('https://moxfield.com/decks/abc');
  await dialog(page).getByRole('button', { name: 'Fetch deck' }).click();
  await warned(page);
  await finish(page);
  await expect(note(page)).toContainText('3 cards');

  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { (window as unknown as { copied: string }).copied = t; } }, configurable: true }); });
  await page.locator('.decks-hero').getByRole('button', { name: 'Copy share link' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { copied?: string }).copied)).toContain('/decks/import#d=');
  const url = new URL(await page.evaluate(() => (window as unknown as { copied: string }).copied));
  const friend = await (await browser.newContext()).newPage();
  await mockArt(friend);
  await friend.goto(url.origin + url.pathname + url.hash);
  await warned(friend);
  await friend.context().close();
});

test('a ready-made deck with such a card says so on its page', async ({ page }) => {
  await mockArt(page);
  // Susan Foreman: every ready-made card is automatic, so flag one here
  await page.context().route('**/data/support.json', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), 'susan-foreman': { level: 'partial', unsupported: [] } } });
  });
  await openImport(page);
  await dialog(page).getByRole('tab', { name: /^Official precons/ }).click();
  await dialog(page).getByPlaceholder(/^Search precons/).fill('Blast from the Past');
  await dialog(page).locator('.precon-row').getByRole('button', { name: 'Import' }).click();
  await expect(note(page)).toContainText("1 card the game can't fully play for you");
  await note(page).locator('summary').first().click();
  await expect(note(page)).toContainText('Susan Foreman');
});

test('importing still works when the automation list cannot be loaded', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'blocks a download made by a worker');
  await mockArt(page);
  let asked = 0;
  await page.context().route('**/data/support.json', (r) => { asked++; return r.abort('connectionreset'); });
  await openImport(page);
  await paste(page, LIST);
  await expect(dialog(page).locator('.imp-summary')).toContainText('100 matched', { timeout: 30_000 });
  expect(asked).toBe(3);
  await expect(dialog(page).locator('.imp-by-hand')).toHaveCount(0);
  await finish(page);
  await expect(page.locator('.deck-item.on')).toContainText('Baba Lysaga');
});
