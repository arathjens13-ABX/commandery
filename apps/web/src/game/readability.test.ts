import { describe, expect, it } from 'vitest';
import { counterInfo, counterName, keywordTags, ptShift, sortedCounters } from './readability';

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

describe('counterInfo', () => {
  it('shows +1/+1 and -1/-1 counters as the total change', () => {
    expect(counterInfo('P1P1', 3)).toMatchObject({ kind: 'plus', value: '+1/+1', times: 3, full: '3 +1/+1 counters (+3/+3 in all)' });
    expect(counterInfo('P1P1', 1)).toMatchObject({ kind: 'plus', value: '+1/+1', full: '1 +1/+1 counter' });
    expect(counterInfo('P1P1', 1).times).toBeUndefined();
    expect(counterInfo('-1/-1', 2)).toMatchObject({ kind: 'minus', value: '-1/-1', times: 2 });
  });
  it('names other counters readably', () => {
    expect(counterInfo('LOYALTY', 4)).toMatchObject({ kind: 'loyalty', value: '4', label: 'LOYALTY', full: '4 loyalty counters' });
    expect(counterInfo('CHARGE', 1)).toMatchObject({ kind: 'other', label: 'CHARGE', full: '1 charge counter' });
    expect(counterName('TIME_TRAVEL')).toBe('Time Travel');
  });
  it('puts power/toughness counters first, then loyalty-like, then the rest', () => {
    expect(sortedCounters({ CHARGE: 1, LOYALTY: 3, P1P1: 2, OIL: 0 }).map(([k]) => k)).toEqual(['P1P1', 'LOYALTY', 'CHARGE']);
  });
});
