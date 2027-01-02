// Folding the chat and the right-hand column
import { expect, test, type Page } from './base';
import { decision, mockArt, startPracticeGame, watchErrors } from './helpers';

const lane = (page: Page) => page.locator('.nx-lane');
const line = (page: Page) => page.locator('.nx-folded > button');
const button = (page: Page) => page.locator('.lane-btn');
const mode = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('commandery.settings.v1') ?? '{}').lane as string);
const widths = (page: Page) => page.locator('.nx-fit').evaluateAll((f) => f.map((e) => Number((e as HTMLElement).style.getPropertyValue('--fw'))));
const box = async (page: Page, sel: string) => (await page.locator(sel).first().boundingBox())!;

async function open(page: Page, query: string, start?: 'chat' | 'column'): Promise<void> {
  await mockArt(page);
  if (start) await page.addInitScript((l) => { if (!localStorage.getItem('commandery.settings.v1')) localStorage.setItem('commandery.settings.v1', JSON.stringify({ lane: l, look: 2 })); }, start);
  await page.goto(`/dev/fixtures?${query}`);
  await expect(page.locator('.table-root')).toBeVisible();
}

async function expectClear(page: Page): Promise<void> {
  const hits = await page.evaluate(() => {
    const shown = [...document.querySelectorAll<HTMLElement>('.nx-lane > *')].filter((e) => getComputedStyle(e).visibility !== 'hidden' && e.offsetHeight > 0).map((e) => ({ n: e.className, r: e.getBoundingClientRect() }));
    const under = [...document.querySelectorAll<HTMLElement>('.nx-boards .tile, .nx-id, .oc-card, .cz-one, .nx-now, .nx-opps, .nx-hand .hand-card, .nx-topbar')].map((e) => ({ n: e.className, r: e.getBoundingClientRect() }));
    const off = shown.filter((a) => a.r.bottom > innerHeight + 1 || a.r.right > innerWidth + 1).map((a) => `${a.n} is off the screen`);
    return [...off, ...shown.flatMap((a) => under.filter((b) => Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 1).map((b) => `${a.n} covers ${b.n}`))];
  });
  expect(hits).toEqual([]);
}

test('the button and the C key go through the three settings, and the choice is kept', async ({ page }) => {
  const errs = watchErrors(page);
  await page.setViewportSize({ width: 1440, height: 1020 });
  await open(page, 'f=priority&board=1');
  await expect(button(page)).toHaveAccessibleName('Fold the chat');
  const start = await widths(page);
  await button(page).click();
  await expect(line(page)).toBeVisible();
  await expect(page.getByPlaceholder('Message the table')).toHaveCount(0);
  expect(await widths(page)).toEqual(start);
  await expect(button(page)).toHaveAccessibleName('Fold the whole column');
  await page.keyboard.press('c');
  await expect(page.locator('.nx-fold-column')).toBeVisible();
  expect(await mode(page)).toBe('column');
  const wide = await widths(page);
  for (let i = 0; i < 3; i++) expect(wide[i]!).toBeGreaterThan(start[i]!);
  expect(wide[3]).toBe(start[3]);
  const opps = await box(page, '.nx-opps');
  expect(opps.x + opps.width).toBeGreaterThan(1420);
  await page.reload();
  await expect(page.locator('.nx-fold-column')).toBeVisible();
  await page.keyboard.press('C');
  await expect(page.getByPlaceholder('Message the table')).toBeVisible();
  await page.waitForTimeout(200);
  (await widths(page)).forEach((w, i) => expect(Math.abs(w - start[i]!)).toBeLessThanOrEqual(3));
  await page.getByPlaceholder('Message the table').pressSequentially('cc C');
  await expect(page.getByPlaceholder('Message the table')).toHaveValue('cc C');
  expect(await mode(page)).toBe('open');
  expect(errs).toEqual([]);
});

test('the chat folds from its own corner, keeps a half written message and counts what you missed', async ({ page }) => {
  await open(page, 'f=priority&board=1');
  await page.getByPlaceholder('Message the table').fill('half writ');
  await page.getByRole('button', { name: 'Fold the chat to one line' }).click();
  await expect(line(page)).toHaveAccessibleName('Open the chat and the log');
  const talk = () => page.evaluate(() => window.dispatchEvent(new Event('fixture-talk')));
  await talk();
  await expect(line(page)).toContainText('Bob: hello from Bob');
  await expect(line(page)).toHaveAccessibleName(/, 1 new message$/);
  await talk();
  await expect(line(page)).toHaveAccessibleName(/, 2 new messages$/);
  await line(page).click();
  await expect(page.getByPlaceholder('Message the table')).toHaveValue('half writ');
  await expect(page.locator('.nx-feed')).toContainText('hello from Bob');
  await page.getByRole('button', { name: 'Fold the chat to one line' }).click();
  await expect(line(page)).toHaveAccessibleName('Open the chat and the log');
});

