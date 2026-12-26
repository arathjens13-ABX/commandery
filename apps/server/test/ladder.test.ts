// Ladder fairness: who is rated, repeated opponents, duels and pods apart; and the statistics of games between people.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { applyRatings, computeElo, getLadder, repeatWeight, standings, type RatedGame } from '../src/ladder.js';
import { Db } from '../src/db.js';
import { TestClient, fixtureDeck, seatTable, startServer } from './helpers.js';

let srv: ServerHandle;
let clients: TestClient[] = [];
beforeEach(async () => { srv = await startServer({ metaCacheMs: 0 }); });
afterEach(async () => { for (const c of clients) await c.close(); clients = []; await srv.close(); });

const client = async (name: string, register = true) => { const c = await TestClient.login(srv, name, { register }); clients.push(c); return c; };
const create = (c: TestClient, o = {}) => c.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: true, deck: fixtureDeck(), ...o });
const ladder = async (c: TestClient, kind?: string) => (await c.req({ t: 'getLadder', format: 'commander', ...(kind ? { kind } : {}) })).rows as { name: string; rating: number; games: number; wins: number }[];

/** The game just started: everyone but the first concedes. Returns the gameOver message. */
async function firstWins(cs: TestClient[], not?: string) {
  const { gameId } = await cs[0]!.waitFor((m) => m.t === 'gameStart' && m.gameId !== not);
  for (const c of cs.slice(1)) {
    for (let i = 0; ; i++) {
      const v = c.msgs.findLast((m) => m.t === 'gameView' && m.gameId === gameId);
      if (v && (await c.req({ t: 'game', gameId, version: v.view.version, input: { type: 'concede' } })).t === 'ok') break;
      if (i > 100) throw new Error('could not concede');
      await new Promise((r) => setTimeout(r, 20));
    }
  }
  return cs[0]!.waitFor((m) => m.t === 'gameOver' && m.gameId === gameId);
}
async function play(cs: TestClient[], opts: { rated?: boolean } = {}) {
  const tableId = await seatTable(cs[0]!, cs.slice(1), opts);
  const last = cs[0]!.msgs.findLast((m) => m.t === 'gameStart')?.gameId;
  expect((await cs[0]!.req({ t: 'startTable', tableId })).t).toBe('ok');
  const over = await firstWins(cs, last);
  for (const c of cs) await c.req({ t: 'leaveTable', tableId });
  return over;
}

describe('which tables are rated', () => {
  it('refuses rated tables that not everyone can join', async () => {
    const a = await client('Ann');
    for (const o of [{ password: 'pw' }, { unlisted: true }, { practice: true }]) {
      expect(await create(a, o)).toMatchObject({ t: 'error', code: 'invalid' });
      const t = await create(a, { ...o, rated: false });
      expect(t).toMatchObject({ t: 'table', table: { rated: false } });
      await a.req({ t: 'leaveTable', tableId: t.table.id });
    }
    expect(await create(a)).toMatchObject({ t: 'table', table: { rated: true } });
  });

  it('a duel with a guest is casual, and guests in a pod neither win nor cost rating', async () => {
    const [a, b, g, h] = [await client('Ann'), await client('Bob'), await client('Gus', false), await client('Hal', false)];
    const duel = await play([a, g]);
    expect(duel.ratingChanges).toEqual({});
    expect(srv.db.game(duel.gameId)!.rated).toBe(0);
    const pod = await play([a, g, h, b]);
    expect(pod.ratingChanges).toEqual({ [a.userId]: { before: 1000, after: 1005, games: 1, seasonGames: 1 }, [b.userId]: { before: 1000, after: 995, games: 1, seasonGames: 1 } }); // one pair of a pod of four
    expect((await ladder(a)).map((r) => r.name)).toEqual(['Ann', 'Bob']);
  });

  it('marks guests on the table', async () => {
    const [a, g] = [await client('Ann'), await client('Gus', false)];
    await seatTable(a, [g]);
    const t = a.msgs.findLast((m) => m.t === 'table')!.table;
    expect(t.players.map((p: any) => !!p.guest)).toEqual([false, true]);
  });

  it('rates the queue', async () => {
    const [a, b] = [await client('Ann'), await client('Bob')];
    for (const c of [a, b]) await c.req({ t: 'queue', format: 'commander', podSize: 2, bracket: null, deck: fixtureDeck() });
    expect((await firstWins([a, b])).ratingChanges[a.userId]).toMatchObject({ before: 1000, after: 1016 });
  });
});

