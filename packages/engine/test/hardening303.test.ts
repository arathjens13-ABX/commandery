import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { pend, respond } from './helpers.js';

const lib = Array(14).fill('Forest');

function leave(p: Play): void {
  p.game.g.player(p.me).life = 0;
  const d = pend(p.game).decision;
  if (d.kind === 'priority') respond(p.game, { kind: 'action', actionId: d.actions[0].id });
}

// CR 610.3, 800.4a
describe('the player who exiled a card leaves the game', () => {
  it.each([['Banishing Light', 1], ['Grasp of Fate', 1], ['Oblivion Ring', 0]] as const)('%s', (name, back) => {
    const p = new Play({ hand: [name], theirs: ['Shivan Dragon'], library: lib, theirLibrary: lib, others: [['Forest']] });
    p.cast(name, { targets: ['Shivan Dragon'] });
    expect(p.all('Shivan Dragon', p.opp)).toHaveLength(0);
    leave(p);
    expect(p.game.g.player(p.me).status).toBe('lost');
    expect(p.all('Shivan Dragon', p.opp)).toHaveLength(back);
  });

  it('also when they concede', () => {
    const p = new Play({ hand: ['Banishing Light'], theirs: ['Shivan Dragon'], library: lib, theirLibrary: lib, others: [['Forest']] });
    p.cast('Banishing Light', { targets: ['Shivan Dragon'] });
    p.game.concede(p.me);
    const d = pend(p.game).decision;
    if (d.kind === 'priority') respond(p.game, { kind: 'action', actionId: d.actions[0].id });
    expect(p.all('Shivan Dragon', p.opp)).toHaveLength(1);
  });
});
