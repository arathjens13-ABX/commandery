// Playmats with commander art
import { expect, test, type Page } from './base';
import { decision, mockArt, startPracticeGame, watchErrors } from './helpers';

const mats = (page: Page) => page.locator('.seat > .mat');
const shown = (page: Page) => page.locator('.seat:has(> .mat .mat-near)');
const loaded = (page: Page) => expect.poll(() => page.locator('.mat-near').evaluateAll((e) => e.length > 0 && (e as HTMLImageElement[]).every((i) => i.naturalWidth > 0))).toBe(true);
const settings = (page: Page, s: object) => page.addInitScript((v) => localStorage.setItem('commandery.settings.v1', v), JSON.stringify({ look: 2, ...s }));

async function open(page: Page, query: string): Promise<void> {
  await page.goto(`/dev/fixtures?${query}&f=priority&foes=3&cmdr=ready`);
  await expect(page.locator('.table-root')).toBeVisible();
}

async function paint(page: Page, color: string): Promise<void> {
  await mockArt(page);
  await page.route(/art_crop/, (r) => r.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="626" height="457"><rect width="626" height="457" fill="${color}"/></svg>` }));
}

test('a real game: every board has its commander, and the menu turns them off for good', async ({ page }) => {
  await mockArt(page);
  const errs = watchErrors(page);
  await startPracticeGame(page);
  await expect(shown(page)).toHaveCount(2);
  await loaded(page);
  const pick = async (v: string) => {
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByLabel('Commander playmats').selectOption(v);
    await page.keyboard.press('Escape');
  };
  await pick('mine');
  await expect(shown(page)).toHaveCount(1);
  await expect(page.locator('.pos-me > .mat')).toHaveCount(1);
  await pick('off');
  await expect(mats(page)).toHaveCount(0);
  await page.reload();
  await expect(decision(page)).toBeVisible();
  await expect(mats(page)).toHaveCount(0);
  await page.goto('/settings');
  await page.getByLabel('Commander playmats').selectOption('all');
  await page.goBack();
  await expect(shown(page)).toHaveCount(2);
  expect(errs).toEqual([]);
});

test('two commanders share the mat; a signature spell does not', async ({ page }) => {
  await mockArt(page);
  await open(page, 'pair=1&partner=1');
  for (const s of await page.locator('.seat').all()) await expect(s.locator('.mat-half')).toHaveCount(2);
  await page.goto('/dev/fixtures?f=priority&oath=ready');
  await expect(page.locator('.pos-me > .mat .mat-half')).toHaveCount(1);
});

test('it stays when the commander leaves the command zone', async ({ page }) => {
  await mockArt(page);
  for (const at of ['battlefield', 'hand', 'library', 'exile']) {
    await open(page, `at=${at}`);
    await expect(shown(page)).toHaveCount(4);
  }
});

test('text-only cards and the high contrast theme have none', async ({ browser }) => {
  for (const s of [{ textOnly: true }, { tableTheme: 'contrast' }]) {
    const page = await browser.newPage();
    await mockArt(page);
    await settings(page, s);
    await open(page, 'board=1');
    await expect(page.locator('.pos-me')).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.locator('.mat-near')).toHaveCount(0);
    await page.close();
  }
});

for (const [width, height] of [[1920, 1080], [1440, 900], [1180, 820], [820, 1180]] as const)
  test(`the boards are the same size with and without (${width}x${height})`, async ({ page }) => {
    await mockArt(page);
    await page.setViewportSize({ width, height });
    const boxes = async () => {
      await page.waitForTimeout(600);
      return page.locator('.seat, .nx-id, .nx-fit .tile, .oc-card, .cz .tile').evaluateAll((e) => e.map((x) => { const r = x.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(); }));
    };
    await open(page, 'board=1');
    await loaded(page);
    const on = await boxes();
    for (const box of await mats(page).evaluateAll((e) => e.map((m) => [m.getBoundingClientRect(), m.parentElement!.getBoundingClientRect()].map((r) => [r.left, r.top, r.right, r.bottom])))) {
      const [mat, seat] = box as [number[], number[]];
      expect(mat[0]! >= seat[0]! && mat[1]! >= seat[1]! && mat[2]! <= seat[2]! && mat[3]! <= seat[3]!).toBe(true);
    }
    await page.evaluate(() => localStorage.setItem('commandery.settings.v1', JSON.stringify({ look: 2, playmats: 'off' })));
    await open(page, 'board=1');
    await expect(mats(page)).toHaveCount(0);
    expect(await boxes()).toEqual(on);
  });

test('clicks go to the board, not the mat', async ({ page }) => {
  await mockArt(page);
  await open(page, 'board=1');
  await loaded(page);
  const top = await page.locator('.pos-me > .mat').evaluate((m) => { const r = m.getBoundingClientRect(); return document.elementFromPoint(r.right - 20, r.top + r.height / 2)!.closest('.mat') !== null; });
  expect(top).toBe(false);
});

for (const [light, color] of [['dark', '#fff'], ['light', '#000']] as const)
  for (const phone of [false, true])
    test(`words stay readable over a ${color} painting (${light}${phone ? ', phone' : ''})`, async ({ page }) => {
      await paint(page, color);
      await page.setViewportSize(phone ? { width: 390, height: 1100 } : { width: 1440, height: 900 });
      await settings(page, { lightMode: light });
      await open(page, 'board=1&cmdr=mana');
      await loaded(page);
      await page.waitForTimeout(400);
      const words = page.locator(phone ? '.pos-me .seat-nm, .pos-me .life, .cz-why' : '.pos-me .bz-label, .cz-why, .pos-opp .nx-id-text span, .pos-opp .nx-stat');
      const ink = await words.evaluateAll((e) => e.filter((x) => x.getClientRects().length).map((x) => { const r = x.getBoundingClientRect(); return { say: x.textContent, color: getComputedStyle(x).color, x: r.x, y: r.y, w: r.width, h: r.height }; }));
      expect(ink.length).toBeGreaterThan(2);
      await page.addStyleTag({ content: '.seat > :not(.mat) { visibility: hidden !important; } .seat > :not(.mat) * { visibility: hidden !important; }' });
      const png = (await page.screenshot({ scale: 'css' })).toString('base64');
      const ratios = await page.evaluate(async ({ png, ink }) => {
        const img = new Image();
        img.src = `data:image/png;base64,${png}`;
        await img.decode();
        const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d')!;
        const rgb = (s: string) => { c.fillStyle = '#000'; c.fillStyle = s; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
        const lum = (p: number[]) => { const [r, g, b] = p.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
        return ink.map((w) => {
          const a = lum(rgb(w.color));
          c.drawImage(img, 0, 0);
          const b = lum([...c.getImageData(Math.round(w.x + w.w / 2), Math.round(w.y + w.h / 2), 1, 1).data]);
          return { say: w.say, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
        });
      }, { png, ink });
      for (const r of ratios) expect(r.ratio, r.say ?? '').toBeGreaterThanOrEqual(4.5);
    });

test('on a phone the painting keeps its size while the board fills up', async ({ page }) => {
  await mockArt(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const size = async (query: string) => {
    await open(page, query);
    await loaded(page);
    return page.locator('.pos-me .mat-near').evaluate((e) => [(e as HTMLElement).offsetWidth, (e as HTMLElement).offsetHeight, (e as HTMLElement).offsetTop]);
  };
  expect(await size('board=1')).toEqual(await size('board=0'));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