describe('duels and pods', () => {
  it('have their own ratings and ladders', async () => {
    const [a, b, d] = [await client('Ann'), await client('Bob'), await client('Dee')];
    await play([a, b]);
    await play([b, a, d]);
    expect((await ladder(a, 'duel')).map((r) => [r.name, r.rating, r.games, r.wins])).toEqual([['Ann', 1016, 1, 1], ['Bob', 984, 1, 0]]);
    const pods = await ladder(a);
    expect(pods.map((r) => r.name)[0]).toBe('Bob');
    expect(pods.map((r) => r.games)).toEqual([1, 1, 1]);
    expect(await ladder(a, 'pod')).toEqual(pods);
    expect((await a.req({ t: 'getLadder', format: 'commander', kind: 'solo' })).code).toBe('invalid');
    const me = (await b.req({ t: 'getUser', name: 'Ann' })).user;
    expect(me.ratings.commander.duel).toEqual({ rating: 1016, games: 1, seasonGames: 1 });
    expect(me.ratings.commander.pod.games).toBe(1);
  });
});

describe('repeated opponents', () => {
  it('count less and less, also through Rematch, for the winner and the loser', async () => {
    const [a, b] = [await client('Ann'), await client('Bob')];
    const tableId = await seatTable(a, [b]);
    await a.req({ t: 'startTable', tableId });
    const counted: (number | undefined)[] = [];
    let last: string | undefined;
    for (let i = 0; i < 4; i++) {
      const over = await firstWins([a, b], last);
      last = over.gameId;
      const [x, y] = [over.ratingChanges[a.userId], over.ratingChanges[b.userId]];
      expect(Math.abs(x.after - x.before + y.after - y.before)).toBeLessThanOrEqual(1);
      expect(y.counted).toBe(x.counted);
      counted.push(x.counted);
      if (i < 3) for (const c of [a, b]) expect((await c.req({ t: 'rematch', gameId: last })).t).toBe('table');
    }
    expect(counted).toEqual([undefined, undefined, 0.5, 0.25]);
  });

  const db = () => { const d = new Db(':memory:'); for (const id of ['a', 'b', 'c', 'd']) d.insertUser({ id, name: id, registered: true }); return d; };
  const record = (d: Db, id: string, players: string[], rated = true, lossOnly = false) => {
    d.insertGame({ id, format: 'commander', rated: 1, bracket: null, pod_size: players.length, seed: '', engine: '', engine_version: '', card_db_version: '', seats: '[]', config: '{}', started_at: 0, simulated: 0, build: '', bots: 0 });
    const result = { winner: players[0]!, placements: players.map((p) => [p]), turns: 9, reason: '' };
    d.finishGame(id, '[]', result, false, rated);
    players.forEach((p, i) => d.insertGamePlayer(id, p, i + 1, players.length, [], 'commander', { won: i === 0, bots: 0, private: false }));
    const g: RatedGame = { id, format: 'commander', kind: players.length > 2 ? 'pod' : 'duel', podSize: players.length, players, result, lossOnly };
    return rated ? applyRatings(d, g) : {};
  };

  it('are counted pair by pair, over duels and pods together, rated games only', () => {
    const d = db();
    record(d, 'casual', ['a', 'b'], false);
    expect(record(d, 'g1', ['a', 'b']).a!.counted).toBeUndefined();
    expect(record(d, 'g2', ['b', 'a']).a!.counted).toBeUndefined();
    const pod = record(d, 'g3', ['a', 'b', 'c', 'd']); // only a against b is a repeat
    expect(pod.a!.counted).toBeCloseTo((0.5 + 1 + 1) / 3);
    expect(pod.c!.counted).toBeUndefined();
  });

  it('are forgotten after a week', () => {
    const d = db();
    for (const id of ['g1', 'g2', 'g3']) record(d, id, ['a', 'b']);
    d.raw.prepare('UPDATE game_players SET ended_at = ended_at - ?').run(7 * 86_400_000 + 1000);
    expect(record(d, 'g4', ['a', 'b']).a!.counted).toBeUndefined();
  });

  it('make trading wins pay no more than about three games a week', () => {
    const d = db();
    for (let i = 0; i < 60; i++) record(d, `g${i}`, ['a', 'b']);
    expect(standings(d, 'a').commander!.duel!.rating).toBeLessThan(1000 + 3 * 16);
    expect([0, 1, 2, 3, 4].map(repeatWeight)).toEqual([1, 1, 0.5, 0.25, 0.125]);
  });

  it('early-ended games cost the loser and give nobody anything', () => {
    const d = db();
    const out = record(d, 'g1', ['a', 'b'], true, true);
    expect(out.a).toMatchObject({ before: 1000, after: 1000 });
    expect(out.b!.after).toBe(984);
  });

  it('a pair moves as much with unrated players beside it as in a full pod', () => {
    const two = computeElo({ a: 1000, b: 1000 }, [['a'], ['x'], ['y'], ['b']], 4);
    expect(two.a).toBeCloseTo(32 / 3 / 2, 6);
    expect(two.a! + two.b!).toBeCloseTo(0, 6);
  });
});

