// Invite links: the code goes only to seated players and lets someone join a password table without the password.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, startServer } from './helpers.js';

let srv: ServerHandle;
beforeAll(async () => { srv = await startServer(); });
afterAll(async () => { await srv.close(); });

describe('invite links', () => {
  it('shares the code with members only and skips the password', async () => {
    const [host, friend, stranger] = await Promise.all(['InvHost', 'InvFriend', 'InvStranger'].map((n) => TestClient.login(srv, n)));
    const created = await host!.req({ t: 'createTable', format: 'commander', maxPlayers: 3, bracket: null, rated: false, password: 'sesame', deck: fixtureDeck() });
    const code = created.table.invite as string;
    expect(code).toMatch(/^[0-9a-f]{8,}$/);
    // the lobby listing and table info for outsiders never carry the code
    const lobby = await stranger!.waitFor((m) => m.t === 'lobby' && m.tables.some((t: any) => t.id === created.table.id));
    expect(JSON.stringify(lobby)).not.toContain(code);
    const info = await stranger!.req({ t: 'getTable', tableId: created.table.id });
    expect(info.t).toBe('tableInfo');
    expect(info.table.invite).toBeUndefined();
    expect(info.table.hasPassword).toBe(true);
    // a wrong code still needs the password
    expect((await stranger!.req({ t: 'joinTable', tableId: created.table.id, deck: fixtureDeck('Fixture Commander Two'), invite: 'deadbeef00' })).code).toBe('auth');
    // the right code joins
    const j = await friend!.req({ t: 'joinTable', tableId: created.table.id, deck: fixtureDeck('Fixture Commander Two'), invite: code });
    expect(j.t).toBe('table');
    expect(j.table.invite).toBe(code);
    expect(j.table.players.map((p: any) => p.name)).toEqual(['InvHost', 'InvFriend']);
    expect((await stranger!.req({ t: 'getTable', tableId: 'tzzzz' })).t).toBe('error');
    await host!.close(); await friend!.close(); await stranger!.close();
  });
});
