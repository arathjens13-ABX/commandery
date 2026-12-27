/** what one ability of a permanent remembers ("exiled with CARDNAME") is there for its next one */
import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

describe('a card remembers between its abilities', () => {
  it('Gelatinous Cube can dissolve the creature it engulfed', () => {
    const g = new Play({ hand: ['Gelatinous Cube'], theirs: ['Grizzly Bears'] });
    g.cast('Gelatinous Cube', { targets: ['Grizzly Bears'] });
    expect(g.zone('exile', g.opp)).toContain('Grizzly Bears');
    g.activate('Gelatinous Cube', /Dissolve/, { number: 2, targets: ['Grizzly Bears'] });
    expect(g.zone('graveyard', g.opp)).toContain('Grizzly Bears');
    expect(g.zone('exile', g.opp)).not.toContain('Grizzly Bears');
  });

  it('and the engulfed creature still comes back if the Cube leaves first', () => {
    const g = new Play({ hand: ['Gelatinous Cube', 'Murder'], theirs: ['Grizzly Bears'] });
    g.cast('Gelatinous Cube', { targets: ['Grizzly Bears'] });
    g.cast('Murder', { targets: ['Gelatinous Cube'] });
    expect(g.all('Grizzly Bears', g.opp)).toHaveLength(1);
  });
});