describe('statistics', () => {
  it('show games between people by default, games with a bot apart, and leave out Archenemy', async () => {
    const stats = async (games?: string) => (await a.req({ t: 'getMeta', format: 'commander', ...(games ? { games } : {}) })).stats;
    const [a, b] = [await client('Ann'), await client('Bob')];
    await play([a, b], { rated: false });
    expect(await stats()).toMatchObject({ games: 'people', totalGames: 1, totalDecks: 2 });
    expect((await stats()).commanders.map((r: any) => [r.name, r.wins])).toEqual([['Fixture Commander', 1], ['Fixture Commander Two', 0]]);
    expect(await stats('bots')).toMatchObject({ games: 'bots', totalGames: 0 });

    // the same game with other circumstances
    const row = srv.db.raw.prepare('SELECT id FROM games').get() as { id: string };
    const copy = (id: string, set: string) => {
      const cols = 'format,rated,bracket,pod_size,seed,engine,engine_version,card_db_version,seats,config,inputs,result,started_at,ended_at,simulated,aborted,private,build,bots';
      srv.db.raw.exec(`INSERT INTO games(id,${cols}) SELECT '${id}',${cols} FROM games WHERE id='${row.id}'; UPDATE games SET ${set} WHERE id='${id}'`);
    };
    copy('withbot', 'bots=1');
    copy('arch', `config='{"variant":{"kind":"archenemy","archenemy":"x"}}'`);
    copy('stopped', 'aborted=1');
    expect((await stats()).totalGames).toBe(1);
    expect(await stats('bots')).toMatchObject({ totalGames: 1, simulated: false });
  });

  it('counts the bots of a new game', async () => {
    const a = await client('Ann');
    const t = (await create(a, { rated: false, maxPlayers: 3 })).table.id;
    for (let i = 0; i < 2; i++) await a.req({ t: 'addBot', tableId: t });
    await a.req({ t: 'ready', tableId: t, ready: true });
    await a.req({ t: 'startTable', tableId: t });
    const { gameId } = await a.waitFor((m) => m.t === 'gameStart');
    expect(srv.db.game(gameId)!.bots).toBe(2);
  });
});

describe('a database from before', () => {
  it('keeps its ratings as pod ratings and learns which games had bots', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ladder-'));
    const file = path.join(dir, 'old.db');
    try {
      new Db(file).close();
      const raw = new DatabaseSync(file);
      raw.exec(`DROP TABLE ratings; DROP TABLE live_games; DROP TABLE live_inputs; ALTER TABLE games DROP COLUMN bots; DELETE FROM schema_migrations WHERE version >= 6;
        ${['won', 'bots', 'private', 'rating_before', 'rating_after'].map((c) => `ALTER TABLE game_players DROP COLUMN ${c};`).join(' ')}
        CREATE TABLE ratings (user_id TEXT NOT NULL, format TEXT NOT NULL, rating REAL NOT NULL, games INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, format));
        CREATE INDEX ratings_fmt ON ratings(format, rating DESC);
        INSERT INTO ratings VALUES ('a','commander',1040.5,3,2);`);
      const game = raw.prepare(`INSERT INTO games(id,format,rated,pod_size,seed,engine,engine_version,card_db_version,seats,config,started_at) VALUES (?,'commander',0,2,'','','','',?,'{}',0)`);
      game.run('people', JSON.stringify([{ id: 'a', name: '"bot":true', bot: false }, { id: 'b', bot: false }]));
      game.run('mixed', JSON.stringify([{ id: 'a', bot: false }, { id: 'b', bot: true }, { id: 'c', bot: true }]));
      raw.exec(`UPDATE games SET result='{"winner":"a"}', private=1 WHERE id='mixed'`);
      for (const [g, u] of [['people', 'a'], ['mixed', 'a'], ['mixed', 'b'], ['gone', 'a']]) raw.prepare(`INSERT INTO game_players VALUES (?,?,1,2,'[]','commander',0)`).run(g!, u!);
      raw.close();
      const db = new Db(file);
      expect(db.raw.prepare('SELECT game_id, user_id, won, bots, private FROM game_players ORDER BY rowid').all().map((r) => Object.values(r))).toEqual([['people', 'a', 0, 0, 0], ['mixed', 'a', 1, 2, 1], ['mixed', 'b', 0, 2, 1], ['gone', 'a', 0, 0, 0]]);
      db.insertUser({ id: 'a', name: 'Ann', registered: true });
      expect(db.ratingsFor('a')).toMatchObject([{ kind: 'pod', season: 1, rating: 1040.5, games: 3, wins: 2 }]);
      expect(getLadder(db, 'commander', 'duel')).toEqual([]);
      expect([db.game('people')!.bots, db.game('mixed')!.bots]).toEqual([0, 2]);
      db.close();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
