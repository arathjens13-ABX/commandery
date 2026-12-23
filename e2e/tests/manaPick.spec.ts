// Colour-split mana picker: the live game path (a Treasure's "one mana of any color" against the real engine), and every
// control of the combination picker and the Pay box colour picker on the dev fixtures (their answers are logged there).
import { expect, test, type Page } from '@playwright/test';
import { decision, mockArt, startPracticeGame, untilMyMain, watchErrors } from './helpers';

/** Mana in my pool by symbol, read from the pool orbs (".wt-orb-u" with title "1 blue"). */
async function poolOf(page: Page, sym: string): Promise<number> {
  const orb = page.locator(`.wt-pool .wt-orb-${sym.toLowerCase()}`);
  if (!(await orb.count())) return 0;
  return parseInt((await orb.first().getAttribute('title')) ?? '0', 10) || 0;
}

async function makeTreasure(page: Page): Promise<void> {
  const before = await page.locator('.tile[aria-label="Treasure Token"]').count();
  await page.getByRole('button', { name: 'Table tools' }).click();
  await page.locator('.kit').getByRole('button', { name: /^Treasure$/ }).first().click();
  await expect(page.locator('.tile[aria-label="Treasure Token"]')).toHaveCount(before + 1);
  await page.locator('.kit').locator('..').getByRole('button', { name: 'Close' }).first().click().catch(() => page.getByRole('button', { name: 'Table tools' }).click()); // close the panel again
}

/** Activate a Treasure on my battlefield (click it, then its mana action). */
async function tapTreasure(page: Page): Promise<void> {
  await page.locator('.nx-seat-me .tile[aria-label="Treasure Token"]').first().click();
  // a mana ability is offered as an action of the clicked card
  await decision(page).getByRole('button', { name: /Add one mana of any color/ }).first().click();
  await expect(page.locator('.decision-mana')).toBeVisible();
}

