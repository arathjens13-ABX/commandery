// Seasons and ranks of the ladder. Server and browser both work them out from the same few numbers.
import { PROVISIONAL_GAMES } from './protocol.js';

/** Everyone's first rating. */
export const START_RATING = 1000;

/** Season 1 runs until this moment (it takes in everything from before seasons); every later season is three calendar months, in UTC. */
const SEASON_2 = { year: 2027, month: 3 };

/** The season a moment belongs to, counted from 1. */
export function seasonAt(ms: number): number {
  const d = new Date(ms);
  const months = (d.getUTCFullYear() - SEASON_2.year) * 12 + d.getUTCMonth() - SEASON_2.month;
  return Math.max(1, Math.floor(months / 3) + 2);
}
/** When a season ends and the next one begins (epoch ms). */
export const seasonEnd = (season: number): number => Date.UTC(SEASON_2.year, SEASON_2.month + (season - 1) * 3, 1);

/** Soft reset: each season that begins brings a rating half the way back to the start. */
export const carriedRating = (rating: number, seasonsLater: number): number => START_RATING + (rating - START_RATING) * 0.5 ** Math.max(0, seasonsLater);

export type RankId = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond' | 'mythic';
/** Lowest first. `from`: the lowest rating (rounded, as shown) of the rank. */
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
  /** Rated games so far, over all seasons. */
  games: number;
  /** Those of the season. */
  seasonGames: number;
}

/** A player's rank, or null while there is none: the rating is provisional, or they have not played a rated game this season. */
export function rankOf(s: Standing): (typeof RANKS)[number] | null {
  if (s.games < PROVISIONAL_GAMES || s.seasonGames < 1) return null;
  return RANKS.filter((r) => Math.round(s.rating) >= r.from).at(-1)!;
}
