import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

describe('first spell of a kind each turn', () => {
  // Tuvasa the Sunlit
  it('counts only spells of that kind', () => {
    const p = new Play({ hand: ['Grizzly Bears', 'Glorious Anthem'], mine: ['Tuvasa the Sunlit'], library: ['Forest'] });
    p.cast('Grizzly Bears').cast('Glorious Anthem');
    expect(p.log().some((l) => /Tuvasa the Sunlit triggers/.test(l))).toBe(true);
  });
  // Double Vision
  it('does not copy the second instant', () => {
    const p = new Play({ mine: ['Double Vision'], hand: ['Grizzly Bears', 'Opt', 'Opt'], library: ['Forest', 'Forest', 'Forest', 'Forest'] });
    p.cast('Grizzly Bears').cast('Opt').cast('Opt');
    expect(p.log().filter((l) => /Double Vision triggers/.test(l))).toHaveLength(1);
  });
});

describe('mana value of a spell with X', () => {
  // Dirgur Focusmage, CR 202.3e
  it('includes X while the spell is on the stack', () => {
    const p = new Play({ mine: ['Dirgur Focusmage'], hand: ['Blaze'] });
    p.cast('Blaze', { targets: ['opp'], number: 5 });
    expect(p.log().some((l) => /Dirgur Focusmage becomes prepared/.test(l))).toBe(true);
  });
});
