// Planechase / Archenemy tables: casual only, shown on the table, passed to the engine (the host is the archenemy).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, startServer } from './helpers.js';

let srv: ServerHandle;
beforeAll(async () => { srv = await startServer(); });
afterAll(async () => { await srv.close(); });

const create = (c: TestClient, extra: Record<string, unknown> = {}) =>
  c.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: fixtureDeck(), ...extra });

describe('variant tables', () => {
  it('refuses rated variant tables and unknown variants', async () => {
    const host = await TestClient.login(srv, 'VarHostA');
    const rated = await create(host, { variant: 'planechase', rated: true });
    expect(rated.t).toBe('error');
    const bad = await create(host, { variant: 'conspiracy' });
    expect(bad.t).toBe('error');
    await host.close();
  });

  it('an archenemy table starts a game with the host as the archenemy', async () => {
    const host = await TestClient.login(srv, 'VarHostB');
    const r = await create(host, { variant: 'archenemy' });
    expect(r.t).toBe('table');
    expect(r.table.variant).toBe('archenemy');
    const id = r.table.id as string;
    expect((await host.req({ t: 'addBot', tableId: id })).t).toBe('table');
    await host.req({ t: 'ready', tableId: id, ready: true });
    expect((await host.req({ t: 'startTable', tableId: id })).t).toBe('ok');
    const gs = await host.waitFor((m) => m.t === 'gameStart');
    // the test server runs the scripted mock engine, so check the config the room hands to the engine
    const room = (srv as any).hub.rooms.get(gs.gameId);
    expect(room.variantKind).toBe('archenemy');
    expect(room.config.variant.archenemy).toBe(room.seats.find((s: any) => !s.bot).id);
    const row = (srv as any).hub.db.getGame?.(gs.gameId);
    if (row) expect(JSON.parse(row.config).variant.kind).toBe('archenemy');
    await host.close();
  });
});
