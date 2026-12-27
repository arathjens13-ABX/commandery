// Cards always have art: tokens are whole cards (not little text boxes), and a card keeps its picture in the graveyard.
import { expect, test, type Page, type Route } from './base';

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const PIC = '<svg xmlns="http://www.w3.org/2000/svg" width="488" height="680"><rect width="488" height="680" fill="#4a7568"/></svg>';

async function art(page: Page, broken: RegExp | null, missing = false): Promise<void> {
  await page.route(/api\.scryfall\.com/, (r: Route) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const { identifiers } = r.request().postDataJSON() as { identifiers: { set?: string; collector_number?: string; name?: string }[] };
    const data = missing ? [] : identifiers.filter((i) => i.set).map((i) => {
      const url = (size: string) => `https://cards.scryfall.io/${size}/front/${i.set}-${encodeURIComponent(i.collector_number!)}.jpg`;
      return { ...i, artist: 'Someone', image_uris: { small: url('small'), normal: url('normal'), large: url('large') } };
    });
    return r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ data }) });
  });
  await page.route(/cards\.scryfall\.io/, (r) => (broken?.test(r.request().url()) ? r.abort() : r.fulfill({ status: 200, contentType: 'image/svg+xml', body: PIC })));
}
const table = async (page: Page, q: string) => {
  await page.goto(`/dev/fixtures?f=${q}`);
  await expect(page.locator('.perm .tile').first()).toBeVisible();
};

test('graveyard cards keep their picture when the small size fails to load', async ({ page }) => {
  await art(page, /\/small\//);
  await table(page, 'priority');
  const face = page.locator('.nx-seat-me .zpile-gy .zpile-face');
  await expect(face.locator('.card-img img')).toBeVisible();
  await page.locator('.pos-opp').first().getByRole('button', { name: /^Graveyard/ }).click();
  await expect(page.locator('.modal .card-img').first()).toBeVisible();
  await expect(page.locator('.modal .card-text')).toHaveCount(0);
});

test('tokens are card-sized, with art, even when no picture can be found', async ({ page }) => {
  await art(page, null, true);
  await page.route('**/data/tokens.client.json', async (r) => {
    const all = (await (await r.fetch()).json()) as { image?: { pic?: object } }[];
    return r.fulfill({ json: all.map((t) => ({ ...t, image: t.image && { ...t.image, pic: undefined } })) });
  });
  await table(page, 'priority&glide=1');
  const token = page.locator('.perm .tile[aria-label^="Spirit"]').first();
  await expect(token).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.perm .tile-chip')).toHaveCount(0);
  await expect(token.locator('.card-art-pic svg')).toBeVisible();
  const box = await token.locator('.card').evaluate((e) => ({ w: (e as HTMLElement).offsetWidth, h: (e as HTMLElement).offsetHeight }));
  expect(box.h).toBeGreaterThan(box.w * 1.3);
  await page.screenshot({ path: 'test-results/no-pictures.png' });
});

test('a token that was never printed shows a borrowed painting under its own name', async ({ page }) => {
  await art(page, null);
  await page.route('**/data/tokens.client.json', async (r) => {
    const all = (await (await r.fetch()).json()) as { id: string; image?: object }[];
    return r.fulfill({ json: all.map((t) => (t.id === 'w_1_1_spirit_flying' ? { ...t, image: { ...t.image, borrowed: true } } : t)) });
  });
  await table(page, 'priority&glide=1');
  const token = page.locator('.perm .tile[aria-label^="Spirit"]').first();
  await expect(token.locator('.card-art-pic img')).toBeVisible({ timeout: 20_000 });
  await expect(token.locator('.card-art-pic img')).toHaveAttribute('src', /art_crop/);
  await expect(token.locator('.card-name')).toHaveText('Spirit');
});