test('Treasure in a real game: one-click colour tiles, letter keys, and cancel', async ({ page }) => {
  await mockArt(page);
  const errors = watchErrors(page);
  await startPracticeGame(page);
  await untilMyMain(page);

  // keyboard: "U" picks blue (and must not trigger the table's own U = untap all)
  await makeTreasure(page);
  await tapTreasure(page);
  await expect(page.locator('.decision-mana .mtile-btn')).toHaveCount(5);
  await page.keyboard.press('u');
  await expect(page.locator('.decision-mana')).toHaveCount(0);
  await expect.poll(() => poolOf(page, 'U')).toBe(1);
  await expect(page.locator('.nx-seat-me .tile[aria-label="Treasure Token"]')).toHaveCount(0); // sacrificed

  // mouse: the red tile
  await makeTreasure(page);
  await tapTreasure(page);
  await page.locator('.decision-mana .mtile-btn[aria-label="1 red"]').click();
  await expect.poll(() => poolOf(page, 'R')).toBe(1);
  expect(await poolOf(page, 'U')).toBe(1);

  // cancel: Escape backs out and leaves the Treasure where it was
  await makeTreasure(page);
  await tapTreasure(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.decision-mana')).toHaveCount(0);
  await expect(page.locator('.nx-seat-me .tile[aria-label="Treasure Token"]')).toHaveCount(1);
  await expect(decision(page)).toContainText(/You have priority/);
  expect(errors).toEqual([]);
});

/** Answers the fixture page logged ("[fixture input] {...}"). */
function inputs(page: Page): unknown[] {
  const out: unknown[] = [];
  page.on('console', (m) => {
    const t = m.text();
    if (t.startsWith('[fixture input]')) out.push(JSON.parse(t.slice('[fixture input]'.length)));
  });
  return out;
}
const last = (xs: unknown[]) => xs[xs.length - 1] as { kind: string; response?: Record<string, unknown> } & Record<string, unknown>;
const resp = (x: unknown) => ((x as { response?: unknown }).response ?? x) as Record<string, unknown>;

test('combination picker (Klauth, X = 6): steppers, slot bar, keys, quick fills, confirm', async ({ page }) => {
  await mockArt(page);
  const errors = watchErrors(page);
  const sent = inputs(page);
  await page.goto('/dev/fixtures?f=chooseMana');
  const panel = page.locator('.decision-mana');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Spend this mana only to cast spells');
  await expect(panel.locator('.mtile')).toHaveCount(5);
  await expect(panel.locator('.mcell')).toHaveCount(6);
  // starts from the hand's suggestion ({R} and {2}{G} in hand): already 6 of 6
  await expect(panel.locator('.mpick-count')).toHaveText('6 of 6');
  await panel.getByRole('button', { name: 'Clear' }).click();
  await expect(panel.locator('.mpick-count')).toHaveText('0 of 6');
  await expect(panel.getByRole('button', { name: /Choose 6 more/ })).toBeDisabled();

  // pip click, + and - buttons, typed number
  await panel.getByRole('button', { name: 'Add one red' }).click();
  await panel.getByRole('button', { name: 'Add one red' }).click();
  await panel.getByRole('button', { name: 'One more green' }).click();
  await panel.getByRole('button', { name: 'One less red' }).click();
  await panel.getByRole('spinbutton', { name: 'blue mana' }).fill('3');
  await expect(panel.locator('.mpick-count')).toHaveText('5 of 6');
  // keys: W adds white, Shift+U removes a blue, B adds black, then the bar is full
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('w');
  await page.keyboard.press('Shift+U');
  await page.keyboard.press('b');
  await expect(panel.locator('.mpick-count')).toHaveText('6 of 6');
  // full: + on green moves one over from the biggest colour (blue, 2)
  await panel.getByRole('button', { name: 'One more green' }).click();
  await expect(panel.getByRole('spinbutton', { name: 'green mana' })).toHaveValue('2');
  await expect(panel.getByRole('spinbutton', { name: 'blue mana' })).toHaveValue('1');
  // clicking a filled slot in the bar takes that one back out
  await panel.locator('button.mcell-g').first().click();
  await expect(panel.locator('.mpick-count')).toHaveText('5 of 6');
  // quick fills
  await panel.locator('.mtile').filter({ has: page.getByRole('button', { name: 'Add one black' }) }).getByRole('button', { name: 'all' }).click();
  await expect(panel.getByRole('spinbutton', { name: 'black mana' })).toHaveValue('6');
  await panel.getByRole('button', { name: 'Even' }).click();
  await expect(panel.getByRole('spinbutton', { name: 'white mana' })).toHaveValue('2');
  await panel.getByRole('button', { name: 'From hand' }).click();
  await expect(panel.getByRole('spinbutton', { name: 'red mana' })).not.toHaveValue('0');
  await expect(panel.getByRole('spinbutton', { name: 'green mana' })).not.toHaveValue('0');
  // Enter confirms
  await panel.getByRole('button', { name: 'Clear' }).click();
  for (const k of ['r', 'r', 'r', 'g', 'g', 'u']) await page.keyboard.press(k);
  await page.keyboard.press('Enter');
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  expect(resp(last(sent))).toEqual({ kind: 'mana', mana: ['U', 'R', 'R', 'R', 'G', 'G'] });
  expect(errors).toEqual([]);
});

test('one-colour picker (Gilded Lotus): a tile per colour answers at once', async ({ page }) => {
  await mockArt(page);
  const sent = inputs(page);
  await page.goto('/dev/fixtures?f=chooseMana-onecolor');
  const panel = page.locator('.decision-mana');
  await expect(panel.locator('.mtile-btn')).toHaveCount(5);
  await panel.getByRole('button', { name: '3 green' }).click();
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  expect(resp(last(sent))).toEqual({ kind: 'mana', mana: ['G', 'G', 'G'] });
});

test('Pay box: a "two mana in any combination" source gets a colour picker, from its row and from the table', async ({ page }) => {
  await mockArt(page);
  const sent = inputs(page);
  await page.goto('/dev/fixtures?f=payMana-pick');
  const panel = page.locator('.decision-pay');
  await expect(panel).toBeVisible();
  // no list of 15 combinations to press (the row's own {T} cost is a symbol, not a choice)
  await expect(panel.locator('.source').filter({ hasText: 'Key to the Archive' }).locator('button .pip')).toHaveCount(0);
  await panel.getByRole('button', { name: /pick colors/ }).click();
  // it starts with what {1}{U}{G} needs
  const row = panel.locator('.source').filter({ hasText: 'Key to the Archive' });
  await expect(row.locator('.mpick')).toBeVisible();
  await expect(row.getByRole('spinbutton', { name: 'blue mana' })).toHaveValue('1');
  await expect(row.getByRole('spinbutton', { name: 'green mana' })).toHaveValue('1');
  await expect(panel).toContainText('selected 2 of 3');
  // adjust: two green instead
  await row.getByRole('button', { name: 'One less blue' }).click();
  await expect(panel.getByRole('button', { name: /Pay with selected/ })).toBeDisabled(); // split not finished
  await row.getByRole('button', { name: 'Add one green' }).click();
  // tap the Island too, then pay
  await panel.locator('.source').filter({ hasText: 'Island' }).getByRole('button').first().click();
  await expect(panel).toContainText('selected 3 of 3');
  await panel.getByRole('button', { name: /Pay with selected/ }).click();
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  const r = resp(last(sent)) as { kind: string; auto: boolean; tap: { id: string; mana?: string[] }[] };
  expect(r.kind).toBe('payMana');
  expect(r.auto).toBe(false);
  expect(r.tap.find((t) => t.id === 'o9')!.mana).toEqual(['G', 'G']);
  expect(r.tap.some((t) => t.id === 'o3')).toBe(true);

  // from the table: Reset, then click the artifact itself, which fills the split the cost needs
  await panel.getByRole('button', { name: 'Reset' }).click();
  await page.locator('.nx-seat-me .tile[aria-label="Key to the Archive"]').click();
  await expect(row.getByRole('spinbutton', { name: 'blue mana' })).toHaveValue('1');
  await expect(row.getByRole('spinbutton', { name: 'green mana' })).toHaveValue('1');
  // clicking it again un-taps it
  await page.locator('.nx-seat-me .tile[aria-label="Key to the Archive"]').click();
  await expect(row.locator('.mpick')).toHaveCount(0);
});
