// A real game brought to the moment a player has to choose blocks, for the tests that watch what comes of it.
import { expect, type Browser, type Page } from './base';
import type { Decision, DecisionResponse, GameView } from '@commandery/shared';
import { mockArt, seat, watchErrors } from './helpers';

export type Seat = Awaited<ReturnType<typeof seat>>;
export const send = (s: Seat, input: object) => s.req({ t: 'game', gameId: s.view()!.gameId, version: s.view()!.version, input });
export const bodies = (v: GameView, pid: string) => Object.values(v.objects).filter((o) => o.controller === pid && o.zone === 'battlefield' && o.isToken).map((o) => o.id);

/** A 4/4 (or several) attacks a player with 2/2 creatures (two, unless told otherwise); stops when that player has to choose blocks. */
export async function attacked(origin: string, bears = 2, beasts = 1, life = 40): Promise<{ attacker: Seat; blocker: Seat; ask: Extract<Decision, { kind: 'declareBlockers' }> }> {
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
        await send(s, { type: 'manual', op: { op: 'createToken', tokenScript: i ? 'g_2_2_bear' : 'g_4_4_beast', count: i ? bears : beasts } });
        continue;
      }
      // refused when the game has moved on in the meantime, so again until it is so
      const now = v.players.find((x) => x.id === v.you)!.life;
      if (d.kind === 'priority' && i && now !== life) {
        await send(s, { type: 'manual', op: { op: 'life', player: v.you, delta: life - now } });
        continue;
      }
      const foe = v.players.find((x) => x.id !== v.you)!.id;
      const response: DecisionResponse =
        d.kind === 'priority' ? { kind: 'action', actionId: d.actions.find((x) => x.type === 'pass')!.id }
        : d.kind === 'mulligan' ? { kind: 'mulligan', keep: true }
        : d.kind === 'declareAttackers' ? { kind: 'attackers', attacks: i === 0 && made[1] && d.attackers.length ? bodies(v, v.you!).map((attacker) => ({ attacker, target: { kind: 'player' as const, id: foe } })) : [] }
        : d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from.slice(0, d.min) }
        : (() => { throw new Error(`unexpected ${d.kind}: ${d.prompt}`); })();
      await send(s, { type: 'respond', decisionId: d.id, response });
    }
    return false;
  }, { timeout: 30_000, intervals: [20] }).toBe(true);
  return found!;
}

export async function open(browser: Browser, origin: string, s: Seat, options: Parameters<Browser['newPage']>[0], before?: (page: Page) => Promise<unknown>): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage(options);
  const errors = watchErrors(page);
  await mockArt(page);
  await page.addInitScript((t) => localStorage.setItem('commandery.token', t), s.token);
  await before?.(page);
  await page.goto(`${origin}/game/${s.view()!.gameId}`);
  return { page, errors };
}
