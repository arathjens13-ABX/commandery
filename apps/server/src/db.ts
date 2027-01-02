import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync as DatabaseSyncT, StatementSync } from 'node:sqlite';
import type { ArtCode, BotLevel, FormatId, GameResult, LadderKind } from '@commandery/shared';

const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_('node:sqlite') as typeof import('node:sqlite');

export interface UserRow {
  id: string; name: string; name_lower: string; registered: number; pass: string | null; created_at: number; last_seen: number;
  recovery: string | null;
}
export interface SaveRow { key: string; at: number; data: string | null; rev: number }
export interface RatingRow { user_id: string; format: string; kind: LadderKind; season: number; rating: number; games: number; wins: number }
export interface LadderDbRow { user_id: string; name: string; rank: number; rating: number; games: number; wins: number; all_games: number }
export interface PlayedRow { game_id: string; placement: number; commanders: string; ended_at: number; private: number; won: number; rating_before: number | null; rating_after: number | null }
export interface StoredSeat {
  id: string; name: string; bot: boolean; level?: BotLevel; userId?: string; preconId?: string;
  deck: { name: string; format: FormatId; commanders: string[]; cards: { name: string; count: number }[]; art?: Record<string, ArtCode> };
}
export interface GameRow {
  id: string; format: string; rated: number; bracket: number | null; pod_size: number; seed: string; engine: string;
  engine_version: string; card_db_version: string; seats: string; config: string; inputs: string; result: string | null;
  started_at: number; ended_at: number | null; simulated: number; aborted: number; private: number;
  build: string;
  bots: number;
}
export interface LiveGameRow {
  game_id: string;
  /** LiveState (journal.ts). */
  state: string;
  tbl: string | null;
  busy: string | null;
  strikes: number;
  resumes: number;
  updated_at: number;
}
export interface LiveInputRow { n: number; input: string; digest: string | null }
export interface MetaGameRow { seats: string; winner: string | null; simulated: number }

