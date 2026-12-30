import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

const lands = ['Swamp', 'Swamp', 'Swamp', 'Swamp', 'Swamp', 'Mountain'];

// Bloodlord of Vaasgoth
describe('bloodthirst after the damaged opponent has lost', () => {
  it('still enters with its counters', () => {
    const g = new Play({ mine: lands, hand: ['Lightning Bolt', 'Bloodlord of Vaasgoth'], others: [[]] });
    const them = g.game.g.s.players[1]!;
    them.life = 3;
    g.cast('Lightning Bolt', { targets: [them.id] });
    expect(them.status).not.toBe('playing');
    g.cast('Bloodlord of Vaasgoth');
    expect(g.size('Bloodlord of Vaasgoth')).toBe('6/6');
  });
});
