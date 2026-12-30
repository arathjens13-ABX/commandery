import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { addMana, pend } from './helpers.js';

describe('reports 13 and 14', () => {
  it('a bot reveals its biggest colorless creature for Titan\'s Presence', () => {
    const g = new Play({ hand: ['Ornithopter', 'Phyrexian Triniform', 'Titan\'s Presence'], theirs: ['Colossal Dreadmaw'] });
    g.cast('Titan\'s Presence', { targets: ['Colossal Dreadmaw'] });
    expect(g.all('Colossal Dreadmaw', g.opp)).toHaveLength(0);
  });

  it('each card All Is Dust makes you sacrifice is logged', () => {
    const g = new Play({ mine: ['Grizzly Bears'], hand: ['All Is Dust'] });
    g.cast('All Is Dust');
    expect(g.log().join('\n')).toMatch(/sacrifices Grizzly Bears/);
  });

  it('Shared Fate lets you play the card you exiled', () => {
    const g = new Play({ mine: ['Shared Fate'], library: ['Forest', 'Forest', 'Forest'], theirLibrary: ['Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears'] });
    g.toMyNextTurn();
    const card = g.game.g.s.lists[g.opp].exile[0];
    addMana(g.game, g.me, { G: 2 });
    g.game.refreshPending();
    const d = pend(g.game).decision;
    expect(d.kind === 'priority' && d.actions.some((a) => a.type === 'cast' && a.card === card)).toBe(true);
  });
});