const MIGRATIONS: string[] = [
  `CREATE TABLE users (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, name_lower TEXT NOT NULL, registered INTEGER NOT NULL DEFAULT 0,
     pass TEXT, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL
   );
   CREATE INDEX users_name ON users(name_lower);
   CREATE TABLE sessions (
     token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
   );
   CREATE INDEX sessions_user ON sessions(user_id);
   CREATE TABLE ratings (
     user_id TEXT NOT NULL, format TEXT NOT NULL, rating REAL NOT NULL, games INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (user_id, format)
   );
   CREATE INDEX ratings_fmt ON ratings(format, rating DESC);
   CREATE TABLE games (
     id TEXT PRIMARY KEY, format TEXT NOT NULL, rated INTEGER NOT NULL, bracket INTEGER, pod_size INTEGER NOT NULL,
     seed TEXT NOT NULL, engine TEXT NOT NULL, engine_version TEXT NOT NULL, card_db_version TEXT NOT NULL,
     seats TEXT NOT NULL, config TEXT NOT NULL, inputs TEXT NOT NULL DEFAULT '[]', result TEXT,
     started_at INTEGER NOT NULL, ended_at INTEGER, simulated INTEGER NOT NULL DEFAULT 0, aborted INTEGER NOT NULL DEFAULT 0
   );
   CREATE INDEX games_fmt ON games(format, ended_at);
   CREATE TABLE game_players (
     game_id TEXT NOT NULL, user_id TEXT NOT NULL, placement INTEGER NOT NULL, pod INTEGER NOT NULL,
     commanders TEXT NOT NULL, format TEXT NOT NULL, ended_at INTEGER NOT NULL, PRIMARY KEY (game_id, user_id)
   );
   CREATE INDEX game_players_user ON game_players(user_id, ended_at DESC);`,
  `ALTER TABLE games ADD COLUMN private INTEGER NOT NULL DEFAULT 0;`,
  `CREATE TABLE card_reports (
     id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, data BLOB NOT NULL
   );`,
  `ALTER TABLE games ADD COLUMN build TEXT NOT NULL DEFAULT '';
   CREATE INDEX games_ended ON games(ended_at);`,
  `ALTER TABLE users ADD COLUMN recovery TEXT;
   CREATE TABLE saves (
     user_id TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, data TEXT, rev INTEGER NOT NULL, PRIMARY KEY (user_id, key)
   ) WITHOUT ROWID;
   CREATE UNIQUE INDEX saves_rev ON saves(user_id, rev);`,
  `CREATE TABLE ratings2 (
     user_id TEXT NOT NULL, format TEXT NOT NULL, kind TEXT NOT NULL, rating REAL NOT NULL, games INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (user_id, format, kind)
   );
   INSERT INTO ratings2(user_id,format,kind,rating,games,wins) SELECT user_id, format, 'pod', rating, games, wins FROM ratings;
   DROP TABLE ratings;
   ALTER TABLE ratings2 RENAME TO ratings;
   CREATE INDEX ratings_ladder ON ratings(format, kind, rating DESC);
   ALTER TABLE games ADD COLUMN bots INTEGER NOT NULL DEFAULT 0;
   UPDATE games SET bots = (SELECT COUNT(*) FROM json_each(games.seats) WHERE json_extract(value, '$.bot'));`,
  // Seasons
  `CREATE TABLE ratings2 (
     user_id TEXT NOT NULL, format TEXT NOT NULL, kind TEXT NOT NULL, season INTEGER NOT NULL, rating REAL NOT NULL,
     games INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, format, kind, season)
   );
   INSERT INTO ratings2(user_id,format,kind,season,rating,games,wins) SELECT user_id, format, kind, 1, rating, games, wins FROM ratings;
   DROP TABLE ratings;
   ALTER TABLE ratings2 RENAME TO ratings;
   CREATE INDEX ratings_ladder ON ratings(format, kind, season, rating DESC);
   ALTER TABLE game_players ADD COLUMN won INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE game_players ADD COLUMN bots INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE game_players ADD COLUMN private INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE game_players ADD COLUMN rating_before INTEGER;
   ALTER TABLE game_players ADD COLUMN rating_after INTEGER;
   UPDATE game_players SET won = COALESCE(json_extract(g.result, '$.winner') = game_players.user_id, 0), bots = g.bots, private = g.private
     FROM games g WHERE g.id = game_players.game_id;`,
  `CREATE TABLE live_games (
     game_id TEXT PRIMARY KEY, state TEXT NOT NULL, tbl TEXT, busy TEXT, strikes INTEGER NOT NULL DEFAULT 0, resumes INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
   );
   CREATE TABLE live_inputs (
     game_id TEXT NOT NULL, n INTEGER NOT NULL, input TEXT NOT NULL, digest TEXT, PRIMARY KEY (game_id, n)
   ) WITHOUT ROWID;`,
];

export class Db {
  readonly raw: DatabaseSyncT;
  private stmts = new Map<string, StatementSync>();

