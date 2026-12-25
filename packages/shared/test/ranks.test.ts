import { describe, expect, it } from 'vitest';
import { carriedRating, rankOf, seasonAt, seasonEnd } from '../src/index.js';

describe('seasons', () => {
  it('season 1 takes in everything before April 2027, then each is three months', () => {
    const at = (s: string) => seasonAt(Date.parse(s));
    expect([at('2025-01-01'), at('2026-12-25'), at('2027-03-31T23:59:59.999Z')]).toEqual([1, 1, 1]);
    expect([at('2027-04-01T00:00:00Z'), at('2027-06-30'), at('2027-07-01'), at('2027-12-31'), at('2028-01-01')]).toEqual([2, 2, 3, 4, 5]);
    for (let s = 1; s < 12; s++) expect([seasonAt(seasonEnd(s) - 1), seasonAt(seasonEnd(s))]).toEqual([s, s + 1]);
  });
  it('bring a rating halfway back each time', () => {
    expect([0, 1, 2].map((n) => carriedRating(1200, n))).toEqual([1200, 1100, 1050]);
    expect(carriedRating(900, 1)).toBe(950);
  });
});

describe('ranks', () => {
  const rank = (rating: number, games = 10, seasonGames = 1) => rankOf({ rating, games, seasonGames })?.id ?? null;
  it('follow the rating as shown', () => {
    expect([700, 949.4, 949.6, 1000, 1050, 1125, 1200, 1299, 1300, 2000].map((r) => rank(r))).toEqual(['bronze', 'bronze', 'silver', 'silver', 'gold', 'platinum', 'diamond', 'diamond', 'mythic', 'mythic']);
  });
  it('need 10 games, one of them this season', () => {
    expect([rank(1200, 9), rank(1200, 10, 0), rank(1200, 10)]).toEqual([null, null, 'diamond']);
  });
});
