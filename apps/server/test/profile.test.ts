// Player pages, ranks and seasons.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seasonEnd } from '@commandery/shared';
import type { ServerHandle } from '../src/server.js';
import { applyRatings, getLadder, seasonsOf, standings } from '../src/ladder.js';
import { Db } from '../src/db.js';
import { TestClient, fixtureDeck, seatTable, startServer } from './helpers.js';

describe('seasons', () => {
  afterEach(() => { vi.useRealTimers(); });
  const at = (ms: number) => vi.useFakeTimers({ now: ms, toFake: ['Date'] });
  const setup = () => {
    const d = new Db(':memory:');
    for (const id of ['a', 'b', 'c']) d.insertUser({ id, name: id, registered: true });
    let n = 0;
    const duel = (win: string, lose: string) => {
      const id = `g${n++}`;
      const result = { winner: win, placements: [[win], [lose]], turns: 9, reason: '' };
      [win, lose].forEach((p, i) => d.insertGamePlayer(id, p, i + 1, 2, [], 'commander', { won: i === 0, bots: 0, private: false }));
      return applyRatings(d, { id, format: 'commander', kind: 'duel', podSize: 2, players: [win, lose], result, lossOnly: false });
    };
    return { d, duel, now: (id: string) => standings(d, id).commander!.duel! };
  };

  it('start with an empty ladder, bring ratings halfway back, and keep the old standings', () => {
    const { d, duel, now } = setup();
    at(seasonEnd(1) - 1000);
    for (let i = 0; i < 3; i++) duel('a', 'b');
    const end = now('a').rating;
    expect(getLadder(d, 'commander', 'duel').map((r) => [r.name, r.games])).toEqual([['a', 3], ['b', 3]]);

    at(seasonEnd(1));
    expect(getLadder(d, 'commander', 'duel')).toEqual([]);
    expect(now('a')).toEqual({ rating: 1000 + (end - 1000) / 2, games: 3, seasonGames: 0 });
    const c = duel('c', 'a');
    expect(c.a).toMatchObject({ before: Math.round(1000 + (end - 1000) / 2), games: 4, seasonGames: 1 });
    expect(getLadder(d, 'commander', 'duel').map((r) => [r.rank, r.name, r.games, r.allGames])).toEqual([[1, 'c', 1, 1], [2, 'a', 1, 4]]);
    expect(getLadder(d, 'commander', 'duel', 1).map((r) => [r.name, r.rating, r.allGames])).toEqual([['a', Math.round(end), 3], ['b', expect.any(Number), 3]]);
    expect(seasonsOf(d, 'a', 'commander').map((s) => [s.season, s.rank, s.games, s.allGames])).toEqual([[2, 2, 1, 4], [1, 1, 3, 3]]);
  });

  it('that a player sits out each count for the reset', () => {
    const { duel, now } = setup();
    at(0);
    duel('a', 'b');
    at(seasonEnd(3));
    expect(now('a').rating).toBeCloseTo(1000 + 16 / 8);
    expect(duel('a', 'b').a!.before).toBe(1002);
    expect(now('a')).toMatchObject({ games: 2, seasonGames: 1 });
  });

  it('give equal ratings the same place on the ladder and on the page', () => {
    const { d, duel } = setup();
    duel('a', 'b');
    d.upsertRating('c', 'commander', 'duel', 1, 1016, 1, 1);
    at(0);
    expect(getLadder(d, 'commander', 'duel', 1).map((r) => r.rank)).toEqual([1, 1, 3]);
    expect(['a', 'b', 'c'].map((id) => seasonsOf(d, id, 'commander')[0]!.rank)).toEqual([1, 3, 1]);
  });
});

