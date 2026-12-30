import { expect, test, type Page } from './base';
import { mockArt, startPracticeGame, untilMyMain, watchErrors } from './helpers';

const SIZES = [['computer', { width: 1440, height: 900 }], ['small computer', { width: 1280, height: 720 }], ['phone', { width: 390, height: 844 }]] as const;
const open = async (page: Page, state: string) => {
  await mockArt(page);
  await page.goto(`/dev/fixtures?f=priority&board=1&mayplay=${state}`);
  await expect(page.locator('.may-play').first()).toBeVisible();
};
const mine = (page: Page, name: 'phone' | string) => (name === 'phone' ? page.locator('.seat.pos-me') : page.locator('.nx-seat-me'));
const list = (page: Page) => page.getByRole('region', { name: 'You may play from here' });

for (const [name, size] of SIZES) {
  test(`a card you may play but can't pay for says what is missing (${name})`, async ({ page }) => {
    const errs = watchErrors(page);
    await page.setViewportSize(size);
    await open(page, 'short');
    const me = mine(page, name);
    const mark = me.getByRole('button', { name: /^Exile/ }).locator('.may-play');
    await expect(mark).toContainText('Needs');
    await expect(mark.locator('.pip')).toHaveCount(1);
    await expect(mark).toBeInViewport({ ratio: 0.95 });
    if (name !== 'phone') {
      const boxes = (await me.locator('.zpile').evaluateAll((els) => els.map((e) => [...e.querySelectorAll('.may-play')].map((m) => m.getBoundingClientRect().toJSON())))).flat();
      expect(boxes).toHaveLength(3);
      for (let i = 1; i < 3; i++) expect(boxes[i].left).toBeGreaterThanOrEqual(boxes[i - 1].right);
    }
    await page.screenshot({ path: `test-results/mayplay-${name}.png` });
    await me.getByRole('button', { name: /^Exile/ }).click();
    await expect(list(page)).toContainText('Pawn of Ulamog');
    await expect(list(page).locator('.may-why')).toContainText('Needs');
    await expect(list(page).getByRole('button')).toHaveCount(0);
    await expect(page.locator('.modal .tag-badge')).toContainText('Needs');
    await page.screenshot({ path: `test-results/mayplay-list-${name}.png` });
    await page.keyboard.press('Escape');
    await me.getByRole('button', { name: /^Graveyard/ }).click();
    await expect(list(page).locator('li')).toHaveCount(1);
    await expect(list(page)).toContainText('Not allowed right now');
    expect(errs).toEqual([]);
  });

  test(`a card you can pay for plays from its pile (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page, 'ready');
    const me = mine(page, name);
    await expect(me.getByRole('button', { name: /^Exile/ }).locator('.may-play-now')).toHaveText('Play 1');
    await me.getByRole('button', { name: /^Exile/ }).click();
    await list(page).getByRole('button', { name: 'Play Pawn of Ulamog' }).click();
    await expect(page.locator('.dev-out')).toContainText('cast-mp-ex');
  });

  test(`the top of the library plays too (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page, 'ready');
    if (name === 'phone') {
      await page.locator('.seat.pos-me').getByRole('button', { name: /^Top:/ }).click();
      await list(page).getByRole('button', { name: 'Play Grizzly Bears' }).click();
    } else {
      await page.locator('.zpile-lib').click();
      await page.getByRole('menuitem', { name: 'Play the top card (Grizzly Bears)' }).click();
    }
    await expect(page.locator('.dev-out')).toContainText('cast-mp-top');
  });

  test(`clicking a hand card you can't pay for says why (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page, 'short');
    for (const card of await page.locator('.hand-card:not(.hl-playable)').all()) {
      await card.click();
      if (await page.locator('.toast').count()) break;
    }
    await expect(page.locator('.toast')).toContainText('it costs');
    await expect(page.locator('.toast .pip')).not.toHaveCount(0);
    await page.screenshot({ path: `test-results/mayplay-hand-${name}.png` });
  });
}

test('real game: a hand card that can\'t be played says why', async ({ page }) => {
  await mockArt(page);
  await startPracticeGame(page);
  await untilMyMain(page);
  const card = page.locator('.hand-card:not(.hl-playable)').first();
  test.skip((await card.count()) === 0, 'everything in hand is playable');
  await card.click();
  await expect(page.locator('.toast')).toContainText(/can't be (cast|played) now: /);
});
