// Cards on the boards keep one size: turns, tapping, combat and card movement never zoom them.
import { expect, test, type Page } from '@playwright/test';
import { decision, startPracticeGame, watchErrors } from './helpers';

/** Placeholder art for every card, so boards are drawn as cards and not as text. */
async function mockArt(page: Page): Promise<void> {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="488" height="680"><rect width="488" height="680" fill="#4a5568"/></svg>';
  await page.route(/scryfall\.(com|io)/, (r) => {
    if (!r.request().url().includes('/cards/collection')) return r.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg });
    const ids = (r.request().postDataJSON() as { identifiers: { id?: string; name?: string; set?: string; collector_number?: string }[] }).identifiers;
    const image_uris = Object.fromEntries(['small', 'normal', 'large', 'png', 'art_crop', 'border_crop'].map((k) => [k, 'https://cards.scryfall.io/x.jpg']));
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ object: 'list', not_found: [], data: ids.map((x, n) => ({ object: 'card', id: x.id ?? `x${n}`, name: x.name ?? 'Card', set: x.set, collector_number: x.collector_number, image_uris })) }) });
  });
}

/** Records every card size each board is drawn at, from the first frame on. */
async function record(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { sizes: Record<string, number[]> };
    w.sizes = {};
    const tick = () => {
      for (const seat of document.querySelectorAll<HTMLElement>('.nx-seat')) {
        const n = Number(seat.querySelector<HTMLElement>('.nx-fit')?.style.getPropertyValue('--fw'));
        const list = (w.sizes[seat.dataset.player!] ??= []);
        if (n && list.at(-1) !== n) list.push(n);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
const sizes = (page: Page) => page.evaluate(() => (window as unknown as { sizes: Record<string, number[]> }).sizes);

test('combat, deaths and moving cards never resize a board', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await record(page);
  for (const demo of ['battle=1', 'glide=1', 'hits=1']) {
    await page.goto(`/dev/fixtures?f=priority&${demo}`);
    await page.waitForTimeout(demo.startsWith('hits') ? 7000 : 11_000);
    for (const [who, list] of Object.entries(await sizes(page))) expect(list, `${demo} ${who}`).toHaveLength(1);
  }
  expect(errs).toEqual([]);
});

for (const [w, h] of [[1440, 900], [1366, 768], [1920, 1080], [820, 1180]] as const)
  test(`every opponent's cards are one size, whoever's turn it is (${w}x${h})`, async ({ page }) => {
    await mockArt(page);
    await page.setViewportSize({ width: w, height: h });
    const seen = new Set<string>();
    for (const active of [0, 1, 2, 3]) {
      await page.goto(`/dev/fixtures?f=priority&board=1&active=${active}`);
      await expect(page.locator('.nx-seat')).toHaveCount(4);
      await page.waitForTimeout(300);
      seen.add(await page.locator('.nx-opps .nx-fit').evaluateAll((f) => f.map((e) => (e as HTMLElement).style.getPropertyValue('--fw')).join()));
    }
    expect([...seen]).toHaveLength(1);
  });

test('the old "enlarge the active board" default is switched off once, and stays a choice', async ({ page }) => {
  await mockArt(page);
  await page.addInitScript(() => { if (!localStorage.getItem('commandery.settings.v1')) localStorage.setItem('commandery.settings.v1', JSON.stringify({ expandActive: true, look: 2 })); });
  await page.goto('/settings');
  const box = page.getByRole('checkbox', { name: /Widen the active opponent/ });
  await expect(box).not.toBeChecked();
  await box.check();
  await page.reload();
  await expect(box).toBeChecked();
});

test('real game: cards hold their size over several turns', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await record(page);
  await startPracticeGame(page);
  const end = Date.now() + 25_000;
  while (Date.now() < end) {
    await decision(page).getByRole('button', { name: /^(Pass(?! until)|Yes, pass|No blocks|Confirm)/ }).first().click({ timeout: 400 }).catch(() => {});
    await page.waitForTimeout(80);
  }
  // a board that fills up may step down; it must never swing back and forth
  for (const [who, list] of Object.entries(await sizes(page))) {
    const ups = list.filter((n, i) => i > 1 && n > list[i - 1]!);
    expect(ups, `${who}: ${list.join(' > ')}`).toEqual([]);
    expect(list.length, `${who}: ${list.join(' > ')}`).toBeLessThanOrEqual(4);
  }
  expect(errs).toEqual([]);
});
