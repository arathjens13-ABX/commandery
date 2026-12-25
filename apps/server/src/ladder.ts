import { REPEAT_FREE, REPEAT_WINDOW_DAYS, type FormatId, type GameResult, type LadderKind, type LadderRow, type RatingChange } from '@commandery/shared';
import type { Db } from './db.js';

export const START_RATING = 1000;

/** How much a rated game between two players counts after `before` recent ones: 1, 1, 1/2, 1/4, ... so trading wins stops paying. */
export const repeatWeight = (before: number): number => 0.5 ** Math.max(0, before - REPEAT_FREE + 1);

/**
 * Pairwise multiplayer Elo by placement groups. Every pair (i, j) is scored 1 / 0.5 / 0 by placement group order
 * (same group = tie = 0.5), K = 32 / (podSize - 1), times the pair's weight. Returns the rating delta per player. `podSize` counts
 * the unrated players at the table too, so two rated players in a pod of four move as little as in any pod of four.
 */
export function computeElo(ratings: Record<string, number>, placements: string[][], podSize = Object.keys(ratings).length, weight: (a: string, b: string) => number = () => 1): Record<string, number> {
  const ids = Object.keys(ratings);
  const n = ids.length;
  const delta: Record<string, number> = Object.fromEntries(ids.map((i) => [i, 0]));
  if (n < 2) return delta;
  const rank = new Map<string, number>();
  placements.forEach((grp, gi) => grp.forEach((p) => rank.set(p, gi)));
  const last = placements.length;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      const ia = ids[a]!, ib = ids[b]!;
      const k = (32 / (podSize - 1)) * weight(ia, ib);
      const ra = rank.get(ia) ?? last, rb = rank.get(ib) ?? last;
      const sa = ra < rb ? 1 : ra === rb ? 0.5 : 0;
      const ea = 1 / (1 + Math.pow(10, (ratings[ib]! - ratings[ia]!) / 400));
      delta[ia]! += k * (sa - ea);
      delta[ib]! += k * ((1 - sa) - (1 - ea));
    }
  }
  return delta;
}

export interface RatedGame {
  id: string;
  format: FormatId;
  kind: LadderKind;
  podSize: number;
  /** The rated players: registered when the game started. */
  players: string[];
  result: GameResult;
  /** Early-ended game: the losers lose, nobody gains. */
  lossOnly: boolean;
}

/** Applies a rated game's result to the DB (call inside a transaction). Returns rounded before/after per user. */
export function applyRatings(db: Db, g: RatedGame): Record<string, RatingChange> {
  const since = Date.now() - REPEAT_WINDOW_DAYS * 86_400_000;
  const weights = new Map<string, number>();
  const pair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  g.players.forEach((a, i) => { for (const b of g.players.slice(i + 1)) weights.set(pair(a, b), repeatWeight(db.ratedGamesBetween(a, b, since, g.id))); });
  const weight = (a: string, b: string) => weights.get(pair(a, b))!;
  const before: Record<string, number> = {};
  for (const id of g.players) before[id] = db.rating(id, g.format, g.kind)?.rating ?? START_RATING;
  const delta = computeElo(before, g.result.placements, g.podSize, weight);
  const out: Record<string, RatingChange> = {};
  for (const id of g.players) {
    const after = before[id]! + (g.lossOnly ? Math.min(0, delta[id]!) : delta[id]!);
    db.upsertRating(id, g.format, g.kind, after, 1, g.result.winner === id ? 1 : 0);
    const others = g.players.filter((p) => p !== id);
    const counted = others.reduce((s, p) => s + weight(id, p), 0) / others.length;
    out[id] = { before: Math.round(before[id]!), after: Math.round(after), ...(counted < 1 ? { counted } : {}) };
  }
  return out;
}

export function getLadder(db: Db, format: FormatId, kind: LadderKind): LadderRow[] {
  return db.ladder(format, kind, 100).map((r, i) => ({
    rank: i + 1, userId: r.user_id, name: r.name, rating: Math.round(r.rating), games: r.games, wins: r.wins,
  }));
}
