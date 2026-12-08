// Undo requests: unrated only, the other humans must allow it, and the game rewinds to before the requester's last action.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, seatTable, startServer } from './helpers.js';

let srv: ServerHandle;
beforeAll(async () => { srv = await startServer({ undoTimeoutMs: 2000 }); });
afterAll(async () => { await srv.close(); });

const lastView = (c: TestClient, gameId: string) => [...c.msgs].reverse().find((m) => m.t === 'gameView' && m.gameId === gameId)!;

describe('undo requests', () => {
  it('rewinds after the other player allows it', async () => {
    const [a, b] = await Promise.all(['UndoA', 'UndoB'].map((n) => TestClient.login(srv, n)));
    const tableId = await seatTable(a!, [b!], { rated: false });
    await a!.req({ t: 'startTable', tableId });
    const gs = await a!.waitFor((m) => m.t === 'gameStart');
    const gameId = gs.gameId as string;
    // A keeps their hand (their first real action)
    const gv = await a!.waitFor((m) => m.t === 'gameView' && m.view.pending?.mine);
    expect((await a!.req({ t: 'game', gameId, version: gv.view.version, input: { type: 'respond', decisionId: gv.view.pending.decision.id, response: { kind: 'mulligan', keep: true } } })).t).toBe('ok');
    await new Promise((r) => setTimeout(r, 100));
    const before = lastView(a!, gameId).view;
    const room = (srv as any).hub.rooms.get(gameId);
    const nInputs = room.engineGame.inputLog().length;
    expect((await a!.req({ t: 'undo', gameId, action: 'request' })).t).toBe('ok');
    const ask = await b!.waitFor((m) => m.t === 'undo' && m.state?.byName === 'UndoA');
    expect(ask.state.waitingNames).toEqual(['UndoB']);
    // a second request while one is waiting is refused
    expect((await a!.req({ t: 'undo', gameId, action: 'request' })).t).toBe('error');
    expect((await b!.req({ t: 'undo', gameId, action: 'allow' })).t).toBe('ok');
    const done = await a!.waitFor((m) => m.t === 'undo' && m.outcome === 'done');
    expect(done.who).toBe('UndoA');
    await new Promise((r) => setTimeout(r, 100));
    const after = lastView(a!, gameId).view;
    expect(after.version).toBeGreaterThan(before.version);
    expect(room.engineGame.inputLog().length).toBe(nInputs - 1);
    // A is back at their mulligan decision
    expect(after.pending?.mine && after.pending.decision.kind).toBe('mulligan');
    await a!.close(); await b!.close();
  });

  it('is refused in rated games and can be denied', async () => {
    const [a, b] = await Promise.all(['RatedA', 'RatedB'].map((n) => TestClient.login(srv, n, { register: true })));
    const tableId = await seatTable(a!, [b!], { rated: true });
    await a!.req({ t: 'startTable', tableId });
    const gs = await a!.waitFor((m) => m.t === 'gameStart');
    const r = await a!.req({ t: 'undo', gameId: gs.gameId, action: 'request' });
    expect(r).toMatchObject({ t: 'error' });
    expect(r.message).toMatch(/rated/);
    await a!.close(); await b!.close();

    const [c, d] = await Promise.all(['DenyC', 'DenyD'].map((n) => TestClient.login(srv, n)));
    const t2 = await seatTable(c!, [d!], { rated: false });
    await c!.req({ t: 'startTable', tableId: t2 });
    const g2 = (await c!.waitFor((m) => m.t === 'gameStart')).gameId as string;
    const gv = await c!.waitFor((m) => m.t === 'gameView' && m.view.pending?.mine);
    await c!.req({ t: 'game', gameId: g2, version: gv.view.version, input: { type: 'respond', decisionId: gv.view.pending.decision.id, response: { kind: 'mulligan', keep: true } } });
    expect((await c!.req({ t: 'undo', gameId: g2, action: 'request' })).t).toBe('ok');
    await d!.waitFor((m) => m.t === 'undo' && !!m.state);
    expect((await d!.req({ t: 'undo', gameId: g2, action: 'deny' })).t).toBe('ok');
    const no = await c!.waitFor((m) => m.t === 'undo' && m.outcome === 'denied');
    expect(no.who).toBe('DenyD');
    expect(no.state).toBeNull();
    await c!.close(); await d!.close();
  });
});
