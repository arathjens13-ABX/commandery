import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, seatTable, startServer } from './helpers.js';

let srv: ServerHandle;
beforeAll(async () => { srv = await startServer(); });
afterAll(async () => { await srv.close(); });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('chat', () => {
  it('lobby chat, /me, length cap, rate limit, PMs', async () => {
    const a = await TestClient.login(srv, 'ChatA');
    const b = await TestClient.login(srv, 'ChatB');
    await a.req({ t: 'chat', room: 'lobby', text: 'hello everyone' });
    expect((await b.waitFor((m) => m.t === 'chat' && m.text === 'hello everyone')).from).toBe('ChatA');
    await a.req({ t: 'chat', room: 'lobby', text: '/me waves' });
    expect((await b.waitFor((m) => m.t === 'chat' && m.text === '/me waves')).from).toBe('ChatA');
    expect((await a.req({ t: 'chat', room: 'lobby', text: '/ban b' })).code).toBe('invalid');
    await a.req({ t: 'chat', room: 'lobby', text: 'x'.repeat(500) });
    expect((await b.waitFor((m) => m.t === 'chat' && m.text.startsWith('xxx'))).text.length).toBe(300);
    // 5 per 5s: 3 used so far (hello, /me, long) -> 2 more allowed, then limited
    await a.req({ t: 'chat', room: 'lobby', text: 'four' });
    await a.req({ t: 'chat', room: 'lobby', text: 'five' });
    expect((await a.req({ t: 'chat', room: 'lobby', text: 'six' })).code).toBe('rate_limited');
    await b.req({ t: 'pm', to: 'ChatA', text: 'psst' });
    expect((await a.waitFor((m) => m.t === 'pm')).text).toBe('psst');
    expect((await b.req({ t: 'pm', to: 'Nobody', text: 'x' })).code).toBe('not_found');
    expect((await b.req({ t: 'chat', room: 'table:nope', text: 'x' })).code).toBe('illegal');
    await a.close(); await b.close();
  });

  it('isolates game / spectate / table rooms', async () => {
    const [p1, p2, spec, other] = await Promise.all(['Pone', 'Ptwo', 'Spec', 'Other'].map((n) => TestClient.login(srv, n)));
    const tableId = await seatTable(p1!, [p2!], { rated: false });
    await p1!.req({ t: 'chat', room: `table:${tableId}`, text: 'table talk' });
    await p2!.waitFor((m) => m.t === 'chat' && m.text === 'table talk');
    expect((await other!.req({ t: 'chat', room: `table:${tableId}`, text: 'sneaky' })).code).toBe('illegal');
    await p1!.req({ t: 'startTable', tableId });
    const gs = await p1!.waitFor((m) => m.t === 'gameStart');
    const gameId = gs.gameId as string;
    await p2!.waitFor((m) => m.t === 'gameStart');
    const lobby = await spec!.waitFor((m) => m.t === 'lobby' && m.games.some((g: any) => g.id === gameId), 5000);
    expect(lobby.games[0].players.length).toBe(2);
    expect((await spec!.req({ t: 'spectate', gameId })).t).toBe('ok');
    const sv = await spec!.waitFor((m) => m.t === 'gameView' && m.gameId === gameId);
    expect(sv.view.you).toBeNull();
    for (const z of Object.values<any>(sv.view.zones)) expect(z.hand).toEqual([]);
    // spectators can't send game input
    expect((await spec!.req({ t: 'game', gameId, version: 0, input: { type: 'concede' } })).code).toBe('illegal');
    // players cannot be spectators of their own game
    expect((await p1!.req({ t: 'spectate', gameId })).code).toBe('illegal');

    await spec!.req({ t: 'chat', room: `spectate:${gameId}`, text: 'spectator secret' });
    expect((await spec!.req({ t: 'chat', room: `game:${gameId}`, text: 'let me in' })).code).toBe('illegal');
    await p1!.req({ t: 'chat', room: `game:${gameId}`, text: 'players only' });
    expect((await p1!.req({ t: 'chat', room: `spectate:${gameId}`, text: 'no' })).code).toBe('illegal');
    await p2!.waitFor((m) => m.t === 'chat' && m.text === 'players only');
    await sleep(150);
    for (const p of [p1!, p2!]) expect(p.find((m) => m.t === 'chat' && m.text === 'spectator secret')).toBeUndefined();
    expect(spec!.find((m) => m.t === 'chat' && m.text === 'players only')).toBeUndefined();
    expect(other!.find((m) => m.t === 'chat' && (m.text === 'players only' || m.text === 'spectator secret'))).toBeUndefined();

    // after the game, players join the spectator room
    p1!.send({ t: 'game', gameId, version: 0, input: { type: 'concede' } });
    await spec!.waitFor((m) => m.t === 'gameOver');
    await p2!.waitFor((m) => m.t === 'gameOver');
    await p2!.req({ t: 'chat', room: `spectate:${gameId}`, text: 'gg' });
    await spec!.waitFor((m) => m.t === 'chat' && m.text === 'gg');
    for (const c of [p1!, p2!, spec!, other!]) await c.close();
  });

  it('table lifecycle: password, kick, host migration', async () => {
    const [h, j, k] = await Promise.all(['HostH', 'JoinJ', 'KickK'].map((n) => TestClient.login(srv, n)));
    const t = await h!.req({ t: 'createTable', format: 'commander', maxPlayers: 3, bracket: 3, rated: false, password: 'pw123', deck: fixtureDeck() });
    expect(t.table.hasPassword).toBe(true);
    const id = t.table.id;
    expect((await j!.req({ t: 'joinTable', tableId: id, deck: fixtureDeck() })).code).toBe('auth');
    expect((await j!.req({ t: 'joinTable', tableId: id, deck: fixtureDeck(), password: 'wrong' })).code).toBe('auth');
    expect((await j!.req({ t: 'joinTable', tableId: id, deck: fixtureDeck(), password: 'pw123' })).t).toBe('table');
    await k!.req({ t: 'joinTable', tableId: id, deck: fixtureDeck(), password: 'pw123' });
    expect((await j!.req({ t: 'kick', tableId: id, userId: k!.userId })).code).toBe('illegal'); // not host
    expect((await h!.req({ t: 'kick', tableId: id, userId: k!.userId })).t).toBe('ok');
    expect((await k!.waitFor((m) => m.t === 'tableClosed')).reason).toMatch(/Kicked/);
    expect((await h!.req({ t: 'startTable', tableId: id })).code).toBe('illegal'); // not everyone ready
    expect((await h!.req({ t: 'leaveTable', tableId: id })).t).toBe('ok');
    const upd = await j!.waitFor((m) => m.t === 'table' && m.table.host === 'JoinJ');
    expect(upd.table.players.length).toBe(1);
    await j!.req({ t: 'leaveTable', tableId: id });
    const l = await h!.waitFor((m) => m.t === 'lobby' && !m.tables.some((x: any) => x.id === id), 3000);
    expect(l.tables.some((x: any) => x.id === id)).toBe(false);
    for (const c of [h!, j!, k!]) await c.close();
  });
});
