import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

const M = 'Merfolk of the Pearl Trident';

// Vodalian War Machine
describe('Vodalian War Machine', () => {
  const board = () => new Play({ mine: ['Vodalian War Machine', M, M, M, 'Swamp', 'Swamp', 'Swamp'], hand: ['Murder'] });
  it('destroys the Merfolk tapped for it, and no others', () => {
    const g = board();
    g.activate('Vodalian War Machine', /gets \+2/, { cards: [M] });
    g.activate('Vodalian War Machine', /attack/, { cards: [M] });
    g.cast('Murder', { targets: ['Vodalian War Machine'] });
    expect(g.all(M)).toHaveLength(1);
  });
  it('forgets them on a later turn', () => {
    const g = board();
    g.activate('Vodalian War Machine', /gets \+2/, { cards: [M] });
    g.toOpponentsTurn();
    g.toMyNextTurn();
    g.cast('Murder', { targets: ['Vodalian War Machine'] });
    expect(g.all(M)).toHaveLength(3);
  });
});

// Next of Kin
describe('Next of Kin', () => {
  it('puts a smaller creature onto the battlefield and comes back attached to it', () => {
    const g = new Play({ mine: ['Hill Giant', 'Forest', 'Forest', 'Forest', 'Swamp', 'Swamp', 'Swamp'], hand: ['Next of Kin', 'Memnite', 'Murder'], library: ['Forest', 'Forest'], theirLibrary: ['Forest', 'Forest'] });
    g.cast('Next of Kin', { targets: ['Hill Giant'] });
    g.cast('Murder', { targets: ['Hill Giant'], option: /yes/i, cards: ['Memnite'] });
    g.toOpponentsTurn();
    expect(g.find('Next of Kin').attachedTo).toBe(g.find('Memnite').id);
  });
});
