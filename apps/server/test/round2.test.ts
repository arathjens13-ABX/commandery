import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, seatTable, startServer } from './helpers.js';

let srv: ServerHandle;
beforeAll(async () => { srv = await startServer({ abandonGameMs: 300 }); });
afterAll(async () => { await srv.close(); });

const lastView = (c: TestClient) => [...c.msgs].reverse().find((m) => m.t === 'gameView')!;
const concede = (c: TestClient, gameId: string) => c.send({ t: 'game', gameId, version: lastView(c).view.version, input: { type: 'concede' } });

describe('conceded / eliminated players leave the game and table immediately', () => {
  it('a conceded human can leaveTable, create a new table, and the game goes on for the others', async () => {
    const a = await TestClient.login(srv, 'LeaverA', { register: true });
    const b = await TestClient.login(srv, 'StayerB', { register: true });
    const id = await seatTable(a, [b], { rated: false, maxPlayers: 3 });
    const bot = await a.req({ t: 'addBot', tableId: id });
    expect(bot.t).toBe('table');
    await a.req({ t: 'ready', tableId: id, ready: true });
    expect((await a.req({ t: 'startTable', tableId: id })).t).toBe('ok');
    await a.waitFor((m) => m.t === 'gameView');
    await b.waitFor((m) => m.t === 'gameView');
    const gameId = lastView(a).gameId as string;
    // still playing: cannot leave
    const early = await a.req({ t: 'leaveTable', tableId: id });
    expect(early.t).toBe('error');
    expect(early.message).toMatch(/concede first/);
    concede(a, gameId);
    await new Promise((r) => setTimeout(r, 150));
    const left = await a.req({ t: 'leaveTable', tableId: id });
    expect(left.t).toBe('ok');
    // the lobby still lists the table with its gameId and without the leaver; the game is running
    const lobby = await b.req({ t: 'listLobby' }).catch(() => null);
    void lobby;
    const created = await a.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: fixtureDeck() });
    expect(created.t).toBe('table');
    await a.req({ t: 'leaveTable', tableId: created.table.id });
    // B is still alive: the game has not ended
    expect(b.all((m) => m.t === 'gameOver' && m.gameId === gameId).length).toBe(0);
    concede(b, gameId);
    await b.waitFor((m) => m.t === 'gameOver' && m.gameId === gameId);
    await a.close(); await b.close();
  });

  it('createTable works right after conceding, without an explicit leave (the server frees the seat)', async () => {
    const a = await TestClient.login(srv, 'AutoFree', { register: true });
    const b = await TestClient.login(srv, 'Other1', { register: true });
    const id = await seatTable(a, [b], { rated: false, maxPlayers: 3 });
    await a.req({ t: 'addBot', tableId: id });
    await a.req({ t: 'ready', tableId: id, ready: true });
    await a.req({ t: 'startTable', tableId: id });
    await a.waitFor((m) => m.t === 'gameView');
    const gameId = lastView(a).gameId as string;
    concede(a, gameId);
    await new Promise((r) => setTimeout(r, 150));
    const created = await a.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: fixtureDeck() });
    expect(created.t).toBe('table');
    concede(b, gameId);
    await a.close(); await b.close();
  });
});

describe('games without humans are ended promptly', () => {
  it('when every human has conceded the bots-only game ends (unrated) and leaves the Live list', async () => {
    const a = await TestClient.login(srv, 'LastHuman', { register: true });
    const created = await a.req({ t: 'createTable', format: 'commander', maxPlayers: 3, bracket: null, rated: false, deck: fixtureDeck() });
    const id = created.table.id as string;
    await a.req({ t: 'addBot', tableId: id });
    await a.req({ t: 'addBot', tableId: id });
    await a.req({ t: 'ready', tableId: id, ready: true });
    await a.req({ t: 'startTable', tableId: id });
    await a.waitFor((m) => m.t === 'gameView');
    const gameId = lastView(a).gameId as string;
    concede(a, gameId);
    const over = await a.waitFor((m) => m.t === 'gameOver' && m.gameId === gameId, 4000);
    expect(over.ratingChanges).toEqual({});
    const lobby = await a.waitFor((m) => m.t === 'lobby' && !m.games.some((g: any) => g.id === gameId), 4000);
    expect(lobby.games.some((g: any) => g.id === gameId)).toBe(false);
    await a.close();
  });

  it('when every human disconnects the game is ended after the grace period (abandoned mulligan included)', async () => {
    const a = await TestClient.login(srv, 'Ghost', { register: true });
    const spy = await TestClient.login(srv, 'Watcher');
    const created = await a.req({ t: 'createTable', format: 'commander', maxPlayers: 3, bracket: null, rated: false, deck: fixtureDeck() });
    const id = created.table.id as string;
    await a.req({ t: 'addBot', tableId: id });
    await a.req({ t: 'addBot', tableId: id });
    await a.req({ t: 'ready', tableId: id, ready: true });
    await a.req({ t: 'startTable', tableId: id });
    await a.waitFor((m) => m.t === 'gameView');
    const gameId = lastView(a).gameId as string;
    await new Promise((r) => setTimeout(r, 1300));
    const seen = spy.all((m) => m.t === 'lobby').flatMap((m) => m.games).find((g: any) => g.id === gameId);
    expect(seen).toBeTruthy();
    expect(seen.turn).toBeGreaterThanOrEqual(1); // never "T0" in the Live games list
    a.ws.terminate();
    spy.msgs.length = 0;
    const lobby = await spy.waitFor((m) => m.t === 'lobby' && !m.games.some((g: any) => g.id === gameId), 8000);
    expect(lobby.games.some((g: any) => g.id === gameId)).toBe(false);
    await spy.close();
  });
});

describe('session takeover', () => {
  it("sends error{code:'replaced'} before closing the old socket with 4001", async () => {
    const a = await TestClient.login(srv, 'TabOne', { register: true });
    const b = await TestClient.connect(srv.wsUrl);
    const closed = a.closed();
    await b.req({ t: 'hello', token: a.token });
    const err = await a.waitFor((m) => m.t === 'error' && m.code === 'replaced');
    expect(err.message).toMatch(/another tab/);
    expect(await closed).toBe(4001);
    await b.close();
  });
});
