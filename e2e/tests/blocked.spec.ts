// Card art comes from another company's site (Scryfall). A work VPN, an ad blocker or an outage can block its lookups, its pictures or
// both, and can refuse them or leave them hanging. Whatever happens, the site has to stay readable and playable.
import { expect, test, type Page, type Route } from '@playwright/test';
import { decision } from './helpers';

const API = /api\.scryfall\.com/;
const PICTURES = /cards\.scryfall\.io/;
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="488" height="680"><rect width="488" height="680" fill="#4a5568"/></svg>';
const refuse = (r: Route) => r.abort();
const hang = () => {};
const picture = (r: Route) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: PICTURE });

/** Answers lookups like Scryfall does. */
const lookup = (artist: string) => (r: Route) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
  const { identifiers } = r.request().postDataJSON() as { identifiers: { set: string; collector_number: string }[] };
  const url = (size: string, i: { set: string; collector_number: string }) => `https://cards.scryfall.io/${size}/front/${i.set}-${encodeURIComponent(i.collector_number)}.jpg`;
  const data = identifiers.map((i) => ({ ...i, artist, image_uris: { small: url('small', i), normal: url('normal', i), large: url('large', i) } }));
  return r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ data }) });
};

/** Pictures on screen that did not load: what a player sees as a torn or empty card. */
const torn = (page: Page) => page.locator('img').evaluateAll((els) => (els as HTMLImageElement[]).filter((e) => e.complete && !e.naturalWidth && e.getClientRects().length).length);

async function siteWorksWithoutArt(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.dh-stats')).toContainText('100');
  await expect(page.locator('.dh-noart')).toBeVisible();
  await expect(page.locator('.dh-art')).toHaveCount(0);
  await expect.poll(() => torn(page)).toBe(0);
  await expect(page.locator('.ds-deck .portrait-face b').first()).toBeVisible();
  await page.getByRole('button', { name: /^Play vs 3 bots/ }).click();
  await page.waitForURL(/\/game\//);
  await expect(decision(page)).toContainText(/Keep this hand/, { timeout: 30_000 });
  await expect(page.locator('.wt-hand .card-text').first()).toBeVisible();
  await expect.poll(() => torn(page)).toBe(0);
}

test('everything from Scryfall refused', async ({ page }) => {
  await page.route(API, refuse);
  await page.route(PICTURES, refuse);
  await siteWorksWithoutArt(page);
});

test('Scryfall never answers', async ({ page }) => {
  await page.route(API, hang);
  await page.route(PICTURES, hang);
  await siteWorksWithoutArt(page);
});

test('lookups work but the pictures are blocked: cards become text, and the site says why', async ({ page }) => {
  await page.route(API, lookup('Someone'));
  await page.route(PICTURES, refuse);
  await siteWorksWithoutArt(page);
  await page.goto('/cards');
  await expect(page.locator('.image-notice')).toBeVisible();
  await page.unroute(PICTURES);
  await page.route(PICTURES, picture);
  await page.locator('.image-notice').getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('.image-notice')).toHaveCount(0);
});

test('art saved by an earlier visit still shows when lookups are blocked', async ({ page }) => {
  await page.route(API, lookup('Someone'));
  await page.route(PICTURES, picture);
  await page.goto('/');
  await expect(page.locator('.dh-art img')).toBeVisible();
  await page.waitForTimeout(2500); // saved to the browser a moment later
  // make it look like art saved before the credit line existed: the site looks those up again
  await page.evaluate(
    () =>
      new Promise<void>((done, fail) => {
        const open = indexedDB.open('commandery');
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('images', 'readwrite');
          const walk = tx.objectStore('images').openCursor();
          walk.onsuccess = () => {
            const at = walk.result;
            if (!at) return;
            const { artist: _, ...rest } = at.value;
            at.update(rest);
            at.continue();
          };
          tx.oncomplete = () => done();
        };
      }),
  );
  await page.unroute(API);
  await page.route(API, refuse);
  const asked = page.waitForRequest(API);
  await page.reload();
  await asked;
  await expect(page.locator('.dh-art img')).toBeVisible();
  await page.waitForTimeout(16_000); // and stays after the site gives up on the lookup
  await expect(page.locator('.dh-art img')).toBeVisible();
});

test('a card list download that is cut off is tried again, and never swapped for the sample cards', async ({ page, browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'cuts off a download made by a worker');
  let asked = 0;
  await page.route('**/data/cards.client.json', (r) => (++asked === 1 ? r.abort('connectionreset') : r.continue()));
  await page.goto('/cards');
  await expect(page.getByText(/^\d{2},\d{3} cards/)).toBeVisible({ timeout: 30_000 });
  expect(asked).toBe(2);

  // never comes through: says so, and the next search after the connection is back works without a reload
  let down = true;
  const fresh = await browser.newContext();
  const other = await fresh.newPage();
  await other.route('**/data/cards.client.json', (r) => (down ? r.abort('connectionreset') : r.continue()));
  await other.goto('/cards');
  await expect(other.getByText('The card list could not be downloaded')).toBeVisible({ timeout: 30_000 });
  await expect(other.getByText('SAMPLE')).toHaveCount(0);
  down = false;
  await other.getByRole('searchbox').or(other.getByPlaceholder(/search/i)).first().fill('sol ring');
  await expect(other.getByText(/^\d+ cards?/)).toBeVisible({ timeout: 30_000 });
  await fresh.close();
});
