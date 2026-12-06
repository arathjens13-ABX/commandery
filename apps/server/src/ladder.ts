import type { GameResult, LadderRow, FormatId } from '@commandery/shared';
import type { Db } from './db.js';

export const START_RATING = 1000;

/**
 * Pairwise multiplayer Elo by placement groups. Every pair (i, j) is scored 1 / 0.5 / 0 by placement group order
 * (same group = tie = 0.5), K = 32 / (N - 1). Returns the rating delta per player.
 */
export function computeElo(ratings: Record<string, number>, placements: string[][]): Record<string, number> {
  const ids = Object.keys(ratings);
  const n = ids.length;
  const delta: Record<string, number> = Object.fromEntries(ids.map((i) => [i, 0]));
  if (n < 2) return delta;
  const rank = new Map<string, number>();
  placements.forEach((grp, gi) => grp.forEach((p) => rank.set(p, gi)));
  const last = placements.length;
  const k = 32 / (n - 1);
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      const ia = ids[a]!, ib = ids[b]!;
      const ra = rank.get(ia) ?? last, rb = rank.get(ib) ?? last;
      const sa = ra < rb ? 1 : ra === rb ? 0.5 : 0;
      const ea = 1 / (1 + Math.pow(10, (ratings[ib]! - ratings[ia]!) / 400));
      delta[ia]! += k * (sa - ea);
      delta[ib]! += k * ((1 - sa) - (1 - ea));
    }
  }
  return delta;
}

/** Applies a rated game's result to the DB (call inside a transaction). Returns rounded before/after per user. */
export function applyRatings(db: Db, format: FormatId, humanIds: string[], result: GameResult, lossOnly = false): Record<string, { before: number; after: number }> {
  const before: Record<string, number> = {};
  for (const id of humanIds) before[id] = db.rating(id, format)?.rating ?? START_RATING;
  const delta = computeElo(before, result.placements);
  const out: Record<string, { before: number; after: number }> = {};
  for (const id of humanIds) {
    const d = lossOnly ? Math.min(0, delta[id]!) : delta[id]!; // lossOnly: early-ended game, nobody gains
    const after = before[id]! + d;
    db.upsertRating(id, format, after, 1, result.winner === id ? 1 : 0);
    out[id] = { before: Math.round(before[id]!), after: Math.round(after) };
  }
  return out;
}

export function getLadder(db: Db, format: FormatId): LadderRow[] {
  return db.ladder(format, 100).map((r, i) => ({
    rank: i + 1, userId: r.user_id, name: r.name, rating: Math.round(r.rating), games: r.games, wins: r.wins,
  }));
}
