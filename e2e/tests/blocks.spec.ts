// Blocks can be seen: in a real game where the block, the damage and the deaths arrive in one update, the table first shows
// who blocks whom, then what came of it. Damage that exactly kills every blocker is not asked about.
import { devices, expect, test, type Browser, type Page } from './base';
import type { Decision, DecisionResponse, GameView } from '@commandery/shared';
import { mockArt, seat, watchErrors } from './helpers';

type Seat = Awaited<ReturnType<typeof seat>>;
const send = (s: Seat, input: object) => s.req({ t: 'game', gameId: s.view()!.gameId, version: s.view()!.version, input });
const bodies = (v: GameView, pid: string) => Object.values(v.objects).filter((o) => o.controller === pid && o.zone === 'battlefield' && o.isToken).map((o) => o.id);

/** A 4/4 attacks a player with two 2/2 creatures; stops when that player has to choose blocks. */
async function attacked(origin: string): Promise<{ attacker: Seat; blocker: Seat; ask: Extract<Decision, { kind: 'declareBlockers' }> }> {
  const seats = [await seat(origin), await seat(origin)];
  const deck = { name: 'Forests', format: 'commander', commanders: ['Kenrith, the Returned King'], cards: [{ name: 'Forest', count: 99 }] };
  const { table } = await seats[0]!.req<{ table: { id: string } }>({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck });
  await seats[1]!.req({ t: 'joinTable', tableId: table.id, deck });
  for (const s of seats) await s.req({ t: 'ready', tableId: table.id, ready: true });
  await seats[0]!.req({ t: 'startTable', tableId: table.id });
  const made = [0, 0];
  let found: { attacker: Seat; blocker: Seat; ask: Extract<Decision, { kind: 'declareBlockers' }> } | null = null;
  await expect.poll(async () => {
    for (const [i, s] of seats.entries()) {
      const v = s.view();
      const p = v?.pending;
      if (!v || !p?.mine) continue;
      const d: Decision = p.decision;
      if (d.kind === 'declareBlockers') { found = { attacker: seats[1 - i]!, blocker: s, ask: d }; return true; }
      if (d.kind === 'priority' && made[i]! < 1) {
        made[i]!++;
        await send(s, { type: 'manual', op: { op: 'createToken', tokenScript: i ? 'g_2_2_bear' : 'g_4_4_beast', count: i ? 2 : 1 } });
        continue;
      }
      const foe = v.players.find((x) => x.id !== v.you)!.id;
      const response: DecisionResponse =
        d.kind === 'priority' ? { kind: 'action', actionId: d.actions.find((x) => x.type === 'pass')!.id }
        : d.kind === 'mulligan' ? { kind: 'mulligan', keep: true }
        : d.kind === 'declareAttackers' ? { kind: 'attackers', attacks: i === 0 && made[1] && d.attackers.length ? [{ attacker: bodies(v, v.you!)[0]!, target: { kind: 'player', id: foe } }] : [] }
        : d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from.slice(0, d.min) }
        : (() => { throw new Error(`unexpected ${d.kind}: ${d.prompt}`); })();
      await send(s, { type: 'respond', decisionId: d.id, response });
    }
    return false;
  }, { timeout: 30_000, intervals: [20] }).toBe(true);
  return found!;
}

async function open(browser: Browser, origin: string, s: Seat, options: Parameters<Browser['newPage']>[0]): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage(options);
  const errors = watchErrors(page);
  await mockArt(page);
  await page.addInitScript((t) => localStorage.setItem('commandery.token', t), s.token);
  await page.goto(`${origin}/game/${s.view()!.gameId}`);
  return { page, errors };
}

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
