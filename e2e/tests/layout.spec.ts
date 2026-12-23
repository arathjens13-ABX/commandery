// The table layout: every board, the stack, the feed and the choices stay on screen at each size, also with a very
// large stack; the phone shows the same stack in its own tab.
import { expect, test, type Page } from '@playwright/test';
import { mockArt, watchErrors } from './helpers';

const DESKTOP = [
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 1180, height: 820 },
];

async function open(page: Page, query: string): Promise<void> {
  await mockArt(page);
  await page.goto(`/dev/fixtures?${query}`);
  await expect(page.locator('.table-root')).toBeVisible();
}

/** Parts that must be inside the window, and must not cover each other. */
async function expectApart(page: Page, parts: string[]): Promise<void> {
  const boxes = [];
  for (const sel of parts) {
    const b = await page.locator(sel).first().boundingBox();
    expect(b, `${sel} is shown`).not.toBeNull();
    const { width, height } = page.viewportSize()!;
    expect(b!.x, `${sel} left`).toBeGreaterThanOrEqual(-1);
    expect(b!.x + b!.width, `${sel} right`).toBeLessThanOrEqual(width + 1);
    expect(b!.y + b!.height, `${sel} bottom`).toBeLessThanOrEqual(height + 1);
    boxes.push({ sel, ...b! });
  }
  for (const a of boxes) {
    for (const b of boxes) {
      if (a === b) continue;
      const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      expect(w > 1 && h > 1, `${a.sel} covers ${b.sel}`).toBe(false);
    }
  }
}

for (const size of DESKTOP) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test('a stack of 46 folds into three kinds and leaves room for everything else', async ({ page }) => {
      const errs = watchErrors(page);
      await open(page, 'f=priority&board=1&bigstack=1');
      await expect(page.locator('.nx-stack header')).toContainText('46 waiting, 3 kinds');
      await expect(page.locator('.nx-top')).toContainText('×25');
      await expect(page.locator('.nx-row')).toHaveCount(2);
      await expect(page.locator('.nx-now')).toContainText('Impact Tremors');
      await expect(page.locator('.nx-seat')).toHaveCount(4);
      await expectApart(page, ['.nx-opps', '.nx-now', '.nx-seat-me', '.nx-stack', '.nx-feed', '.nx-lane .wt-dock']);
      await expect(page.locator('.wt-dock .btn-hero')).toBeInViewport({ ratio: 1 });
      expect(errs).toEqual([]);
    });
  });
}

test('"Let all resolve" sends the pass for the group on top', async ({ page }) => {
  await open(page, 'f=priority&board=1&bigstack=1');
  await expect(page.locator('.wt-dock')).not.toContainText('Let all 25 resolve');
  await page.getByRole('button', { name: 'Let all 25 resolve' }).click();
  await expect(page.getByText(/big-pass/)).toBeVisible();
});

for (const size of [{ width: 1366, height: 768 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
  test.describe(`Pass button at ${size.width}x${size.height}`, () => {
    test.use({ viewport: size });
    test('says which step comes next, or what resolves', async ({ page }) => {
      const pass = page.locator('.decision .btn-hero');
      await open(page, 'f=priority&board=1');
      await expect(pass.getByText('Go to combat')).toBeVisible();
      await open(page, 'f=priority&board=1&stack=1');
      await expect(pass.getByText('Arc Lightning resolves')).toBeVisible();
    });
  });
}

test('the feed filters chat and events, and holds the seen, stats and tools panels', async ({ page }) => {
  await open(page, 'f=priority&board=1');
  const feed = page.locator('.nx-feed');
  await expect(feed).toContainText('good luck');
  await expect(feed).toContainText('Game started');
  await feed.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(feed).not.toContainText('Game started');
  await feed.getByRole('button', { name: 'Game', exact: true }).click();
  await expect(feed).not.toContainText('good luck');
  await feed.getByRole('button', { name: 'All', exact: true }).click();
  await feed.getByPlaceholder('Message the table').fill('hello');
  await feed.getByPlaceholder('Message the table').press('Enter');
  await expect(feed.getByPlaceholder('Message the table')).toHaveValue('');
  for (const [button, shows] of [[/seen/i, /you were shown this game/], [/stat/i, /life/i], [/tool/i, /dice|token|draw/i]] as const) {
    await feed.getByRole('button', { name: button }).first().click();
    await expect(feed).toContainText(shows);
  }
});

test.describe('upright tablet', () => {
  test.use({ viewport: { width: 820, height: 1180 } });
  test('boards on top, stack and feed side by side below', async ({ page }) => {
    await open(page, 'f=mulligan&bigstack=1');
    await expect(page.locator('.nx-seat')).toHaveCount(4);
    const stack = (await page.locator('.nx-stack').boundingBox())!;
    const feed = (await page.locator('.nx-feed').boundingBox())!;
    const mine = (await page.locator('.nx-seat-me').boundingBox())!;
    expect(stack.y).toBeGreaterThan(mine.y + mine.height);
    expect(feed.x).toBeGreaterThanOrEqual(stack.x + stack.width);
  });
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('one line says what is next, and the stack tab shows the rest', async ({ page }) => {
    const errs = watchErrors(page);
    await open(page, 'f=priority&board=1&bigstack=1');
    await page.getByRole('button', { name: /Impact Tremors/ }).first().click();
    await expect(page.locator('.nx-stack header')).toContainText('46 waiting, 3 kinds');
    await page.getByRole('button', { name: 'Let all 25 resolve' }).click();
    await expect(page.locator('.nx-feed')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    expect(errs).toEqual([]);
  });
});
