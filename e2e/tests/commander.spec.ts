// Your commander's place on your board: bigger than your other cards, its cost, and a Cast button only when it can be cast.
import { expect, test, type Page } from '@playwright/test';
import { decision, mockArt, startPracticeGame, untilMyMain, watchErrors } from './helpers';

async function open(page: Page, query: string): Promise<void> {
  await mockArt(page);
  await page.goto(`/dev/fixtures?f=priority&board=1&${query}`);
  await expect(page.locator('.table-root')).toBeVisible();
}
const spot = (page: Page) => page.getByRole('group', { name: 'Command zone' });
const castButton = (page: Page) => spot(page).getByRole('button', { name: /^Cast / });

for (const [width, height] of [[1440, 900], [1366, 768], [1920, 1080], [1180, 820], [820, 1180], [390, 844]] as const)
  for (const partner of [0, 1])
    test(`${partner ? 'two commanders are' : 'the commander is'} bigger than the other cards and never cut off (${width}x${height})`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, `cmdr=ready&tax=4&partner=${partner}`);
      await expect(castButton(page)).toBeVisible();
      const seat = (await page.locator(width < 500 ? '.seat-you' : '.nx-seat-me').boundingBox())!;
      const board = await page.locator(width < 500 ? '.seat-you .bf .tile' : '.nx-seat-me .nx-fit .tile').evaluateAll((t) => t.map((e) => (e as HTMLElement).offsetWidth));
      const tiles = spot(page).locator('.tile');
      await expect(tiles).toHaveCount(partner + 1);
      for (const t of await tiles.all()) expect(await t.evaluate((e) => (e as HTMLElement).offsetWidth)).toBeGreaterThanOrEqual(Math.max(...board));
      for (const part of await spot(page).locator('.tile, .cz-cost, .cz-tax, .cz-cast, .cz-why').all()) {
        const b = (await part.boundingBox())!;
        expect(b.y).toBeGreaterThanOrEqual(seat.y);
        expect(b.y + b.height).toBeLessThanOrEqual(seat.y + seat.height);
        expect(b.x + b.width).toBeLessThanOrEqual(seat.x + seat.width);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

test('sizing the commander never sets itself off again (Safari reports that as an error)', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { errs: string[] };
    w.errs = [];
    addEventListener('error', (e) => w.errs.push(e.message));
  });
  for (const query of ['cmdr=ready&tax=2', 'cmdr=mana&partner=1']) {
    await open(page, query);
    await page.waitForTimeout(500);
    for (const size of [{ width: 1380, height: 860 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(200);
    }
    expect(await page.evaluate(() => (window as unknown as { errs: string[] }).errs)).toEqual([]);
  }
});

test('the button, the card and a drag onto the board all cast it', async ({ page }) => {
  const errs = watchErrors(page);
  const ways: (() => Promise<void>)[] = [
    () => castButton(page).click(),
    () => spot(page).locator('.tile').click(),
    () => spot(page).locator('.tile').dragTo(page.locator('.nx-seat-me .bzones'), { targetPosition: { x: 300, y: 20 } }),
  ];
  for (const way of ways) {
    await open(page, 'cmdr=ready');
    await expect(castButton(page)).toBeVisible();
    await way();
    await expect(page.getByText(/cmdr-cast/)).toBeVisible();
  }
  expect(errs).toEqual([]);
});

test('no button or glow when it cannot be cast, and the reason instead', async ({ page }) => {
  for (const [query, why] of [['cmdr=mana&tax=2', 'Not enough mana'], ['cmdr=timing', 'After the stack'], ['cmdr=timing&active=1', 'On your turn']] as const) {
    await open(page, query);
    await expect(spot(page)).toContainText(why);
    await expect(castButton(page)).toHaveCount(0);
    await expect(page.locator('.cz-ready')).toHaveCount(0);
  }
  await open(page, 'cmdr=away&tax=2');
  await expect(spot(page)).toContainText('On the battlefield');
  await expect(spot(page)).toContainText('+2 tax next');
});

test('real game: the spot follows the commander from the command zone to the stack', async ({ page }) => {
  test.setTimeout(180_000);
  const errs = watchErrors(page);
  await mockArt(page);
  let live = { gameId: '', version: 0 };
  let toServer: ((m: unknown) => void) | undefined;
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer();
    toServer = (m) => server.send(JSON.stringify(m));
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => {
      const d = JSON.parse(String(m)) as { t: string; gameId: string; view?: { version: number } };
      if (d.t === 'gameView') live = { gameId: d.gameId, version: d.view!.version };
      ws.send(m);
    });
  });
  await startPracticeGame(page);
  await untilMyMain(page);
  await expect(spot(page)).toContainText('Not enough mana');
  await expect(castButton(page)).toHaveCount(0);
  // five of each mana, as the table tools would add it
  toServer!({ t: 'game', ...live, input: { type: 'manual', op: { op: 'addMana', mana: { W: 5, U: 5, B: 5, R: 5, G: 5, C: 5 } } } });
  await expect(castButton(page)).toBeVisible();
  await castButton(page).click();
  // pay, and answer whatever the commander asks, until it is on the battlefield
  for (let i = 0; i < 40 && !(await spot(page).getByText('On the battlefield').count()); i++) {
    const d = decision(page);
    await d.getByRole('button', { name: /^(Auto pay|Pay|Confirm|Done|OK|Pass(?! until)|Yes, pass)/ }).first().click({ timeout: 1000 }).catch(() => {});
    await page.waitForTimeout(300);
  }
  await expect(spot(page)).toContainText('On the battlefield');
  await expect(spot(page)).toContainText('+2 tax next');
  expect(errs).toEqual([]);
});