test('the folded column comes in when it is your move and leaves again, and no card changes size', async ({ page }) => {
  const errs = watchErrors(page);
  await open(page, 'f=priority&board=1&come=1', 'column');
  await expect(line(page)).toBeVisible();
  await expect(lane(page).locator('.wt-dock')).toBeHidden();
  const before = await widths(page);
  await expect(page.locator('.decision .btn-hero')).toBeInViewport({ ratio: 1 });
  expect(await widths(page)).toEqual(before);
  await expectClear(page);
  await expect(lane(page).locator('.wt-dock')).toBeHidden({ timeout: 8000 });
  await expect(line(page)).toBeVisible();
  expect(await widths(page)).toEqual(before);
  expect(errs).toEqual([]);
});

test('with the column folded the line opens the chat and its panels, and the fold button closes them', async ({ page }) => {
  await open(page, 'f=spectator', 'column');
  await expect(lane(page).locator('.nx-stack')).toBeHidden();
  await line(page).click();
  await expect(page.locator('.nx-feed')).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: /stat/i }).first().click();
  await expect(page.locator('.nx-extra')).toBeVisible();
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(page.locator('.nx-feed-box')).toBeVisible();
  await expectClear(page);
  await page.getByRole('button', { name: 'Fold the chat to one line' }).click();
  await expect(line(page)).toBeVisible();
  expect(await mode(page)).toBe('column');
});

for (const [width, height] of [[1180, 820], [1366, 768], [1440, 900], [1920, 1080], [980, 690]] as const)
  test(`folded column never covers a card (${width}x${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const q of ['f=priority&board=1&bigstack=1', 'f=chooseTargets&board=1', 'f=payMana&board=1', 'f=declareAttackers&board=1', 'f=declareBlockers&board=1', 'f=mulligan&board=1']) {
      await open(page, q, 'column');
      await expect(decision(page)).toBeVisible();
      await page.waitForTimeout(500);
      await expectClear(page);
      const main = page.locator('.decision .btn-primary').first();
      if (await main.count()) await expect(main, q).toBeInViewport({ ratio: 0.85 });
    }
    if (width === 1440 || width === 1366) {
      await open(page, 'f=priority&board=1&bigstack=1', 'column');
      await expect(page.locator('.nx-top')).toBeInViewport();
    }
  });

test('a pop-up choice covers the whole table, also with the column folded', async ({ page }) => {
  await open(page, 'f=chooseCards&search=5', 'column');
  const back = page.locator('.modal-backdrop');
  await expect(back).toBeVisible();
  const { width, height } = page.viewportSize()!;
  await expect.poll(async () => { const b = (await back.boundingBox())!; return [b.x, b.y, b.width, b.height]; }).toEqual([0, 0, width, height]);
  for (const at of [[60, 60], [width - 60, 200], [300, height - 40], [width - 20, height - 60]] as const) expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.modal-backdrop'), at), at.join()).toBe(true);
});

test('the table menu and Settings have the same choice', async ({ page }) => {
  await open(page, 'f=priority&board=1');
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByLabel('Right-hand column').selectOption('column');
  await expect(page.locator('.nx-fold-column')).toBeVisible();
  await page.goto('/settings');
  await expect(page.getByLabel('Right-hand column')).toHaveValue('column');
  await page.getByLabel('Right-hand column').selectOption('chat');
  await page.goto('/dev/fixtures?f=priority&board=1');
  await expect(page.locator('.nx-fold-chat .nx-folded')).toBeVisible();
});

for (const [name, width, height] of [['phone', 390, 844], ['upright tablet', 820, 1180]] as const)
  test(`${name}: keeps its own layout`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, 'f=priority&board=1', 'column');
    await expect(button(page)).toHaveCount(0);
    await expect(line(page)).toHaveCount(0);
    await expect(page.locator('.decision .btn-hero')).toBeVisible();
    await page.keyboard.press('c');
    expect(await mode(page)).toBe('column');
  });

test('real game with the column folded: playable, and sizes hold', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await page.addInitScript(() => localStorage.setItem('commandery.settings.v1', JSON.stringify({ lane: 'column', look: 2 })));
  await page.addInitScript(() => {
    const w = window as unknown as { seen: Record<string, number[]> };
    w.seen = {};
    setInterval(() => {
      for (const s of document.querySelectorAll<HTMLElement>('.nx-seat')) {
        const n = Number(s.querySelector<HTMLElement>('.nx-fit')?.style.getPropertyValue('--fw'));
        const list = (w.seen[s.dataset.player!] ??= []);
        if (n && list.at(-1) !== n) list.push(n);
      }
    }, 50);
  });
  await startPracticeGame(page);
  const end = Date.now() + 20_000;
  while (Date.now() < end) {
    await decision(page).getByRole('button', { name: /^(Pass(?! until)|Yes, pass|No blocks|Confirm|Put |Discard|Choose none)/ }).first().click({ timeout: 400 }).catch(() => {});
    await page.waitForTimeout(80);
  }
  await expect(line(page)).not.toHaveText('Chat and log');
  await expectClear(page);
  for (const [who, list] of Object.entries(await page.evaluate(() => (window as unknown as { seen: Record<string, number[]> }).seen))) expect(list.filter((n, i) => i > 1 && n > list[i - 1]!), `${who}: ${list.join(' > ')}`).toEqual([]);
  expect(errs).toEqual([]);
});
