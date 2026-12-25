// AGR's game, Dec 25: a fetchland offered Morophon. Every creature type is not every land type.
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';
import { matchesFilter, filterCtxFor } from '../src/filters.js';

describe('changeling and subtypes that are not creature types', () => {
  it('Morophon is no land, artifact, enchantment or planeswalker type', () => {
    const g = new Play({ library: ['Morophon, the Boundless'] });
    const game = g.game.g;
    const id = game.s.lists[g.me].library.at(-1)!;
    const o = game.s.objects[id];
    const fc = filterCtxFor(game, g.me, undefined, {});
    for (const type of ['Forest', 'Island', 'Plains', 'Swamp', 'Mountain', 'Gate', 'Desert', 'Equipment', 'Vehicle', 'Aura', 'Shrine', 'Saga', 'Food', 'Jace']) {
      expect([type, matchesFilter(fc, `Card.${type}`, o) || matchesFilter(fc, type, o)]).toEqual([type, false]);
    }
    for (const type of ['Elf', 'Dragon', 'Dryad', 'Goblin']) expect([type, matchesFilter(fc, type, o)]).toEqual([type, true]);
  });
  it('a fetchland does not offer it', () => {
    const g = new Play({ mine: ['Misty Rainforest'], library: ['Forest', 'Morophon, the Boundless'] });
    g.activate('Misty Rainforest', /./, { cards: ['Morophon, the Boundless', 'Forest'] });
    expect(g.zone('library')).toContain('Morophon, the Boundless');
    expect(g.all('Morophon, the Boundless')).toHaveLength(0);
    expect(g.zone('graveyard')).toContain('Misty Rainforest');
  });
});
