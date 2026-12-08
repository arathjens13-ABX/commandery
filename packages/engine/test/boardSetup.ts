// Shared board setup for white-box card tests: two players, Commander format, given permanents/hand/library cards.
import type { PlayerId, CardDef } from '@commandery/shared';
import { createGame } from '../src/game.js';
import type { GameImpl } from '../src/game.js';
import { createCardObject } from '../src/ops.js';
import { loadDbSync } from '../src/tools/shared.js';
import { advanceTo, keepAll } from './helpers.js';

const db = loadDbSync();
export const c = (n: string): CardDef => { const d = db.byName.get(n.toLowerCase()); if (!d) throw new Error('missing ' + n); return d; };

export function setup(perms: string[], hand: string[], oppPerms: string[] = [], lib: string[] = [], nSeats = 2) {
  const seat = (i: number) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [c('Kenrith, the Returned King')], library: Array.from({ length: 40 }, (_, k) => c(k % 2 ? 'Forest' : 'Swamp')) });
  const game = createGame({ gameId: 'h4', format: 'commander', seed: '12'.repeat(16), rated: false, seats: Array.from({ length: nSeats }, (_, i) => seat(i)), cards: db }) as GameImpl;
  keepAll(game);
  const me = game.g.s.activePlayer as PlayerId;
  const opp = (me === 'p1' ? 'p2' : 'p1') as PlayerId;
  for (const n of perms) createCardObject(game.g, c(n).id, me, 'battlefield');
  for (const n of oppPerms) createCardObject(game.g, c(n).id, opp, 'battlefield');
  for (const n of hand) createCardObject(game.g, c(n).id, me, 'hand');
  for (const n of lib) createCardObject(game.g, c(n).id, me, 'library');
  for (const id of game.g.s.battlefield) game.g.s.objects[id].ctrlTs = 0;
  game.g.touch();
  game.refreshPending();
  advanceTo(game, 'main1');
  return { game, me, opp };
}
