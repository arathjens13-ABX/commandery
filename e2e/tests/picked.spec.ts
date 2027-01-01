import { expect, test, type Locator, type Page } from './base';
import { decision, handNames, mockArt, startPracticeGame, untilMyMain, watchErrors } from './helpers';

const PICK = 'rgb(63, 220, 255)';
const shadow = (l: Locator) => l.evaluate((e) => getComputedStyle(e).boxShadow);
const open = async (page: Page, query: string) => {
  await page.goto(`/dev/fixtures?f=${query}`);
  await expect(page.locator('.decision').first()).toBeVisible();
};
async function expectPicked(tile: Locator, on: boolean): Promise<void> {
  await expect(tile).toHaveAttribute('aria-pressed', String(on));
  await expect(tile.locator('.pick-mark')).toHaveCount(on ? 1 : 0);
  if (on) await expect.poll(() => shadow(tile)).toContain(PICK);
  else await expect.poll(() => shadow(tile)).not.toContain(PICK);
}

for (const [name, size] of [['computer', { width: 1440, height: 900 }], ['tablet', { width: 820, height: 1180 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`a card picked in a search window stands out (${name})`, async ({ page }) => {
    const errs = watchErrors(page);
    await mockArt(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize(size);
    await open(page, 'chooseCards&search=2');
    const tiles = page.locator('.modal .tile');
    await expectPicked(tiles.nth(1), false);
    await tiles.nth(1).click();
    await tiles.nth(2).click();
    await expectPicked(tiles.nth(1), true);
    await expectPicked(tiles.nth(2), true);
    await expectPicked(tiles.nth(0), false);
    await expect(page.locator('.modal-foot .picked-names')).toContainText((await tiles.nth(1).getAttribute('aria-label'))!);
    await tiles.nth(1).click();
    await expectPicked(tiles.nth(1), false);
    expect(errs).toEqual([]);
  });
}

test('a one-card search moves the mark to the newest pick', async ({ page }) => {
  await mockArt(page);
  await open(page, 'chooseCards&search=1');
  const tiles = page.locator('.modal .tile');
  await tiles.nth(0).click();
  await tiles.nth(3).click();
  await expectPicked(tiles.nth(0), false);
  await expectPicked(tiles.nth(3), true);
});

test('picking from the hand and picking a target use the same mark', async ({ page }) => {
  await mockArt(page);
  await open(page, 'chooseCards&board=1');
  const card = page.locator('.wt-hand .tile').first();
  await card.click();
  await expectPicked(card, true);
  await open(page, 'chooseTargets&board=1');
  const id = await page.locator('.nx .tile.hl-target').first().getAttribute('data-id');
  const target = page.locator(`.nx .tile[data-id="${id}"]`).first();
  await target.click();
  await expectPicked(target, true);
});

test('the mark never looks like "playable", whatever the look', async ({ page }) => {
  await mockArt(page);
  await open(page, 'chooseCards&board=1');
  const card = page.locator('.wt-hand .tile').first();
  await card.click();
  for (const look of [{ appTheme: 'clean', lightMode: 'dark' }, { appTheme: 'clean', lightMode: 'light', colorLevel: 'full' }, ...['starfall', 'codex', 'forge', 'atlas'].map((appTheme) => ({ appTheme }))]) {
    for (const tableTheme of ['clean', 'starfall', 'stone', 'ember', 'contrast', 'commander']) {
      await page.evaluate((s) => {
        const { appTheme, lightMode, colorLevel, tableTheme } = s as Record<string, string>;
        const d = document.documentElement.dataset;
        d.appTheme = appTheme;
        if (lightMode) d.mode = lightMode;
        if (colorLevel) d.color = colorLevel;
        document.querySelectorAll<HTMLElement>('.wt').forEach((e) => (e.dataset.wtTheme = tableTheme));
      }, { ...look, tableTheme });
      await expectPicked(card, true);
    }
  }
});

test('keyboard: Enter picks the card you tabbed to, and confirms after a mouse pick', async ({ page }) => {
  await mockArt(page);
  await open(page, 'chooseCards&search=1');
  const tiles = page.locator('.modal .tile');
  await page.locator('.picker-types .chip').last().focus();
  await page.keyboard.press('Tab');
  await expect(tiles.nth(0)).toBeFocused();
  await page.keyboard.press('Enter');
  await expectPicked(tiles.nth(0), true);
  await expect(page.locator('.dev-out')).not.toContainText('lib0');
  await tiles.nth(1).click();
  await page.keyboard.press('Enter');
  await expect(page.locator('.dev-out')).toContainText('"cards"');
});

test('real game: the card marked in a library search is the one that reaches the hand', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await startPracticeGame(page);
  await untilMyMain(page);
  const before = await handNames(page);
  await page.locator('.nx-seat-me').getByText('Library', { exact: false }).first().click({ button: 'right' });
  await page.getByText('Search your library', { exact: true }).click();
  const tiles = page.locator('.modal .tile');
  await expect(tiles.first()).toBeVisible();
  await tiles.nth(5).click();
  await expectPicked(tiles.nth(5), true);
  await expect(page.locator('.modal .pick-mark')).toHaveCount(1);
  const name = (await tiles.nth(5).getAttribute('aria-label'))!;
  await page.locator('.modal-foot').getByRole('button', { name: /^(Confirm|Put into your hand)/ }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect.poll(async () => (await handNames(page)).filter((n) => n === name).length).toBe(before.filter((n) => n === name).length + 1);
  await expect(decision(page)).toContainText('You have priority');
  await expect(page.locator('.pick-mark')).toHaveCount(0);
  expect(errs).toEqual([]);
});

for (const [name, size] of [['computer', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`several cards in one window: what no longer fits is greyed out and says why (${name})`, async ({ page }) => {
    const errs = watchErrors(page);
    await mockArt(page);
    await page.setViewportSize(size);
    await open(page, 'chooseCards&search=5&rule=names');
    await expect(page.locator('.modal .pick-rule')).toHaveText('Each card must have a different name');
    const tiles = page.locator('.modal .tile');
    const names = await tiles.evaluateAll((l) => l.map((e) => e.getAttribute('aria-label')));
    const twin = names.indexOf(names[0]!, 1);
    const other = names.findIndex((n) => n !== names[0]);
    expect(twin).toBeGreaterThan(0);
    await tiles.nth(0).click();
    await expect(tiles.nth(twin)).toHaveClass(/hl-nofit/);
    await expect(tiles.nth(twin)).toContainText('same name');
    await expect(tiles.nth(other)).not.toHaveClass(/hl-nofit/);
    await tiles.nth(twin).click({ force: true });
    await expectPicked(tiles.nth(twin), false);
    await expect(page.locator('.toast')).toContainText('same name');
    await tiles.nth(other).click();
    await expectPicked(tiles.nth(other), true);
    await tiles.nth(0).click();
    await expect(tiles.nth(twin)).not.toHaveClass(/hl-nofit/);
    await tiles.nth(twin).click();
    await expect(page.locator('.modal .pick-mark')).toHaveCount(2);
    await page.locator('.modal-foot').getByRole('button', { name: /^(Confirm|Put into your hand)/ }).click();
    await expect(page.locator('.dev-out')).toContainText('"cards"');
    expect(errs).toEqual([]);
  });
}

test('a total is counted up as you pick', async ({ page }) => {
  await mockArt(page);
  await open(page, 'chooseCards&search=14&rule=total');
  const tile = (n: number) => page.locator(`.modal .tile[data-id="lib${n}"]`);
  await tile(4).click();
  await expect(page.locator('.modal .pick-rule')).toHaveText('Total mana value 6 or less (4 so far)');
  await expect(tile(3)).toHaveClass(/hl-nofit/);
  await expect(tile(2)).not.toHaveClass(/hl-nofit/);
});

test('real game: Tiamat finds five Dragons from one window', async ({ page }) => {
  test.setTimeout(120_000);
  const errs = watchErrors(page);
  await mockArt(page);
  const dragons = ['Shivan Dragon', 'Furnace Whelp', 'Dragon Whelp', 'Bogardan Hellkite', 'Steel Hellkite', 'Thunder Dragon'];
  await page.addInitScript((deck) => {
    localStorage.setItem('commandery.decks.v1', JSON.stringify([deck]));
    localStorage.setItem('commandery.currentDeck', JSON.stringify(deck.id));
  }, { id: 'tia', name: 'Dragons', format: 'commander', commanders: ['Tiamat'], cards: [...dragons.map((name) => ({ name, count: 1 })), ...['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].map((name, i) => ({ name, count: i ? 19 : 17 }))], updatedAt: Date.now() });
  await startPracticeGame(page, 'Easy');
  await untilMyMain(page);
  await page.getByRole('button', { name: /Table tools|Table kit/ }).first().click();
  const kit = page.locator('.kit');
  await kit.locator('label', { hasText: 'Make' }).locator('input').fill('7');
  await kit.getByRole('button', { name: 'Treasure', exact: true }).first().click();
  await expect(page.locator('.nx-seat-me .tile[aria-label="Treasure Token x7"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('.nx-seat-me .tile[aria-label="Tiamat"], .nx-seat-me [aria-label*="Tiamat"]').first().click();
  for (let i = 0; i < 12 && !(await page.locator('.modal .pick-rule').count()); i++) {
    const d = decision(page);
    const pay = d.getByRole('button', { name: /^(Auto pay|Cast|Pass priority|Yes, pass|OK|Yes)/ }).first();
    await page.waitForTimeout(450);
    if (await pay.count()) await pay.click({ timeout: 1500 }).catch(() => {});
  }
  await expect(page.locator('.modal .pick-rule')).toHaveText('Each card must have a different name');
  const offered = await page.locator('.modal .tile').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  const want = dragons.filter((n) => offered.includes(n)).slice(0, 5);
  expect(want.length).toBeGreaterThan(1);
  for (const n of want) await page.locator(`.modal .tile[aria-label="${n}"]`).click();
  await expect(page.locator('.modal .pick-mark')).toHaveCount(want.length);
  await page.locator('.modal-foot').getByRole('button', { name: /^(Confirm|Put into your hand)/ }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect.poll(() => handNames(page)).toEqual(expect.arrayContaining(want));
  expect(errs).toEqual([]);
});

for (const [name, size] of [['computer', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`picked options stand out from the others (${name})`, async ({ page }) => {
    const errs = watchErrors(page);
    await mockArt(page);
    await page.setViewportSize(size);
    await open(page, 'chooseOption&pick=several&max=2');
    const opt = (t: string) => decision(page).getByRole('button', { name: `Destroy target ${t}.` });
    const look = (t: string) => opt(t).evaluate((e) => getComputedStyle(e).backgroundColor);
    const plain = await look('land');
    await opt('artifact').click();
    await opt('enchantment').click();
    await page.mouse.move(0, 0);
    for (const t of ['artifact', 'enchantment']) {
      await expect(opt(t)).toHaveAttribute('aria-pressed', 'true');
      await expect(opt(t).locator('.pick-box svg')).toBeVisible();
      await expect.poll(() => look(t)).toBe('rgb(63, 220, 255)');
    }
    expect(await look('land')).toBe(plain);
    await opt('land').click();
    await expect(opt('land')).toHaveAttribute('aria-pressed', 'false');
    await opt('artifact').click();
    await opt('land').click();
    await expect(opt('land')).toHaveAttribute('aria-pressed', 'true');
    await expect(opt('artifact')).toHaveAttribute('aria-pressed', 'false');
    await expect(decision(page).getByRole('button', { name: 'Confirm (2)' })).toBeEnabled();
    expect(errs).toEqual([]);
  });
}
