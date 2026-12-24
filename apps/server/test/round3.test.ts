// Round 3: concede / game-over delivery, practice-table lifecycle, ghost tables, "game ended" lookup, rating policy.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, seatTable, startServer } from './helpers.js';

let srv: ServerHandle;
beforeAll(async () => { srv = await startServer({ abandonGameMs: 400 }); });
afterAll(async () => { await srv.close(); });

const lastView = (c: TestClient) => [...c.msgs].reverse().find((m) => m.t === 'gameView')!;
const concede = (c: TestClient, gameId: string) => c.send({ t: 'game', gameId, version: lastView(c).view.version, input: { type: 'concede' } });

async function practice(c: TestClient, bots = 2): Promise<{ id: string; gameId: string }> {
  const created = await c.req({ t: 'createTable', format: 'commander', title: 'Practice game', maxPlayers: bots + 1, bracket: null, rated: false, deck: fixtureDeck(), practice: true });
  expect(created.table.practice).toBe(true);
  const id = created.table.id as string;
  for (let i = 0; i < bots; i++) await c.req({ t: 'addBot', tableId: id });
  await c.req({ t: 'ready', tableId: id, ready: true });
  expect((await c.req({ t: 'startTable', tableId: id })).t).toBe('ok');
  await c.waitFor((m) => m.t === 'gameView');
  return { id, gameId: lastView(c).gameId as string };
}

describe('conceding a bot game', () => {
  it('sends the conceded player a view where they are out, lets them watch, then a final view + gameOver; the practice table is dissolved', async () => {
    const a = await TestClient.login(srv, 'Conceder', { register: true });
    const { id, gameId } = await practice(a);
    concede(a, gameId);
    // the "You're out" state arrives first, while the bots still play
    const outView = await a.waitFor((m) => m.t === 'gameView' && m.gameId === gameId && m.view.players.some((p: any) => p.id === a.userId && p.status === 'conceded'), 3000);
    expect(outView.view.you).toBe(a.userId);
    expect(a.all((m) => m.t === 'gameOver' && m.gameId === gameId).length).toBe(0);
    // ... and when the game ends (grace period) there is a gameOver flagged as abandoned
    const over = await a.waitFor((m) => m.t === 'gameOver' && m.gameId === gameId, 4000);
    expect(over.result.abandoned).toBe(true);
    expect(over.ratingChanges).toEqual({});
    const closed = await a.waitFor((m) => m.t === 'tableClosed' && m.tableId === id, 2000);
    expect(closed.silent).toBe(true);
    // a clean slate: can create a table at once, and no table is seated
    const t = await a.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: fixtureDeck() });
    expect(t.t).toBe('table');
    await a.close();
  });

  it('Leave table right after conceding ends the game at once and delivers the final state', async () => {
    const a = await TestClient.login(srv, 'Leaver3', { register: true });
    const { gameId } = await practice(a);
    concede(a, gameId);
    await a.waitFor((m) => m.t === 'gameView' && m.view.players.some((p: any) => p.status === 'conceded'), 3000);
    const r = await a.req({ t: 'leaveTable', tableId: '', gameId });
    expect(r.t).toBe('ok');
    await a.waitFor((m) => m.t === 'gameOver' && m.gameId === gameId, 2000);
    // a second leave (nothing to leave) is not an error
    expect((await a.req({ t: 'leaveTable', tableId: '', gameId })).t).toBe('ok');
    await a.close();
  });

  it('spectate on a finished game answers gameEnded with the result (reload after the end)', async () => {
    const a = await TestClient.login(srv, 'Reloader', { register: true });
    const { gameId } = await practice(a);
    concede(a, gameId);
    await a.waitFor((m) => m.t === 'gameView' && m.view.players.some((p: any) => p.status === 'conceded'), 3000);
    await a.req({ t: 'leaveTable', tableId: '', gameId });
    await a.waitFor((m) => m.t === 'gameOver' && m.gameId === gameId);
    const ended = await a.req({ t: 'spectate', gameId });
    expect(ended).toMatchObject({ t: 'gameEnded', gameId, aborted: true, replay: true });
    expect(ended.players.length).toBe(3);
    expect(ended.result.abandoned).toBe(true);
    const unknown = await a.req({ t: 'spectate', gameId: 'gnope' });
    expect(unknown.code).toBe('not_found');
    await a.close();
  });

  it('Rematch of a practice game deals a new game straight away', async () => {
    const a = await TestClient.login(srv, 'Again', { register: true });
    const { gameId } = await practice(a);
    concede(a, gameId);
    await a.waitFor((m) => m.t === 'gameView' && m.view.players.some((p: any) => p.status === 'conceded'), 3000);
    await a.req({ t: 'leaveTable', tableId: '', gameId });
    await a.waitFor((m) => m.t === 'gameOver' && m.gameId === gameId);
    const rm = await a.req({ t: 'rematch', gameId });
    expect(rm.t).toBe('table');
    const gs = await a.waitFor((m) => m.t === 'gameStart' && m.gameId !== gameId, 3000);
    expect(gs.gameId).not.toBe(gameId);
    await a.close();
  });
});

