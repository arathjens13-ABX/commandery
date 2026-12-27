// The game table in a real browser: drag to play, the action rules behind it, and that the pay panel fits.
import { expect, test } from './base';
import { cardData, decision, handNames, mockArt, startPracticeGame, untilMyMain, watchErrors } from './helpers';

test('dragging a card you cannot play leaves it in your hand and says why', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await startPracticeGame(page);
  await untilMyMain(page);

  const blocked = page.locator('.hand-card:not(.hl-playable)').first();
  test.skip((await blocked.count()) === 0, 'opening hand had nothing unplayable on turn 1');
  const name = (await blocked.getAttribute('aria-label'))!;
  const before = await handNames(page);
  await blocked.dragTo(page.locator('.bzones').last());
  await expect(page.locator('.toast').last()).toContainText(/can't be (played|cast) now|can't pay/);
  await page.waitForTimeout(800);
  expect(await handNames(page)).toEqual(before);
  await expect(page.locator('.bzones').last().getByLabel(name)).toHaveCount(0);
  expect(errs).toEqual([]);
});

test('dragging a playable land plays it through the land drop', async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await startPracticeGame(page);
  await untilMyMain(page);

  // a land that asks for a choice as it enters (Secluded Courtyard) stays in hand until that is answered
  const asks = new Set((await cardData(page)).filter((c) => /As .* enters/.test(c.faces[0]!.oracle)).map((c) => c.name));
  const lands = await page.locator('.hand-card.hl-playable[data-land]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')!));
  const name = lands.filter((n) => !asks.has(n)).at(-1);
  test.skip(!name, 'no land in the opening hand');
  const land = page.locator(`.hand-card.hl-playable[data-land][aria-label=${JSON.stringify(name)}]`).last();
  const count = async () => (await handNames(page)).filter((n) => n === name).length;
  const before = await count();
  await land.dragTo(page.locator('.bzones').last());
  await expect.poll(count).toBe(before - 1);
  expect(errs).toEqual([]);
});

test('dragging a permanent to the graveyard asks first', async ({ page }) => {
  await mockArt(page);
  await startPracticeGame(page);
  await untilMyMain(page);
  // the commander in the command zone is not draggable; use a land once one is out, else a hand card to the graveyard pile
  const handCard = page.locator('.hand-card').first();
  await handCard.dragTo(page.locator('.zpile-gy').last()).catch(() => {});
  const dialog = page.locator('.modal').filter({ hasText: /^Move .* to your graveyard\?/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /^Cancel$/ }).click();
  await expect(decision(page)).toContainText(/You have priority/);
});
