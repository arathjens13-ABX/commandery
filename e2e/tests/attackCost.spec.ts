// Ghostly Prison and the like: with several attackers, each ask shows which one it is for, on the table and in the prompt.
import { expect, test, type Page } from './base';
import { mockArt, watchErrors } from './helpers';

async function open(page: Page, query: string): Promise<void> {
  await mockArt(page);
  await page.goto(`/dev/fixtures?${query}`);
  await expect(page.locator('.table-root')).toBeVisible();
}
const mine = (page: Page) => page.locator('.tile.pay-now');

for (const kind of ['chooseOption', 'payMana']) {
  test(`${kind}: only the creature being paid for is marked, and the others say where they are`, async ({ page }) => {
    const errors = watchErrors(page);
    await open(page, `f=${kind}&prison=4`);
    await expect(page.locator('.decision-title')).toContainText('for Goblin to attack');
    const row = page.getByTestId('combat-cost');
    await expect(row).toContainText('Attacker 4 of 5 for Ghostly Prison');
    await expect(row.locator('.cc-word')).toHaveText(['Paid', 'Not paid', 'Paid', 'Paying now', 'Next']);
    // two Goblins: the one being paid for is taken out of the pile
    await expect(mine(page)).toHaveCount(1);
    await expect(mine(page)).toHaveAttribute('data-id', 'pr3');
    await expect(mine(page).locator('.tag-badge')).toHaveText('Paying');
    expect(await mine(page).evaluate((e) => getComputedStyle(e).boxShadow)).toContain('rgb(255, 154, 60)');
    await expect(page.locator('.tile[data-id=pr4] .tag-badge')).toHaveText('Next');
    await expect(page.locator('.tile[data-id=pr1] .tag-badge')).toHaveText('Not paid');
    await expect(mine(page)).toBeInViewport({ ratio: 0.9 });
    await expect(page.locator('.decision').getByRole('button', { name: kind === 'payMana' ? /^Auto pay/ : /^Don't pay/ })).toBeInViewport({ ratio: 0.9 });
    await page.locator('.cc-item').first().hover();
    await expect(page.locator('.preview-host')).toBeVisible();
    await page.mouse.move(1250, 300);
    await expect(page.locator('.preview-host')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('the attacker that makes the mana for itself keeps both labels', async ({ page }) => {
  await open(page, 'f=payMana&prison=3');
  await expect(mine(page).locator('.tag-badge')).toHaveText('Paying · auto G');
});

test('all of them together', async ({ page }) => {
  await open(page, 'f=payMana&prison=all');
  await expect(page.getByTestId('combat-cost')).toContainText('All 5 attackers for Ghostly Prison');
  expect(await page.locator('.tile.pay-now').evaluateAll((els) => els.reduce((n, e) => n + Number(e.getAttribute('data-count') ?? 1), 0))).toBe(5);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const kind of ['chooseOption', 'payMana']) {
    test(`${kind}: the creature and its place in line show without opening anything`, async ({ page }) => {
      await open(page, `f=${kind}&prison=4`);
      await expect(page.getByTestId('combat-cost')).toContainText('Attacker 4 of 5');
      await expect(page.locator('.decision-src-pay')).toBeInViewport({ ratio: 0.9 });
      await expect(page.locator('.decision .btn').first()).toBeInViewport({ ratio: 0.9 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }
});

function picks(page: Page): string[][] {
  const out: string[][] = [];
  page.on('console', (m) => {
    if (!m.text().startsWith('[fixture input]')) return;
    const x = JSON.parse(m.text().slice('[fixture input]'.length)) as { response?: { cards: string[] }; cards?: string[] };
    out.push((x.response ?? x).cards!);
  });
  return out;
}
const box = (page: Page, i: number) => page.locator('.decision-payfor').getByRole('checkbox').nth(i);

test('pick which attackers to pay for: in the panel or on the table, up to what you can pay', async ({ page }) => {
  const errors = watchErrors(page);
  const sent = picks(page);
  await open(page, 'f=chooseCards&prison=pick&mana=4');
  const panel = page.locator('.decision-payfor');
  await expect(panel).toContainText('Which attackers do you pay for?');
  await expect(panel.locator('.btn-primary')).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Tick all' })).toHaveCount(0);
  // the big picture goes away with the mouse
  await box(page, 1).click();
  await expect(page.locator('.preview-host')).toBeVisible();
  await page.mouse.move(1250, 300);
  await expect(page.locator('.preview-host')).toHaveCount(0);
  await page.locator('.tile[data-id=pr0]').click();
  await expect(panel).toContainText('2 of 5 attack');
  await expect(box(page, 0)).toBeChecked();
  await expect(page.locator('.tile[data-id=pr1] .tag-badge')).toHaveText('Pay 2');
  // the mana is spent: a third one can't be ticked
  await expect(page.locator('.tile[data-id=pr2] .tag-badge')).toHaveText('Too much mana');
  await box(page, 2).click({ force: true });
  await expect(box(page, 2)).not.toBeChecked();
  await panel.locator('.btn-primary').click();
  await expect.poll(() => sent).toEqual([['pr1', 'pr0']]);
  expect(errors).toEqual([]);
});

test('enough mana for all: they start ticked, Space pays, and none is one click', async ({ page }) => {
  const sent = picks(page);
  await open(page, 'f=chooseCards&prison=pick');
  await expect(page.locator('.decision-payfor')).toContainText('5 of 5 attack');
  await page.keyboard.press('Space');
  await expect.poll(() => sent).toEqual([['pr0', 'pr1', 'pr2', 'pr3', 'pr4']]);
  await page.getByRole('button', { name: 'Pay for none' }).click();
  await expect.poll(() => sent.at(-1)).toEqual([]);
});

test.describe('phone picker', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('ticks and the pay button fit', async ({ page }) => {
    await open(page, 'f=chooseCards&prison=pick&mana=6');
    await page.addStyleTag({ content: '.dev-bar { display: none !important }' }); // only the test page has it, and it takes a third of a phone
    await box(page, 4).click();
    await expect(box(page, 4)).toBeChecked();
    await expect(page.locator('.decision-payfor .btn-primary')).toBeInViewport({ ratio: 0.9 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});
