import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, startServer } from './helpers.js';

// House rule "allow banned cards": private (practice / password / invite-only), unrated tables only.
let srv: ServerHandle;
beforeAll(async () => { srv = await startServer(); });
afterAll(async () => { await srv.close(); });

const bannedDeck = () => ({ ...fixtureDeck(), cards: [{ name: 'Fixture Banned Relic', count: 1 }, { name: 'Wastes', count: 98 }] });
const create = (c: TestClient, extra: Record<string, unknown> = {}) =>
  c.req({ t: 'createTable', format: 'commander', maxPlayers: 4, bracket: null, rated: false, deck: bannedDeck(), ...extra });

describe('allow banned cards house rule', () => {
  it('banned decks are still refused by default', async () => {
    const host = await TestClient.login(srv, 'BanHostA');
    const r = await create(host, { unlisted: true });
    expect(r.t).toBe('error');
    expect(r.message).toMatch(/banned/);
  });

  it('is ignored on public tables and rated tables', async () => {
    const host = await TestClient.login(srv, 'BanHostB');
    expect((await create(host, { allowBanned: true })).t).toBe('error');
    expect((await create(host, { allowBanned: true, unlisted: true, rated: true })).t).toBe('error');
  });

  it('practice tables accept a banned deck', async () => {
    const host = await TestClient.login(srv, 'BanHostC');
    const r = await create(host, { allowBanned: true, practice: true });
    expect(r.t).toBe('table');
    expect(r.table.allowBanned).toBe(true);
    await host.req({ t: 'leaveTable', tableId: r.table.id });
  });

  it('invite-only tables let friends join and swap to banned decks', async () => {
    const host = await TestClient.login(srv, 'BanHostD');
    const r = await create(host, { allowBanned: true, unlisted: true });
    expect(r.t).toBe('table');
    const { id, invite } = r.table;
    const g = await TestClient.login(srv, 'BanGuestD');
    const j = await g.req({ t: 'joinTable', tableId: id, deck: fixtureDeck(), invite });
    expect(j.t).toBe('table');
    expect(j.table.allowBanned).toBe(true);
    const s = await g.req({ t: 'setDeck', tableId: id, deck: bannedDeck() });
    expect(s.t).toBe('table');
    await g.req({ t: 'leaveTable', tableId: id });
    await host.req({ t: 'leaveTable', tableId: id });
  });

  it('other deck rules still apply', async () => {
    const host = await TestClient.login(srv, 'BanHostE');
    const short = { ...bannedDeck(), cards: [{ name: 'Fixture Banned Relic', count: 1 }, { name: 'Wastes', count: 50 }] };
    const r = await create(host, { allowBanned: true, password: 'pw1234', deck: short });
    expect(r.t).toBe('error');
    expect(r.message).toMatch(/exactly 100/);
  });
});
