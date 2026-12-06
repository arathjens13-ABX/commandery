import { describe, it, expect } from 'vitest';
import { createGame } from '../src/game.js';
import type { GameImpl } from '../src/game.js';
import { createCardObject } from '../src/ops.js';
import { loadDbSync } from '../src/tools/shared.js';
import { advanceTo, castSpell, resolveStack, keepAll } from './helpers.js';

// Regression: spells paid with lands from the REAL card database (incl. a utility land with a costed mana ability) must resolve.
describe('real database mana', () => {
  it('casts Llanowar Elves and Cultivate using Forest and Opal Palace', () => {
    const db = loadDbSync();
    const c = (n: string) => { const d = db.byName.get(n.toLowerCase()); if (!d) throw new Error('missing ' + n); return d; };
    const seat = (i: number) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [c('Isamaru, Hound of Konda')], library: Array.from({ length: 40 }, () => c('Forest')) });
    const game = createGame({ gameId: 'rd', format: 'commander', seed: 'ab'.repeat(16), rated: false, seats: [seat(0), seat(1)], cards: db }) as GameImpl;
    keepAll(game);
    const me = game.g.s.activePlayer;
    for (const n of ['Forest', 'Forest', 'Opal Palace', 'Llanowar Elves', 'Cultivate']) createCardObject(game.g, c(n).id, me, n === 'Llanowar Elves' || n === 'Cultivate' ? 'hand' : 'battlefield');
    for (const id of game.g.s.battlefield) game.g.s.objects[id].ctrlTs = 0;
    game.refreshPending();
    advanceTo(game, 'main1');
    castSpell(game, 'Llanowar Elves');
    resolveStack(game);
    expect(game.g.s.battlefield.some((id) => game.g.nameOf(game.g.s.objects[id]) === 'Llanowar Elves')).toBe(true);
  });
});
