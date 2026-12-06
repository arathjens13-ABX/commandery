import { describe, expect, it } from 'vitest';
import { keywordTags, ptShift } from './readability';

describe('board readability', () => {
  it('compares power/toughness with the printed card', () => {
    expect(ptShift({ power: 3, toughness: 3 }, { power: '1', toughness: '1' })).toBe('up');
    expect(ptShift({ power: 1, toughness: 1 }, { power: '2', toughness: '2' })).toBe('down');
    expect(ptShift({ power: 4, toughness: 1 }, { power: '2', toughness: '2' })).toBe('mixed');
    expect(ptShift({ power: 2, toughness: 2 }, { power: '2', toughness: '2' })).toBeNull();
    expect(ptShift({ power: 5, toughness: 5 }, { power: '*', toughness: '*' })).toBeNull();
  });
  it('tags keywords in a fixed order, including Ward {2}', () => {
    expect(keywordTags(['Trample', 'flying', 'Ward {2}', 'Prowess']).map((k) => k.tag)).toEqual(['FLY', 'TRM', 'WRD']);
  });
});