describe('player pages', () => {
  let srv: ServerHandle;
  let clients: TestClient[] = [];
  beforeEach(async () => { srv = await startServer(); });
  afterEach(async () => { for (const c of clients) await c.close(); clients = []; await srv.close(); });
  const client = async (name: string, register = true) => { const c = await TestClient.login(srv, name, { register }); clients.push(c); return c; };
  const page = async (c: TestClient, name: string) => (await c.req({ t: 'getUser', name })).user;
  async function concede(c: TestClient, gameId: string) {
    for (let i = 0; i < 200; i++) {
      const v = c.msgs.findLast((m) => m.t === 'gameView' && m.gameId === gameId);
      if (v && (await c.req({ t: 'game', gameId, version: v.view.version, input: { type: 'concede' } })).t === 'ok') return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('could not concede');
  }
  async function start(host: TestClient, tableId: string, losers: TestClient[]) {
    const last = host.msgs.findLast((m) => m.t === 'gameStart')?.gameId;
    expect((await host.req({ t: 'startTable', tableId })).t).toBe('ok');
    const { gameId } = await host.waitFor((m) => m.t === 'gameStart' && m.gameId !== last);
    for (const c of losers) await concede(c, gameId);
    await host.waitFor((m) => m.t === 'gameOver' && m.gameId === gameId);
    for (const c of [host, ...losers]) await c.req({ t: 'leaveTable', tableId });
    return gameId as string;
  }

  it('show ratings, commanders and games, to anyone', async () => {
    const [a, b, g] = [await client('Ann'), await client('Bob Two'), await client('Gus', false)];
    const rated = await start(a, await seatTable(a, [b]), [b]);
    const casual = await start(b, await seatTable(b, [a, g], { rated: false }), [a, g]);
    const p = await page(g, 'ann');
    expect(p).toMatchObject({ name: 'Ann', format: 'commander', bots: { games: 0, wins: 0, commanders: [], recent: [] }, people: { games: 2, wins: 1 } });
    expect(p.seasons).toEqual([{ season: 1, kind: 'duel', rank: 1, rating: 1016, games: 1, wins: 1, allGames: 1 }]);
    expect(p.people.commanders.reduce((n: number, c: any) => n + c.games, 0)).toBe(2);
    expect(p.people.recent.map((r: any) => [r.gameId, r.outcome, r.rating])).toEqual([[casual, 'lost', undefined], [rated, 'won', { before: 1000, after: 1016 }]]);
    expect(p.people.recent[0].others.map((o: any) => [o.name, !!o.account])).toEqual([['Bob Two', true], ['Gus', false]]);
    expect((await page(g, 'Bob Two')).people.recent[1].rating).toEqual({ before: 1000, after: 984 });
    expect(JSON.stringify(p)).not.toMatch(/pass|recovery|"deck/i);
  });

  it('list a game at a table with a password only for its players, but count it', async () => {
    const [a, b, x] = [await client('Ann'), await client('Bob'), await client('Xen')];
    const t = await a.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, password: 'pw', deck: fixtureDeck() });
    await b.req({ t: 'joinTable', tableId: t.table.id, password: 'pw', deck: fixtureDeck() });
    for (const c of [a, b]) await c.req({ t: 'ready', tableId: t.table.id, ready: true });
    const id = await start(a, t.table.id, [b]);
    expect((await page(x, 'Ann')).people).toMatchObject({ games: 1, wins: 1, recent: [] });
    for (const c of [a, b]) expect((await page(c, 'Ann')).people.recent.map((g: any) => g.gameId)).toEqual([id]);
  });

  it('are for accounts only; a guest who registers brings their games along', async () => {
    const [a, g] = [await client('Ann'), await client('Gus', false)];
    await start(a, await seatTable(a, [g], { rated: false }), [g]);
    expect(await a.req({ t: 'getUser', name: 'Gus' })).toMatchObject({ t: 'error', code: 'not_found' });
    expect((await g.req({ t: 'register', name: 'Gustav', password: 'secret-pw' })).t).toBe('welcome');
    expect((await page(a, 'Gustav')).people.games).toBe(1);
    expect((await page(a, 'Ann')).people.recent[0].others).toMatchObject([{ name: 'Gustav', account: true }]);
    expect(await a.req({ t: 'getUser', name: 'Ann', format: 'constructor' } as any)).toMatchObject({ code: 'invalid' });
    expect(await a.req({ t: 'getLadder', format: 'commander', season: 99 } as any)).toMatchObject({ code: 'invalid' });
  });

  it('put a rank beside a seated player, for the size of the table', async () => {
    const [a, b] = [await client('Ann'), await client('Bob')];
    srv.db.upsertRating(a.userId, 'commander', 'duel', 1, 1210, 10, 8);
    const ranks = async (maxPlayers: number) => {
      const t = await a.req({ t: 'createTable', format: 'commander', maxPlayers, bracket: null, rated: false, deck: fixtureDeck() });
      const j = await b.req({ t: 'joinTable', tableId: t.table.id, deck: fixtureDeck() });
      for (const c of [b, a]) await c.req({ t: 'leaveTable', tableId: t.table.id });
      return (j.table ?? b.msgs.findLast((m) => m.t === 'table')!.table).players.map((p: any) => p.rank);
    };
    expect(await ranks(2)).toEqual(['diamond', undefined]);
    expect(await ranks(4)).toEqual([undefined, undefined]);
  });
});
