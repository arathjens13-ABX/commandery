// AGR's game, Dec 25: Mana Vault asked for {4} in the upkeep while it was already untapped.
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';

const asked = (g: Play) => g.log().join('\n');
const vault = (g: Play) => g.find('Mana Vault');

describe('paying to untap something that is already untapped', () => {
  it('Mana Vault does not ask while untapped', () => {
    const g = new Play({ mine: ['Mana Vault'], library: ['Island', 'Island'] });
    g.toMyNextTurn();
    expect(asked(g)).toContain('Mana Vault is already untapped');
    expect(vault(g).tapped).toBeFalsy();
  });
  it('a tapped Mana Vault stays tapped through the untap step and paying untaps it', () => {
    const g = new Play({ mine: ['Mana Vault'], library: ['Island', 'Island'] });
    vault(g).tapped = true;
    g.toMyNextTurn({ option: /yes|pay/i });
    expect(asked(g)).not.toContain('already untapped');
    expect(vault(g).tapped).toBeFalsy();
  });
  it('declining leaves it tapped', () => {
    const g = new Play({ mine: ['Mana Vault'], library: ['Island', 'Island'] });
    vault(g).tapped = true;
    g.toMyNextTurn({ option: /don't|no/i });
    expect(vault(g).tapped).toBe(true);
  });
});
