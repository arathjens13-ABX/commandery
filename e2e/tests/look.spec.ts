// The site's look: the default theme, its Color and Dark/Light switches, the deck block, and every way to play from it.
import { expect, test, type Page } from '@playwright/test';
import { decision, mockArt, watchErrors } from './helpers';

const html = (page: Page) => page.locator('html');
const css = (page: Page, sel: string, prop: string) => page.locator(sel).first().evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);

test('a new visitor gets black and white with the deck block in the deck color, and the switches stick', async ({ page }) => {
  await mockArt(page);
  const errs = watchErrors(page);
  await page.goto('/');
  await expect(html(page)).toHaveAttribute('data-app-theme', 'clean');
  await expect(html(page)).toHaveAttribute('data-color', 'deck');
  await expect(page.locator('.dh-stats')).toContainText('100');
  expect(await css(page, 'body', 'background-color')).toBe('rgb(0, 0, 0)');
  expect(await css(page, '.deck-hero', 'background-color')).not.toBe('rgb(0, 0, 0)');

  const color = page.getByRole('group', { name: 'Color' });
  await color.getByRole('button', { name: 'Off' }).click();
  expect(await css(page, '.deck-hero', 'background-color')).toBe('rgb(0, 0, 0)');
  await page.getByRole('group', { name: 'Dark or light' }).getByRole('button', { name: 'Light' }).click();
  expect(await css(page, 'body', 'background-color')).toBe('rgb(255, 255, 255)');
  await page.reload();
  await expect(html(page)).toHaveAttribute('data-mode', 'light');
  await expect(html(page)).toHaveAttribute('data-color', 'off');
  await page.getByRole('group', { name: 'Color' }).getByRole('button', { name: 'Full' }).click();
  expect(await css(page, 'body', 'background-color')).not.toBe('rgb(255, 255, 255)');
  expect(errs).toEqual([]);
});

test('someone still on the old default moves to the new look; a theme they picked stays', async ({ browser }) => {
  for (const [saved, expected] of [
    ['starfall', 'clean'],
    ['atlas', 'atlas'],
  ] as const) {
    const page = await browser.newPage();
    await mockArt(page);
    await page.addInitScript((t) => localStorage.setItem('commandery.settings.v1', JSON.stringify({ appTheme: t })), saved);
    await page.goto('/');
    await expect(html(page)).toHaveAttribute('data-app-theme', expected);
    await page.close();
  }
});

test('another deck on the strip changes the name, the color and the deck you sit down with', async ({ page }) => {
  await mockArt(page);
  await page.goto('/');
  await expect(page.locator('.dh-stats')).toContainText('100');
  const before = await css(page, '.deck-hero', 'background-color');
  const second = page.locator('.ds-deck').nth(1);
  const name = (await second.innerText()).trim().split('\n').pop()!;
  await second.click();
  await expect(page.locator('.dh-name')).toHaveText(name);
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => css(page, '.deck-hero', 'background-color')).not.toBe(before);
  const commander = (await page.locator('.dh-sub > span').first().innerText()).split(' + ')[0]!;
  await page.getByRole('button', { name: /^Host a table/ }).first().click();
  await page.getByRole('button', { name: /^Open the table/ }).click();
  await expect(page.locator('.plate-me')).toContainText(commander);
});

test('queue from the deck block, then leave it', async ({ page }) => {
  await mockArt(page);
  await page.goto('/');
  await page.getByRole('button', { name: /^Find a pod/ }).click();
  await page.getByRole('group', { name: 'Players' }).getByRole('button', { name: '3' }).click();
  await page.getByRole('button', { name: /^Join the queue/ }).click();
  await expect(page.locator('.play-searching')).toContainText('Finding a 3-player pod');
  await page.getByRole('button', { name: /^Leave queue/ }).click();
  await expect(page.getByRole('button', { name: /^Play vs 3 bots/ })).toBeEnabled();
});

test('the table follows the site: white page, light table, readable prompt', async ({ page }) => {
  await mockArt(page);
  await page.addInitScript(() => localStorage.setItem('commandery.settings.v1', JSON.stringify({ look: 2, lightMode: 'light' })));
  await page.goto('/');
  await page.getByRole('button', { name: /^Play vs 3 bots/ }).click();
  await page.waitForURL(/\/game\//);
  await expect(decision(page)).toContainText(/Keep this hand/, { timeout: 30_000 });
  expect(await css(page, '.decision', 'background-color')).toBe('rgb(255, 255, 255)');
  // each player keeps their own color
  const seats = await page.locator('.nx-opps .nx-id-text strong').evaluateAll((els) => els.map((e) => getComputedStyle(e).color));
  expect(new Set(seats).size).toBe(3);
});

test('a dialog opened from the deck block is readable in light mode', async ({ page }) => {
  await mockArt(page);
  await page.addInitScript(() => localStorage.setItem('commandery.settings.v1', JSON.stringify({ look: 2, lightMode: 'light' })));
  await page.goto('/');
  await page.getByRole('button', { name: /^Host a table/ }).first().click();
  expect(await css(page, '.modal-title', 'color')).toBe(await css(page, 'body', 'color'));
});

test('dialogs open in the middle of the window, also when the page is long and scrolled', async ({ page }) => {
  await mockArt(page);
  for (const [w, h] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/');
    await expect(page.locator('.dh-stats')).toContainText('100');
    await page.waitForTimeout(500); // the page's entry animation
    for (const name of [/^Host a table/, /^All decks/]) {
      await page.getByRole('button', { name }).first().click();
      const dialog = page.getByRole('dialog');
      await page.waitForTimeout(300);
      const box = (await dialog.boundingBox())!;
      expect(box.y, `${name} at ${w}px`).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `${name} at ${w}px`).toBeLessThanOrEqual(h);
      expect(Math.abs(box.y + box.height / 2 - h / 2), `${name} is centred at ${w}px`).toBeLessThan(8);
      await dialog.getByRole('button', { name: 'Close dialog' }).click(); // not under the top bar
      await expect(dialog).toHaveCount(0);
    }
  }
});

test("the commander's whole painting shows on every screen size, on the lobby and the deck page", async ({ browser }) => {
  for (const [width, height] of [[1920, 1080], [1440, 900], [820, 1100], [390, 844]] as const) {
    const page = await browser.newPage({ viewport: { width, height } });
    await mockArt(page);
    await page.addInitScript(() => {
      const deck = { id: 'art', name: 'Art', format: 'commander', commanders: ['The Ur-Dragon'], cards: [{ name: 'Mountain', count: 99 }], updatedAt: 1 };
      localStorage.setItem('commandery.decks.v1', JSON.stringify([deck]));
      localStorage.setItem('commandery.currentDeck', JSON.stringify(deck.id));
    });
    for (const path of ['/', '/decks']) {
      await page.goto(path);
      if (path === '/decks') await expect(page.getByRole('button', { name: 'Play this deck' })).toBeVisible();
      if (path === '/decks' && width > 700) await expect(page.getByRole('combobox', { name: /^Search cards/ })).toBeFocused();
      const box = (await page.locator('.dh-arts').boundingBox())!;
      expect(box.width / box.height, `${path} at ${width}`).toBeGreaterThan(1.2); // a little narrower where the text beside it is tall
      expect(box.width / box.height, `${path} at ${width}`).toBeLessThan(path === '/' ? 1.45 : 2.4); // the phone deck page shows a shorter strip
      expect(await page.evaluate(() => scrollY), `${path} at ${width} opens at the top`).toBe(0);
    }
    await page.close();
  }
});
