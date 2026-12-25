// Batch 267: settings that were silently ignored on cards counted as automatic, and Zevlor's copies for each opponent.
import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { drive } from './helpers.js';
import { botRespond } from '../src/bot.js';

describe('Addendum', () => {
  it('gives the bonus when cast in my main phase', () => {
    const p = new Play({ hand: ["Sphinx's Insight"], library: ['Memnite', 'Memnite', 'Memnite'] });
    p.cast("Sphinx's Insight");
    expect(p.life()).toBe(42);
  });
  it('gives no bonus on an opponent\'s turn', () => {
    const p = new Play({ hand: ["Sphinx's Insight"], theirHand: ['Ornithopter'], library: ['Memnite', 'Memnite', 'Memnite', 'Memnite'] });
    drive(p.game, (x, gm) => {
      const d = x.decision;
      if (d.kind === 'declareAttackers') return { kind: 'attackers', attacks: [] };
      if (d.kind !== 'priority') return botRespond(gm, x.player as never) as never;
      if (gm.g.s.lists[p.me].graveyard.length && !gm.g.s.stack.length) return 'stop';
      if (x.player === p.opp && gm.g.s.activePlayer === p.opp && !gm.g.s.stack.length) return botRespond(gm, p.opp) as never;
      const cast = gm.g.s.activePlayer === p.opp && x.player === p.me ? d.actions.find((a) => a.type === 'cast') : undefined;
      return cast ? { kind: 'action', actionId: cast.id } : undefined;
    });
    expect(p.game.g.s.activePlayer).toBe(p.opp);
    expect(p.life()).toBe(40);
  });
});

describe('Break the Spell', () => {
  it('draws a card when the enchantment destroyed was mine', () => {
    const p = new Play({ mine: ['Glorious Anthem'], hand: ['Break the Spell'], library: ['Memnite'] });
    p.cast('Break the Spell', { targets: ['Glorious Anthem'] });
    expect(p.zone('hand')).toEqual(['Memnite']);
  });
  it('draws nothing when it was an opponent\'s', () => {
    const p = new Play({ theirs: ['Glorious Anthem'], hand: ['Break the Spell'], library: ['Memnite'] });
    p.cast('Break the Spell', { targets: ['Glorious Anthem'] });
    expect(p.zone('hand')).toEqual([]);
  });
});

describe('Zevlor, Elturel Exile', () => {
  it('copies a spell aimed at one opponent for each other opponent', () => {
    const p = new Play({ mine: ['Zevlor, Elturel Exile'], hand: ['Lightning Bolt'], others: [[], []] });
    p.activate('Zevlor, Elturel Exile').cast('Lightning Bolt', { targets: ['opp'] });
    expect(p.game.g.alivePlayers().filter((x) => x.id !== p.me).map((x) => p.life(x.id))).toEqual([37, 37, 37]);
  });
});