  constructor(file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.raw.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)');
    const row = this.raw.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null };
    let v = row.v ?? 0;
    while (v < MIGRATIONS.length) {
      this.raw.exec('BEGIN');
      try {
        this.raw.exec(MIGRATIONS[v]!);
        v++;
        this.raw.prepare('INSERT INTO schema_migrations(version) VALUES (?)').run(v);
        this.raw.exec('COMMIT');
      } catch (e) {
        this.raw.exec('ROLLBACK');
        throw e;
      }
    }
  }

  private st(sql: string): StatementSync {
    let s = this.stmts.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      this.stmts.set(sql, s);
    }
    return s;
  }

  tx<T>(fn: () => T): T {
    this.raw.exec('BEGIN');
    try {
      const r = fn();
      this.raw.exec('COMMIT');
      return r;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    }
  }

  close(): void {
    try { this.raw.close(); } catch {}
  }

  // ------------------------------------------------------------ users ----
  insertUser(u: { id: string; name: string; registered: boolean; pass?: string | null }): void {
    const t = Date.now();
    this.st('INSERT INTO users(id,name,name_lower,registered,pass,created_at,last_seen) VALUES (?,?,?,?,?,?,?)')
      .run(u.id, u.name, u.name.toLowerCase(), u.registered ? 1 : 0, u.pass ?? null, t, t);
  }
  userById(id: string): UserRow | undefined {
    return this.st('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  }
  registeredByName(name: string): UserRow | undefined {
    return this.st('SELECT * FROM users WHERE name_lower = ? AND registered = 1').get(name.toLowerCase()) as UserRow | undefined;
  }
  registerUser(id: string, name: string, pass: string, recovery: string): void {
    this.st('UPDATE users SET name=?, name_lower=?, registered=1, pass=?, recovery=? WHERE id=?').run(name, name.toLowerCase(), pass, recovery, id);
  }
  recoverUser(id: string, usedCode: string, pass: string, newCode: string): boolean {
    return this.st('UPDATE users SET pass=?, recovery=? WHERE id=? AND recovery=?').run(pass, newCode, id, usedCode).changes === 1;
  }
  setPassword(id: string, oldPass: string, pass: string): boolean {
    return this.st('UPDATE users SET pass=? WHERE id=? AND pass=?').run(pass, id, oldPass).changes === 1;
  }
  setRecovery(id: string, recovery: string): void {
    this.st('UPDATE users SET recovery=? WHERE id=?').run(recovery, id);
  }
  /** Removes a player for good */
  deleteUser(id: string, shownAs: string): void {
    this.tx(() => {
      const mine = `"userId":${JSON.stringify(id)}`;
      const games = this.st('SELECT id, seats, result FROM games WHERE instr(seats, ?) > 0').all(mine) as unknown as { id: string; seats: string; result: string | null }[];
      for (const g of games) {
        const seats = JSON.parse(g.seats) as StoredSeat[];
        const seat = seats.find((s) => s.userId === id);
        if (!seat) continue;
        let result = g.result;
        if (result) {
          const r = JSON.parse(result) as GameResult;
          if (typeof r.reason === 'string') result = JSON.stringify({ ...r, reason: r.reason.split(seat.name).join(shownAs) });
        }
        seat.name = shownAs;
        delete seat.userId;
        this.st('UPDATE games SET seats=?, result=? WHERE id=?').run(JSON.stringify(seats), result, g.id);
      }
      for (const table of ['saves', 'sessions', 'ratings', 'game_players']) this.st(`DELETE FROM ${table} WHERE user_id=?`).run(id);
      this.st('DELETE FROM users WHERE id=?').run(id);
    });
  }
  touchUser(id: string): void {
    this.st('UPDATE users SET last_seen=? WHERE id=?').run(Date.now(), id);
  }

  // --------------------------------------------------------- sessions ----
  insertSession(tokenHash: string, userId: string, expiresAt: number): void {
    this.st('INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)').run(tokenHash, userId, expiresAt, Date.now());
  }
  sessionUser(tokenHash: string): { user_id: string; expires_at: number } | undefined {
    return this.st('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?').get(tokenHash) as { user_id: string; expires_at: number } | undefined;
  }
  extendSession(tokenHash: string, expiresAt: number): void {
    this.st('UPDATE sessions SET expires_at=? WHERE token_hash=?').run(expiresAt, tokenHash);
  }
  deleteSession(tokenHash: string): void {
    this.st('DELETE FROM sessions WHERE token_hash=?').run(tokenHash);
  }
  deleteSessionsOf(userId: string, exceptTokenHash = ''): void {
    this.st('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(userId, exceptTokenHash);
  }
  purgeExpiredSessions(): void {
    this.st('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  }

  cleanup(now: number, guestRetentionMs: number, keepIds: Iterable<string> = []): { sessions: number; guests: number } {
    const keep = new Set(keepIds);
    return this.tx(() => {
      const sessions = Number(this.st('DELETE FROM sessions WHERE expires_at < ?').run(now).changes);
      const rows = this.st(
        `SELECT id FROM users WHERE registered = 0 AND last_seen < ?
           AND id NOT IN (SELECT user_id FROM game_players)
           AND id NOT IN (SELECT user_id FROM sessions WHERE expires_at >= ?)`,
      ).all(now - guestRetentionMs, now) as unknown as { id: string }[];
      let guests = 0;
      for (const { id } of rows) {
        if (keep.has(id)) continue;
        this.st('DELETE FROM ratings WHERE user_id = ?').run(id);
        this.st('DELETE FROM users WHERE id = ?').run(id);
        guests++;
      }
      return { sessions, guests };
    });
  }

  // ------------------------------------------------ saved decks and settings ----
  save(userId: string, key: string): SaveRow | undefined {
    return this.st('SELECT key, at, data, rev FROM saves WHERE user_id=? AND key=?').get(userId, key) as SaveRow | undefined;
  }
  putSave(userId: string, r: SaveRow): void {
    this.st('INSERT OR REPLACE INTO saves(user_id,key,at,data,rev) VALUES (?,?,?,?,?)').run(userId, r.key, r.at, r.data, r.rev);
  }
  savesAfter(userId: string, rev: number, limit: number): SaveRow[] {
    return this.st('SELECT key, at, data, rev FROM saves WHERE user_id=? AND rev>? ORDER BY rev LIMIT ?').all(userId, rev, limit) as unknown as SaveRow[];
  }
  saveTotals(userId: string): { rev: number; items: number; deleted: number; bytes: number } {
    return this.st('SELECT COALESCE(MAX(rev),0) AS rev, COUNT(data) AS items, COUNT(*)-COUNT(data) AS deleted, COALESCE(SUM(LENGTH(data)),0) AS bytes FROM saves WHERE user_id=?')
      .get(userId) as { rev: number; items: number; deleted: number; bytes: number };
  }
  /** Forgets the oldest deletions. */
  dropOldDeletions(userId: string, count: number): void {
    this.st('DELETE FROM saves WHERE user_id=? AND key IN (SELECT key FROM saves WHERE user_id=? AND data IS NULL ORDER BY rev LIMIT ?)').run(userId, userId, count);
  }

  // ---------------------------------------------------------- ratings ----
  /** Oldest season first. */
  ratingsFor(userId: string): RatingRow[] {
    return this.st('SELECT * FROM ratings WHERE user_id = ? ORDER BY season').all(userId) as unknown as RatingRow[];
  }
  upsertRating(userId: string, format: string, kind: LadderKind, season: number, rating: number, gamesDelta: number, winsDelta: number): void {
    if (!this.userById(userId)) return;
    this.st(
      `INSERT INTO ratings(user_id,format,kind,season,rating,games,wins) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(user_id,format,kind,season) DO UPDATE SET rating=excluded.rating, games=games+excluded.games, wins=wins+excluded.wins`,
    ).run(userId, format, kind, season, rating, gamesDelta, winsDelta);
  }
  ratedGamesBetween(a: string, b: string, sinceMs: number, exceptId: string): number {
    return (this.st(
      `SELECT COUNT(*) AS n FROM game_players x JOIN game_players y ON y.game_id = x.game_id AND y.user_id = ? JOIN games g ON g.id = x.game_id
       WHERE x.user_id = ? AND x.ended_at > ? AND g.rated = 1 AND g.id <> ?`,
    ).get(b, a, sinceMs, exceptId) as { n: number }).n;
  }
  ladder(format: string, kind: LadderKind, season: number, limit: number): LadderDbRow[] {
    return this.st(
      `SELECT r.user_id, u.name, RANK() OVER (ORDER BY r.rating DESC, r.games DESC) AS rank, r.rating, r.games, r.wins,
         (SELECT SUM(p.games) FROM ratings p WHERE p.user_id = r.user_id AND p.format = r.format AND p.kind = r.kind AND p.season <= r.season) AS all_games
       FROM ratings r JOIN users u ON u.id = r.user_id
       WHERE r.format = ? AND r.kind = ? AND r.season = ? AND u.registered = 1 AND r.games > 0 ORDER BY rank LIMIT ?`,
    ).all(format, kind, season, limit) as unknown as LadderDbRow[];
  }
  ladderPlace(r: RatingRow): number {
    return 1 + (this.st(
      `SELECT COUNT(*) AS n FROM ratings r JOIN users u ON u.id = r.user_id
       WHERE r.format = ? AND r.kind = ? AND r.season = ? AND u.registered = 1 AND r.games > 0 AND (r.rating > ? OR (r.rating = ? AND r.games > ?))`,
    ).get(r.format, r.kind, r.season, r.rating, r.rating, r.games) as { n: number }).n;
  }

  // ------------------------------------------------------------ games ----
  insertGame(g: Omit<GameRow, 'inputs' | 'result' | 'ended_at' | 'aborted' | 'private'>): void {
    this.st(
      `INSERT INTO games(id,format,rated,bracket,pod_size,seed,engine,engine_version,card_db_version,seats,config,inputs,result,started_at,ended_at,simulated,aborted,build,bots)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,'[]',NULL,?,NULL,?,0,?,?)`,
    ).run(g.id, g.format, g.rated, g.bracket, g.pod_size, g.seed, g.engine, g.engine_version, g.card_db_version, g.seats, g.config, g.started_at, g.simulated, g.build, g.bots);
  }
  // ---------------------------------------------------- running games ----
  liveStart(id: string, state: string, tbl: string | null): void {
    this.st('INSERT OR REPLACE INTO live_games(game_id,state,tbl,updated_at) VALUES (?,?,?,?)').run(id, state, tbl, Date.now());
  }
  liveBusy(id: string, busy: string | null): void {
    this.st('UPDATE live_games SET busy=? WHERE game_id=?').run(busy, id);
  }
  liveSave(id: string, from: number, rows: Omit<LiveInputRow, 'n'>[], state: string): void {
    this.tx(() => {
      this.st('DELETE FROM live_inputs WHERE game_id=? AND n>=?').run(id, from);
      rows.forEach((r, i) => this.st('INSERT INTO live_inputs(game_id,n,input,digest) VALUES (?,?,?,?)').run(id, from + i, r.input, r.digest));
      this.st('UPDATE live_games SET state=?, busy=NULL, resumes=0, updated_at=? WHERE game_id=?').run(state, Date.now(), id);
    });
  }
  liveState(id: string, state: string): void {
    this.st('UPDATE live_games SET state=?, busy=NULL, resumes=0, updated_at=? WHERE game_id=?').run(state, Date.now(), id);
  }
  liveResume(id: string, busy: string, strikes: number, resumes: number): void {
    this.st('UPDATE live_games SET busy=?, strikes=?, resumes=? WHERE game_id=?').run(busy, strikes, resumes, id);
  }
  liveEnd(id: string): void {
    this.st('DELETE FROM live_inputs WHERE game_id=?').run(id);
    this.st('DELETE FROM live_games WHERE game_id=?').run(id);
  }
  liveGames(): LiveGameRow[] {
    return this.st('SELECT * FROM live_games ORDER BY updated_at DESC').all() as unknown as LiveGameRow[];
  }
  liveInputs(id: string): LiveInputRow[] {
    return this.st('SELECT n, input, digest FROM live_inputs WHERE game_id=? ORDER BY n').all(id) as unknown as LiveInputRow[];
  }
  resumedGame(id: string, build: string, rated: boolean): void {
    this.st('UPDATE games SET build=?, rated=? WHERE id=?').run(build, rated ? 1 : 0, id);
  }
  finishGame(id: string, inputsJson: string, result: GameResult | (GameResult & { aborted: true }), aborted: boolean, rated: boolean): void {
    this.st('UPDATE games SET inputs=?, result=?, ended_at=?, aborted=?, rated=? WHERE id=?')
      .run(inputsJson, JSON.stringify(result), Date.now(), aborted ? 1 : 0, rated ? 1 : 0, id);
  }
  insertGamePlayer(gameId: string, userId: string, placement: number, pod: number, commanders: string[], format: string, o: { won: boolean; bots: number; private: boolean }): void {
    if (!this.userById(userId)) return;
    this.st('INSERT OR REPLACE INTO game_players(game_id,user_id,placement,pod,commanders,format,ended_at,won,bots,private) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(gameId, userId, placement, pod, JSON.stringify(commanders), format, Date.now(), o.won ? 1 : 0, o.bots, o.private ? 1 : 0);
  }
  setGameRating(gameId: string, userId: string, before: number, after: number): void {
    this.st('UPDATE game_players SET rating_before=?, rating_after=? WHERE game_id=? AND user_id=?').run(before, after, gameId, userId);
  }
  setGamePrivate(id: string): void {
    this.st('UPDATE games SET private=1 WHERE id=?').run(id);
  }
  gameInfo(id: string): Omit<GameRow, 'inputs'> | undefined {
    return this.st('SELECT id,format,rated,seats,config,result,ended_at,aborted,private,build FROM games WHERE id = ?').get(id) as Omit<GameRow, 'inputs'> | undefined;
  }
  game(id: string): GameRow | undefined {
    return this.st('SELECT * FROM games WHERE id = ?').get(id) as GameRow | undefined;
  }
  commandersOf(userId: string, format: string, withBots: boolean): { commanders: string; games: number; wins: number }[] {
    return this.st(
      `SELECT commanders, COUNT(*) AS games, SUM(won) AS wins FROM game_players
       WHERE user_id = ? AND format = ? AND (bots > 0) = ? GROUP BY commanders ORDER BY games DESC, wins DESC, MAX(ended_at) DESC`,
    ).all(userId, format, withBots ? 1 : 0) as unknown as { commanders: string; games: number; wins: number }[];
  }
  recentGamesFor(userId: string, format: string, withBots: boolean, viewerId: string, limit: number): PlayedRow[] {
    return this.st(
      `SELECT game_id, placement, commanders, ended_at, private, won, rating_before, rating_after FROM game_players x
       WHERE user_id = ? AND format = ? AND (bots > 0) = ?
         AND (private = 0 OR EXISTS (SELECT 1 FROM game_players y WHERE y.game_id = x.game_id AND y.user_id = ?))
       ORDER BY ended_at DESC LIMIT ?`,
    ).all(userId, format, withBots ? 1 : 0, viewerId, limit) as unknown as PlayedRow[];
  }
  endedGamesOf(userId: string, sinceMs: number, limit: number): Omit<GameRow, 'inputs'>[] {
    return this.st(
      `SELECT id,format,rated,seats,config,result,ended_at,aborted,private,build FROM games
       WHERE ended_at > ? AND simulated=0 AND result IS NOT NULL AND instr(seats, ?) > 0 ORDER BY ended_at DESC LIMIT ?`,
    ).all(sinceMs, `"userId":${JSON.stringify(userId)}`, limit) as unknown as Omit<GameRow, 'inputs'>[];
  }
  finishedGames(format: string, fromMs: number | null, toMs: number | null, bracket: number | null, withBots: boolean): IterableIterator<MetaGameRow> {
    let sql = `SELECT seats, json_extract(result,'$.winner') AS winner, simulated FROM games
      WHERE format=? AND ended_at IS NOT NULL AND aborted=0 AND result IS NOT NULL AND json_extract(config,'$.variant') IS NULL AND bots ${withBots ? '> 0' : '= 0'}`;
    const args: (string | number)[] = [format];
    if (fromMs !== null) { sql += ' AND ended_at >= ?'; args.push(fromMs); }
    if (toMs !== null) { sql += ' AND ended_at < ?'; args.push(toMs); }
    if (bracket !== null) { sql += ' AND bracket = ?'; args.push(bracket); }
    return this.raw.prepare(sql).iterate(...args) as unknown as IterableIterator<MetaGameRow>;
  }
  // ----------------------------------------------------- card reports ----
  insertCardReport(data: Uint8Array, keep: number): number {
    const id = Number(this.st('INSERT INTO card_reports(created_at,data) VALUES (?,?)').run(Date.now(), data).lastInsertRowid);
    this.st('DELETE FROM card_reports WHERE id <= ?').run(id - keep);
    return id;
  }
  cardReportsAfter(id: number, limit: number): { id: number; created_at: number; data: Uint8Array }[] {
    return this.st('SELECT id, created_at, data FROM card_reports WHERE id > ? ORDER BY id LIMIT ?').all(id, limit) as unknown as { id: number; created_at: number; data: Uint8Array }[];
  }
  deleteCardReportsBefore(ms: number): number {
    return Number(this.st('DELETE FROM card_reports WHERE created_at < ?').run(ms).changes);
  }
  abortOrphans(): number {
    this.raw.exec('DELETE FROM live_games WHERE game_id NOT IN (SELECT id FROM games WHERE ended_at IS NULL); DELETE FROM live_inputs WHERE game_id NOT IN (SELECT game_id FROM live_games);');
    const res = this.raw.prepare(
      `UPDATE games SET aborted=1, ended_at=?, result=? WHERE ended_at IS NULL AND id NOT IN (SELECT game_id FROM live_games)`,
    ).run(Date.now(), JSON.stringify({ winner: null, placements: [], turns: 0, reason: 'Server restarted', aborted: true }));
    return Number(res.changes);
  }
  abortLive(id: string, inputsJson: string, reason: string, turns: number): void {
    this.tx(() => {
      this.st('UPDATE games SET inputs=?, aborted=1, ended_at=?, result=? WHERE id=?').run(inputsJson, Date.now(), JSON.stringify({ winner: null, placements: [], turns, reason, aborted: true }), id);
      this.liveEnd(id);
    });
  }
}
