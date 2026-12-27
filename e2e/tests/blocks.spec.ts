// Blocks can be seen: in a real game where the block, the damage and the deaths arrive in one update, the table first shows
// who blocks whom, then what came of it. Damage that exactly kills every blocker is not asked about.
import { devices, expect, test, type Page } from './base';
import { attacked, bodies, open, send } from './attack';

/** Everything the table says while the blocks are on show, read in one go: they are gone again after a moment. */
const theBlocks = (page: Page) =>
  page.waitForFunction(() => {
    const labels = [...document.querySelectorAll('.blk-badge')].map((e) => e.textContent);
    const phone = !!document.querySelector('.nx-bar');
    const blocks = document.querySelectorAll('.cl-block').length;
    if (!labels.length || (!phone && !blocks)) return null;
    return { say: document.querySelector('.nx-now, .nx-bar')!.textContent, labels, blocks, attacks: document.querySelectorAll('.cl-attack').length };
  }, undefined, { polling: 'raf' }).then((h) => h.jsonValue());

for (const phone of [false, true]) {
  test(`the attacker sees the blocks before the damage, on a ${phone ? 'phone' : 'computer'}`, async ({ browser, baseURL }) => {
    const { attacker, blocker, ask } = await attacked(baseURL!);
    const { page, errors } = await open(browser, baseURL!, attacker, phone ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } });
    const now = page.locator(phone ? '.nx-bar' : '.nx-now');
    await expect(now).toContainText(/You attack .+ with Beast/);
    if (!phone) await expect(page.locator('.cl-attack')).toHaveCount(1);
    const foe = blocker.view()!.you!;
    const seen = theBlocks(page);
    await send(blocker, { type: 'respond', decisionId: ask.id, response: { kind: 'blockers', blocks: bodies(blocker.view()!, foe).map((b) => ({ blocker: b, attacker: ask.attackers[0]! })) } });
    // the server is past the damage already, and nobody was asked to divide it
    await expect.poll(() => bodies(blocker.view()!, foe).length).toBe(0);
    // the lines of the two bears share one place: they are one tile
    expect(await seen).toEqual({ say: expect.stringMatching(/blocks Beast with Bear ×2/), labels: expect.arrayContaining(['Blocked ×2']), blocks: phone ? 0 : 2, attacks: 0 });
    await expect(page.locator('.decision-distribute')).toHaveCount(0);
    await expect(page.locator('.blk-badge')).toHaveCount(0, { timeout: 5000 });
    if (!phone) await expect(now).toContainText(/Bear ×2.* died/);
    expect(errors).toEqual([]);
    attacker.close(); blocker.close();
    await page.close();
  });
}

test('the player who blocks sees it too, and can go on afterwards', async ({ browser, baseURL }) => {
  const { attacker, blocker, ask } = await attacked(baseURL!);
  const { page, errors } = await open(browser, baseURL!, blocker, { viewport: { width: 1440, height: 900 } });
  await expect(page.locator('.decision-blockers, .decision').first()).toContainText(/block/i);
  const tile = page.locator(`.nx-seat-me .tile[data-id="${bodies(blocker.view()!, blocker.view()!.you!)[0]}"]`);
  await tile.click();
  await page.locator(`.tile[data-id="${ask.attackers[0]}"]`).click();
  const seen = theBlocks(page);
  await page.locator('.decision').getByRole('button', { name: /^Confirm/ }).click();
  expect(await seen).toMatchObject({ say: expect.stringContaining('You block Beast with Bear'), blocks: 1, attacks: 0 });
  await expect(page.locator('.blk-badge')).toHaveCount(0, { timeout: 5000 });
  await expect(page.locator('.nx-now')).toContainText('Bear died');
  expect(errors).toEqual([]);
  attacker.close(); blocker.close();
  await page.close();
});
