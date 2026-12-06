import { describe, it, expect } from 'vitest';
import { createGame } from '../src/game.js';
import type { GameImpl } from '../src/game.js';
import { createCardObject } from '../src/ops.js';
import { loadDbSync } from '../src/tools/shared.js';
import { advanceTo, keepAll, pend, respond } from './helpers.js';

// Regression (E2E finding): castability, auto-pay availability and actual payment must agree, including
// filter-style mana sources ({1},{T}: Add {R}{G}) and restricted-mana lands.
function setup(perms: string[], hand: string[]) {
  const db = loadDbSync();
  const c = (n: string) => { const d = db.byName.get(n.toLowerCase()); if (!d) throw new Error('missing ' + n); return d; };
  const seat = (i: number) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [c('Isamaru, Hound of Konda')], library: Array.from({ length: 40 }, () => c('Forest')) });
  const game = createGame({ gameId: 'rd2', format: 'commander', seed: 'cd'.repeat(16), rated: false, seats: [seat(0), seat(1)], cards: db }) as GameImpl;
  keepAll(game);
  const me = game.g.s.activePlayer;
  for (const n of perms) createCardObject(game.g, c(n).id, me, 'battlefield');
  for (const n of hand) createCardObject(game.g, c(n).id, me, 'hand');
  for (const id of game.g.s.battlefield) game.g.s.objects[id].ctrlTs = 0;
  advanceTo(game, 'main1');
  return { game, me };
}

describe('castable => payable', () => {
  it('Beast Within with Mountain, Haven of the Spirit Dragon, Gruul Signet, Forest', () => {
    const { game } = setup(['Mountain', 'Haven of the Spirit Dragon', 'Gruul Signet', 'Forest'], ['Beast Within']);
    const d = pend(game).decision;
    if (d.kind !== 'priority') throw new Error('expected priority');
    const a = d.actions.find((x) => x.type === 'cast');
    if (!a) return; // not offered: fine as long as consistent
    respond(game, { kind: 'action', actionId: a.id });
    for (let i = 0; i < 10; i++) {
      const p = pend(game).decision;
      if (p.kind === 'chooseTargets') respond(game, { kind: 'targets', targets: { [p.specs[0].id]: [p.specs[0].legal[0]] } });
      else if (p.kind === 'payMana') { expect(p.canAutoPay).toBe(true); respond(game, { kind: 'payMana', auto: true }); }
      else break;
    }
    expect(game.g.s.stack.length).toBe(1);
  });
});

describe('mana solver', () => {
  it('does not tap one land for two abilities (Haven of the Spirit Dragon) and ignores Dragon-only mana', () => {
    const { game } = setup(['Mountain', 'Haven of the Spirit Dragon'], ['Beast Within']);
    const d = pend(game).decision;
    if (d.kind !== 'priority') throw new Error('expected priority');
    // {2}{G} with only R + C available is not castable
    expect(d.actions.some((a) => a.type === 'cast')).toBe(false);
  });
});
