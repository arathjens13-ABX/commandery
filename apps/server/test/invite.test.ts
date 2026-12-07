import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, startServer } from './helpers.js';

let srv: ServerHandle;
beforeAll(async () => { srv = await startServer(); });
afterAll(async () => { await srv.close(); });

const create = (c: TestClient, extra: Record<string, unknown> = {}) =>
  c.req({ t: 'createTable', format: 'commander', maxPlayers: 4, bracket: null, rated: false, deck: fixtureDeck(), ...extra });

describe('table invite links', () => {
  it('members get the invite code; the lobby list never carries it', async () => {
    const host = await TestClient.login(srv, 'InvHostA');
    const r = await create(host);
    expect(r.t).toBe('table');
    expect(r.table.invite).toMatch(/^[0-9a-f]{10}$/);
    const other = await TestClient.login(srv, 'InvOtherA');
    const lobby = await other.waitFor((m) => m.t === 'lobby' && m.tables.some((t: any) => t.id === r.table.id));
    expect(lobby.tables.find((t: any) => t.id === r.table.id).invite).toBeUndefined();
    await host.req({ t: 'leaveTable', tableId: r.table.id });
  });

  it('an invite skips the password; a wrong code does not', async () => {
    const host = await TestClient.login(srv, 'InvHostB');
    const r = await create(host, { password: 'hunter22' });
    const { id, invite } = r.table;
    const g1 = await TestClient.login(srv, 'InvGuestB1');
    const bad = await g1.req({ t: 'joinTable', tableId: id, deck: fixtureDeck(), invite: 'nope' });
    expect(bad.t).toBe('error');
    expect(bad.code).toBe('auth');
    const ok = await g1.req({ t: 'joinTable', tableId: id, deck: fixtureDeck(), invite });
    expect(ok.t).toBe('table');
    expect(ok.table.players.length).toBe(2);
    expect(ok.table.invite).toBe(invite);
    await g1.req({ t: 'leaveTable', tableId: id });
    await host.req({ t: 'leaveTable', tableId: id });
  });

  it('invite-only tables stay out of the list and can only be peeked with the code', async () => {
    const host = await TestClient.login(srv, 'InvHostC');
    const r = await create(host, { unlisted: true, title: 'Friends only' });
    const { id, invite } = r.table;
    expect(r.table.unlisted).toBe(true);
    const g = await TestClient.login(srv, 'InvGuestC');
    const lobby = await g.req({ t: 'peekTable', tableId: id });
    expect(lobby.t).toBe('error');
    expect(lobby.code).toBe('not_found');
    const peek = await g.req({ t: 'peekTable', tableId: id, invite });
    expect(peek.t).toBe('tablePeek');
    expect(peek.inviteOk).toBe(true);
    expect(peek.table.title).toBe('Friends only');
    expect(peek.table.invite).toBeUndefined();
    const all = g.all((m) => m.t === 'lobby');
    expect(all.every((m) => !m.tables.some((t: any) => t.id === id))).toBe(true);
    await host.req({ t: 'leaveTable', tableId: id });
  });

  it('the host can replace the code, which retires the old link', async () => {
    const host = await TestClient.login(srv, 'InvHostD');
    const r = await create(host, { unlisted: true });
    const { id, invite } = r.table;
    const g = await TestClient.login(srv, 'InvGuestD');
    const joined = await g.req({ t: 'joinTable', tableId: id, deck: fixtureDeck(), invite });
    expect(joined.t).toBe('table');
    const notHost = await g.req({ t: 'newInvite', tableId: id });
    expect(notHost.t).toBe('error');
    const fresh = await host.req({ t: 'newInvite', tableId: id });
    expect(fresh.t).toBe('table');
    expect(fresh.table.invite).not.toBe(invite);
    const late = await TestClient.login(srv, 'InvLateD');
    expect((await late.req({ t: 'peekTable', tableId: id, invite })).t).toBe('error');
    expect((await late.req({ t: 'peekTable', tableId: id, invite: fresh.table.invite })).t).toBe('tablePeek');
    await g.req({ t: 'leaveTable', tableId: id });
    await host.req({ t: 'leaveTable', tableId: id });
  });
});
