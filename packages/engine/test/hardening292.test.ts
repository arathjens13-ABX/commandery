import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

describe('creature sweep', () => {
  it('Infested Thrinax does not say nothing happened', () => {
    const g = new Play({ hand: ['Infested Thrinax'] });
    g.cast('Infested Thrinax');
    expect(g.log().join('\n')).not.toMatch(/nothing happens/);
  });

  it('Thromok the Insatiable gets X counters for each creature devoured', () => {
    const g = new Play({ mine: ['Grizzly Bears', 'Hill Giant'], hand: ['Thromok the Insatiable'] });
    g.cast('Thromok the Insatiable', { cards: ['Grizzly Bears', 'Hill Giant'] });
    expect(g.size('Thromok the Insatiable')).toBe('4/4');
  });

  it('Caprichrome devours artifacts', () => {
    const g = new Play({ mine: ['Sol Ring', 'Grizzly Bears'], hand: ['Caprichrome'] });
    g.cast('Caprichrome', { cards: ['Sol Ring', 'Grizzly Bears'] });
    expect(g.zone('graveyard')).toEqual(['Sol Ring']);
    expect(g.all('Grizzly Bears')).toHaveLength(1);
  });

  it('Orzhov Euthanist can be cast with nothing to destroy, then haunts', () => {
    const g = new Play({ hand: ['Orzhov Euthanist', 'Murder', 'Shock', 'Murder'], theirs: ['Colossal Dreadmaw', 'Hill Giant'] });
    g.cast('Orzhov Euthanist');
    expect(g.all('Orzhov Euthanist')).toHaveLength(1);
    expect(g.log().join('\n')).toMatch(/has no legal target/);
    g.cast('Murder', { targets: ['Orzhov Euthanist', 'Colossal Dreadmaw'] });
    g.cast('Shock', { targets: ['Hill Giant'] }).cast('Murder', { targets: ['Colossal Dreadmaw'] });
    expect(g.all('Hill Giant', g.opp)).toHaveLength(0);
  });
});
