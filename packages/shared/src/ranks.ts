import { PROVISIONAL_GAMES } from './protocol.js';

/** Everyone's first rating. */
export const START_RATING = 1000;

const SEASON_2 = { year: 2027, month: 3 };

export function seasonAt(ms: number): number {
  const d = new Date(ms);
  const months = (d.getUTCFullYear() - SEASON_2.year) * 12 + d.getUTCMonth() - SEASON_2.month;
  return Math.max(1, Math.floor(months / 3) + 2);
}
export const seasonEnd = (season: number): number => Date.UTC(SEASON_2.year, SEASON_2.month + (season - 1) * 3, 1);

/** Soft reset */
export const carriedRating = (rating: number, seasonsLater: number): number => START_RATING + (rating - START_RATING) * 0.5 ** Math.max(0, seasonsLater);

export type RankId = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond' | 'mythic';
export const RANKS: readonly { id: RankId; name: string; from: number }[] = [
  { id: 'bronze', name: 'Bronze', from: -Infinity },
  { id: 'silver', name: 'Silver', from: 950 },
  { id: 'gold', name: 'Gold', from: 1050 },
  { id: 'platinum', name: 'Platinum', from: 1125 },
  { id: 'diamond', name: 'Diamond', from: 1200 },
  { id: 'mythic', name: 'Mythic', from: 1300 },
];

export interface Standing {
  rating: number;
  games: number;
  /** Those of the season. */
  seasonGames: number;
}

export function rankOf(s: Standing): (typeof RANKS)[number] | null {
  if (s.games < PROVISIONAL_GAMES || s.seasonGames < 1) return null;
  return RANKS.filter((r) => Math.round(s.rating) >= r.from).at(-1)!;
}
