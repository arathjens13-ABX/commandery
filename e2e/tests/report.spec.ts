// Card reports: every way to open the window at a real table, on desktop and phone, and what reaches the server.
import { sign } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { decision, mockArt, startPracticeGame, untilMyMain, watchErrors } from './helpers';

/** The newest report on the server, read the way a developer reads it. */
async function newest(page: Page): Promise<any> {
  let after = 0;
  let last: any = null;
  for (;;) {
    const p = `/api/reports?after=${after}`;
    const ts = String(Date.now());
    const res = await page.request.get(p, { headers: { 'x-reports-time': ts, 'x-reports-signature': sign(null, Buffer.from(`commandery-reports\nGET\n${p}\n${ts}`), process.env.E2E_REPORTS_KEY!).toString('base64') } });
    expect(res.status()).toBe(200);
    const body = await res.json();
    if (body.reports.length) { last = body.reports.at(-1); after = last.number; }
    if (!body.more) return last;
  }
}
const dialog = (page: Page) => page.getByRole('dialog', { name: /^Report / });
/** Right-click like a person does: point, let the card lift, press. (locator.click may scroll, and scrolling closes menus.) */
async function rightClick(page: Page, card: Locator): Promise<void> {
  const b = (await card.boundingBox())!;
  await page.mouse.move(b.x + 40, b.y + 40);
  await page.waitForTimeout(400);
  await page.mouse.click(b.x + 40, b.y + 40, { button: 'right' });
}
const sent = (page: Page) => expect(page.getByText(/Report #\d+ sent/).last()).toBeVisible();

test('desktop: right-click, R key, Report button, Menu and the card inspector all file a report', async ({ page }) => {
  await mockArt(page);
  const errors = watchErrors(page);
  await startPracticeGame(page);
  await untilMyMain(page);
  const hand = page.locator('.wt-hand [data-id]').first();
  const id = await hand.getAttribute('data-id');

  // right-click a card, Enter sends at once; it must not also pass priority
  await rightClick(page, hand);
  await page.getByRole('menuitem', { name: 'Report this card' }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: 'Send report' })).toBeFocused();
  await page.keyboard.press('Enter');
  await sent(page);
  await expect(dialog(page)).toHaveCount(0);
  await expect(decision(page)).toContainText(/You have priority/);
  let r = (await newest(page)).report;
  expect(r.card.objectId).toBe(id);
  expect(r.card.cardId).toBeTruthy();
  expect(r.seats).toHaveLength(2);
  expect(r.inputs.length).toBeGreaterThan(0);
  expect(r.live.view.objects[id!].name).toBe(r.card.name);

  // R with the pointer on a card, with a note; Space while typing stays in the note
  await hand.hover();
  await page.keyboard.press('r');
  await dialog(page).getByRole('textbox').fill('');
  await dialog(page).getByRole('textbox').pressSequentially('does not work');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(async () => (await newest(page)).report.note).toBe('does not work');
  expect((await newest(page)).report.card.objectId).toBe(id);
  await expect(decision(page)).toContainText(/You have priority/);

  // the Report button: pick a card from the game by typing part of its name
  await page.locator('.wt-top').getByRole('button', { name: 'Report', exact: true }).click();
  await expect(dialog(page).getByRole('button', { name: 'Send report' })).toBeDisabled();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/report-desktop.png` });
  await dialog(page).getByPlaceholder('Find a card in this game').fill(r.card.name.slice(0, 5));
  await dialog(page).getByRole('button', { name: r.card.name, exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Send report' }).click();
  await expect(dialog(page)).toHaveCount(0);
  r = (await newest(page)).report;
  expect(r.note).toBe('');
  expect(r.card.name.length).toBeGreaterThan(0);

  // the Menu, without a card: a note is enough
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Report a card' }).click();
  await dialog(page).getByLabel(/What went wrong/).fill('the turn got stuck');
  await dialog(page).getByRole('button', { name: 'Send report' }).click();
  await expect(dialog(page)).toHaveCount(0);
  r = (await newest(page)).report;
  expect(r).toMatchObject({ card: null, note: 'the turn got stuck' });

  // the inspector
  await rightClick(page, hand);
  await page.getByRole('menuitem', { name: 'Inspect card' }).click();
  await page.locator('.preview-pinned').getByRole('button', { name: 'Report this card' }).click();
  await expect(page.locator('.preview-pinned')).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Send report' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await newest(page)).report.card.objectId).toBe(id);

  // Cancel and Escape send nothing
  const n = (await newest(page)).number;
  await page.keyboard.press('r');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await page.locator('.wt-top').getByRole('button', { name: 'Report', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  expect((await newest(page)).number).toBe(n);
  await expect(decision(page)).toContainText(/You have priority/);
  expect(errors).toEqual([]);
});

test('after the game: from the finished table, the ended page and the replay', async ({ page }) => {
  await mockArt(page);
  const errors = watchErrors(page);
  await startPracticeGame(page);
  await untilMyMain(page);
  const gameId = page.url().split('/').pop()!;
  await page.locator('.wt-top').getByRole('button', { name: 'Concede' }).click();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await page.getByRole('button', { name: 'View table' }).click();
  await page.locator('.wt-top').getByRole('button', { name: 'Report', exact: true }).click();
  await dialog(page).getByLabel(/What went wrong/).fill('from the finished table');
  await dialog(page).getByRole('button', { name: 'Send report' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await newest(page)).report).toMatchObject({ note: 'from the finished table', game: { id: gameId, ended: true } });
  await page.getByRole('button', { name: 'Back to lobby' }).first().click();
  await page.waitForURL((u) => u.pathname === '/');

  await page.goto(`/game/${gameId}`);
  await page.getByRole('button', { name: 'Report a problem' }).click();
  await dialog(page).getByLabel(/What went wrong/).fill('from the ended page');
  await dialog(page).getByRole('button', { name: 'Send report' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await newest(page)).report).toMatchObject({ note: 'from the ended page', game: { id: gameId } });

  await page.goto(`/replay/${gameId}`);
  await page.getByRole('button', { name: 'Report', exact: true }).click();
  await dialog(page).getByLabel(/What went wrong/).fill('from the replay');
  await dialog(page).getByRole('button', { name: 'Send report' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await newest(page)).report).toMatchObject({ note: 'from the replay', seen: { replay: true }, game: { id: gameId } });
  expect(errors).toEqual([]);
});

test('phone: the Menu and a long-press on a card', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await mockArt(page);
  const errors = watchErrors(page);
  await startPracticeGame(page);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Report a card' }).click();
  await dialog(page).locator('.report-cards button').first().click();
  await expect(dialog(page).getByRole('button', { name: 'Send report' })).toBeInViewport();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/report-phone.png` });
  await dialog(page).getByRole('button', { name: 'Send report' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await newest(page)).report.card).toBeTruthy();

  const card = page.locator('.hand-card').first();
  await page.locator('.toast').click(); // the notice sits over the hand on a phone until tapped or timed out
  await expect(page.locator('.toast')).toHaveCount(0);
  await page.waitForTimeout(1500); // the bot's own moves redraw the hand, which would interrupt the press
  const id = await card.getAttribute('data-id');
  const box = (await card.boundingBox())!;
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + 20 }] });
  await expect(page.getByRole('menuitem', { name: 'Report this card' })).toBeVisible();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.getByRole('menuitem', { name: 'Report this card' }).click();
  await dialog(page).getByRole('button', { name: 'Send report' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await newest(page)).report.card.objectId).toBe(id);
  expect(errors).toEqual([]);
  await ctx.close();
});
