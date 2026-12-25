// What a player's page shows of their games. Only accounts have one: a guest's name can belong to somebody else tomorrow.
import type { FormatId, GameResult, GameVariant, ProfileGame, ProfileGames } from '@commandery/shared';
import type { Db, PlayedRow, StoredSeat } from './db.js';
import { replayable } from './gameRoom.js';

const COMMANDERS = 6;
const RECENT = 10;

function profileGame(db: Db, userId: string, p: PlayedRow): ProfileGame | null {
  const row = db.gameInfo(p.game_id);
  if (!row?.result) return null;
  const result = JSON.parse(row.result) as GameResult;
  const variant = (JSON.parse(row.config) as { variant?: { kind: GameVariant } }).variant?.kind;
  return {
    gameId: p.game_id, at: new Date(p.ended_at).toISOString(), turns: result.turns, placement: p.placement,
    outcome: p.won ? 'won' : result.winner ? 'lost' : 'draw', commanders: JSON.parse(p.commanders) as string[],
    others: (JSON.parse(row.seats) as StoredSeat[]).filter((s) => s.userId !== userId).map((s) => {
      const u = s.userId ? db.userById(s.userId) : undefined; // guests who registered later go by their account's name
      return { name: u?.registered ? u.name : s.name, commanders: s.deck.commanders, ...(s.bot ? { bot: true } : {}), ...(u?.registered ? { account: true } : {}) };
    }),
    ...(p.rating_before !== null && p.rating_after !== null ? { rating: { before: p.rating_before, after: p.rating_after } } : {}),
    ...(variant ? { variant } : {}),
    replay: replayable(row),
  };
}

export function profileGames(db: Db, userId: string, viewerId: string, format: FormatId, withBots: boolean): ProfileGames {
  const played = db.commandersOf(userId, format, withBots);
  return {
    games: played.reduce((n, r) => n + r.games, 0),
    wins: played.reduce((n, r) => n + r.wins, 0),
    commanders: played.slice(0, COMMANDERS).map((r) => ({ names: JSON.parse(r.commanders) as string[], games: r.games, wins: r.wins })),
    recent: db.recentGamesFor(userId, format, withBots, viewerId, RECENT).map((p) => profileGame(db, userId, p)).filter((g) => g !== null),
  };
}
