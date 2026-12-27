// Opponents' commanders: a real card in every seat, in every zone, at every size, that never pushes the board out of place.
import { expect, test, type Page } from './base';
import { mockArt, watchErrors } from './helpers';

async function open(page: Page, query: string): Promise<void> {
  await mockArt(page);
  await page.goto(`/dev/fixtures?f=priority&board=1&${query}`);
  await expect(page.locator('.table-root')).toBeVisible();
}
const theirs = (page: Page, who: string) => page.getByRole('group', { name: new RegExp(`^${who}'s commander`) });

for (const [width, height] of [[2560, 1300], [1920, 1080], [1440, 900], [1366, 768], [1180, 820], [820, 1180]] as const)
  for (const query of ['foes=3', 'foes=3&pair=1', 'foes=1&pair=1'])
    test(`bigger than their other cards, whole, and clear of the board (${width}x${height}, ${query})`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, query);
      const pair = query.includes('pair');
      const seats = page.locator('.pos-opp');
      await expect(seats).toHaveCount(Number(/foes=(\d)/.exec(query)![1]));
      for (const seat of await seats.all()) {
        const cards = seat.locator('.oc-card');
        await expect(cards).toHaveCount(pair ? 2 : 1);
        const box = (await seat.boundingBox())!;
        const [id, fit] = [(await seat.locator('.nx-id').boundingBox())!, (await seat.locator('.nx-fit').boundingBox())!];
        const board = await seat.locator('.nx-fit .tile').evaluateAll((t) => t.map((e) => (e as HTMLElement).offsetWidth));
        for (const part of await seat.locator('.oc-card, .oc-cost:visible').all()) {
          const b = (await part.boundingBox())!;
          expect(b.y).toBeGreaterThanOrEqual(box.y);
          expect(b.y + b.height).toBeLessThanOrEqual(box.y + box.height);
          expect(b.x + b.width).toBeLessThanOrEqual(id.x + 1); // beside the name
          expect(b.x + b.width <= fit.x + 1 || b.y + b.height <= fit.y + 1).toBe(true); // and beside or above the board
        }
        for (const c of await cards.all()) expect(await c.evaluate((e) => (e as HTMLElement).offsetWidth)).toBeGreaterThanOrEqual(Math.max(...board));
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

test('it says where the commander went, and still shows its card', async ({ page }) => {
  const errs = watchErrors(page);
  await page.setViewportSize({ width: 2560, height: 1300 });
  for (const [at, says] of [['battlefield', 'On the battlefield'], ['graveyard', 'In the graveyard'], ['exile', 'In exile'], ['hand', 'In hand'], ['library', 'In the library'], ['stack', 'On the stack']]) {
    await open(page, `foes=3&at=${at}`);
    const card = theirs(page, 'Dan').getByRole('button', { name: /^Anhelo, the Painter is / });
    await expect(card).toContainText(says!);
    await card.click();
    await expect(page.getByRole('dialog', { name: 'Card: Anhelo, the Painter' })).toBeVisible();
  }
  await expect(theirs(page, 'Bob').locator('.oc-where')).toHaveCount(0);
  await expect(theirs(page, 'Cara').getByRole('img', { name: /including 4 tax/ })).toBeVisible();
  expect(errs).toEqual([]);
});

test('a wider column for whose turn it is does not change the size of the commander', async ({ page }) => {
  const size = async (active: number) => {
    await open(page, `foes=3&active=${active}`);
    return page.locator('.oc-card').evaluateAll((e) => e.map((x) => (x as HTMLElement).offsetWidth).join());
  };
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.addInitScript(() => localStorage.setItem('commandery.settings.v1', JSON.stringify({ expandActive: true, steadyBoards: 1 })));
  const normal = await size(0);
  expect(await size(1)).toBe(normal);
  const seats = await page.locator('.pos-opp').evaluateAll((e) => e.map((x) => (x as HTMLElement).offsetWidth));
  expect(seats[0]!).toBeGreaterThan(seats[1]! + 50); // the setting is really on
});

test('with card pictures off the name is written out', async ({ page }) => {
  await open(page, 'foes=3');
  await page.getByRole('checkbox', { name: 'text-only' }).check();
  await expect(theirs(page, 'Bob').locator('.oc-text')).toHaveText('Kalamax, the Stormsire');
});

test('on a phone: the strip names each commander, and the opponents tab shows card, cost and place', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 'foes=3');
  const chips = page.locator('.opp-chip');
  await expect(chips).toHaveCount(3);
  await expect(chips.nth(0)).toContainText('Kalamax');
  await page.getByRole('tab', { name: /^Opp/ }).click();
  await expect(theirs(page, 'Bob')).toContainText('Kalamax, the Stormsire');
  await expect(theirs(page, 'Cara')).toContainText('with +4 tax');
  await expect(theirs(page, 'Dan')).toContainText('On the battlefield');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('on a phone: two commanders leave room for the numbers in the strip', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 'foes=3&pair=1');
  for (const chip of await page.locator('.opp-chip').all()) {
    const edge = (await chip.boundingBox())!;
    const art = (await chip.locator('.opp-art').boundingBox())!;
    for (const n of await chip.locator('.opp-meta span').all()) {
      const b = (await n.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(art.x + art.width);
      expect(b.x + b.width).toBeLessThanOrEqual(edge.x + edge.width);
    }
  }
});
