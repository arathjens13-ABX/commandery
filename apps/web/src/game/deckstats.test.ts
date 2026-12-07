import { describe, expect, it } from 'vitest';
import { chanceAtLeastOne, libraryStats, mainType } from './DeckStats';

const deck = [
  { name: 'Forest', count: 10, types: ['land'], cmc: 0 },
  { name: 'Grizzly Bears', count: 4, types: ['creature'], cmc: 2 },
  { name: 'Giant Growth', count: 2, types: ['instant'], cmc: 1 },
  { name: 'Dryad Arbor', count: 1, types: ['land', 'creature'], cmc: 0 },
];

describe('deck tracker', () => {
  it('subtracts the cards you can see from the deck list', () => {
    const st = libraryStats(deck, ['Forest', 'Forest', 'Grizzly Bears', 'Dryad Arbor'], 13);
    expect(st.known).toBe(13);
    expect(st.unaccounted).toBe(0);
    expect(st.lands).toBe(8);
    expect(st.byType).toEqual([{ type: 'creature', n: 3 }, { type: 'instant', n: 2 }, { type: 'land', n: 8 }]);
    expect(st.avgCmc).toBeCloseTo((3 * 2 + 2 * 1) / 5);
  });
  it('flags cards that left unseen', () => {
    expect(libraryStats(deck, [], 15).unaccounted).toBe(-2);
  });
  it('files artifact lands and creature lands as lands', () => {
    expect(mainType(['artifact', 'land'])).toBe('land');
  });
  it('computes draw odds', () => {
    expect(chanceAtLeastOne(10, 40, 1)).toBeCloseTo(0.25);
    expect(chanceAtLeastOne(10, 40, 2)).toBeCloseTo(1 - (30 / 40) * (29 / 39));
    expect(chanceAtLeastOne(0, 40, 3)).toBe(0);
    expect(chanceAtLeastOne(5, 5, 1)).toBe(1);
  });
});