describe('ghost tables', () => {
  it('practice tables are never listed or joinable; abandoned human tables disappear', async () => {
    const a = await TestClient.login(srv, 'Host3', { register: true });
    const spy = await TestClient.login(srv, 'Spy3');
    const created = await a.req({ t: 'createTable', format: 'commander', maxPlayers: 4, bracket: null, rated: false, deck: fixtureDeck(), practice: true });
    const pid = created.table.id as string;
    const open = await a.req({ t: 'createTable', format: 'commander', maxPlayers: 4, bracket: null, rated: false, deck: fixtureDeck() }).catch((e) => e);
    void open; // busy: one table at a time
    const b = await TestClient.login(srv, 'Host3b', { register: true });
    const normal = await b.req({ t: 'createTable', format: 'commander', maxPlayers: 4, bracket: null, rated: false, deck: fixtureDeck() });
    const nid = normal.table.id as string;
    const lobby = await spy.waitFor((m) => m.t === 'lobby' && m.tables.some((t: any) => t.id === nid), 3000);
    expect(lobby.tables.some((t: any) => t.id === pid)).toBe(false);
    expect((await spy.req({ t: 'joinTable', tableId: pid, deck: fixtureDeck() })).code).toBe('illegal');
    // the host of the normal table closes the tab: after the table grace period it is gone
    srv.hub.cfg.tableDisconnectMs = 200;
    b.ws.terminate();
    const gone = await spy.waitFor((m) => m.t === 'lobby' && !m.tables.some((t: any) => t.id === nid), 4000);
    expect(gone.tables.some((t: any) => t.id === nid)).toBe(false);
    await a.close(); await spy.close();
  });
});

describe('rated games that end very early', () => {
  async function ratedConcede(cfg: { ratedMinTurnsEach: number }, names: [string, string]) {
    const s = await startServer(cfg);
    try {
      const a = await TestClient.login(s, names[0], { register: true });
      const b = await TestClient.login(s, names[1], { register: true });
      const id = await seatTable(a, [b], { rated: true, maxPlayers: 2 });
      expect((await a.req({ t: 'startTable', tableId: id })).t).toBe('ok');
      await a.waitFor((m) => m.t === 'gameView'); await b.waitFor((m) => m.t === 'gameView');
      const gameId = lastView(a).gameId as string;
      concede(b, gameId);
      const over = await a.waitFor((m) => m.t === 'gameOver' && m.gameId === gameId, 4000);
      await a.close(); await b.close();
      return over;
    } finally { await s.close(); }
  }
  it('is recorded unrated when it ends before every player has had the minimum number of turns', async () => {
    const over = await ratedConcede({ ratedMinTurnsEach: 50 }, ['FarmA', 'FarmB']);
    expect(over.ratingChanges).toEqual({});
  });
  it('with the minimum at 0 the same game is rated (control)', async () => {
    const over = await ratedConcede({ ratedMinTurnsEach: 0 }, ['CtlA', 'CtlB']);
    expect(Object.keys(over.ratingChanges).length).toBe(2);
  });
});

describe('loss-only rating (early end after one full round)', () => {
  it('losers lose, the winner gains nothing', async () => {
    const { applyRatings } = await import('../src/ladder.js');
    const rows = new Map<string, number>();
    const db: any = { rating: (id: string) => (rows.has(id) ? { rating: rows.get(id)! } : undefined), upsertRating: (id: string, _f: string, r: number) => rows.set(id, r) };
    const res: any = { winner: 'a', placements: [['a'], ['b']], turns: 3, reason: 'x' };
    const out = applyRatings(db, 'commander', ['a', 'b'], res, true);
    expect(out.a).toEqual({ before: 1000, after: 1000 });
    expect(out.b!.after).toBeLessThan(1000);
    const full = applyRatings({ ...db, rating: () => undefined }, 'commander', ['a', 'b'], res, false);
    expect(full.a!.after).toBeGreaterThan(1000);
  });
});

describe('guest names', () => {
  it('a returning guest without a valid session gets their old name back once the old guest is idle and offline', async () => {
    const a = await TestClient.login(srv, 'Wanderer');
    expect(a.name).toBe('Wanderer');
    await a.close();
    await new Promise((r) => setTimeout(r, 100));
    const b = await TestClient.login(srv, 'Wanderer'); // no token: a fresh guest asking for the stored name
    expect(b.name).toBe('Wanderer');
    // ...but not while the first one is online
    const c = await TestClient.login(srv, 'Wanderer');
    expect(c.name).not.toBe('Wanderer');
    await b.close(); await c.close();
  });
});
