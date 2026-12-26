// Duel Commander tables: two seats, their own ladder, decks checked against their own banlist, bots with Duel versions of the ready-made decks.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, startServer } from './helpers.js';

let srv: ServerHandle;
beforeAll(async () => { srv = await startServer(); });
afterAll(async () => { await srv.close(); });

const F = 'duel-commander';
const duelDeck = () => ({ name: 'Duel', format: F, commanders: ['Fixture Commander'], cards: [{ name: 'Wastes', count: 99 }] });
const create = (c: TestClient, extra: Record<string, unknown> = {}) => c.req({ t: 'createTable', format: F, maxPlayers: 2, bracket: null, rated: false, deck: duelDeck(), ...extra });
const room = (id: string) => (srv as any).hub.roomById(id);
const concede = async (c: TestClient, gameId: string) => {
  const v = await c.waitFor((m) => m.t === 'gameView' && m.gameId === gameId);
  return c.req({ t: 'game', gameId, version: v.view.version, input: { type: 'concede' } });
};

describe('duel commander', () => {
  it('refuses decks, seats and variants that do not belong there', async () => {
    const a = await TestClient.login(srv, 'DuelRules');
    expect(await create(a, { deck: { ...fixtureDeck(), format: F } })).toMatchObject({ t: 'error', message: expect.stringContaining('Sol Ring') });
    expect(await create(a, { deck: fixtureDeck() })).toMatchObject({ t: 'error', message: expect.stringContaining('Duel Commander deck') });
    expect((await create(a, { maxPlayers: 4 })).t).toBe('error');
    expect(await create(a, { variant: 'planechase' })).toMatchObject({ t: 'error', message: expect.stringContaining('Planechase') });
    const { table } = await create(a, { bracket: 4 });
    expect(table).toMatchObject({ format: F, maxPlayers: 2, bracket: null });
    const b = await TestClient.login(srv, 'DuelRulesB');
    expect((await b.req({ t: 'joinTable', tableId: table.id, deck: fixtureDeck() })).t).toBe('error');
    expect((await b.req({ t: 'joinTable', tableId: table.id, deck: duelDeck() })).t).toBe('table');
    await a.close(); await b.close();
  });

  it('against a bot: it gets a legal deck, and a ready-made deck whose commander is banned is refused', async () => {
    const a = await TestClient.login(srv, 'DuelBot');
    const store = (srv as any).hub.store, pool = store.botPrecons.bind(store);
    const { table } = await create(a, { practice: true });
    const banned = { id: 'no-duel', name: 'No Duel', set: 'TST', commanders: ['Fixture Commander'], cards: [{ name: 'Wastes', count: 99 }] };
    store.precons.push(banned);
    try {
      expect(pool(F).map((p: any) => p.id)).not.toContain('no-duel');
      expect(await a.req({ t: 'addBot', tableId: table.id, preconId: 'no-duel' })).toMatchObject({ t: 'error', message: expect.stringContaining('banned') });
    } finally { store.precons.pop(); }
    expect((await a.req({ t: 'addBot', tableId: table.id, preconId: 'fixture-a' })).t).toBe('table');
    await a.req({ t: 'ready', tableId: table.id, ready: true });
    expect((await a.req({ t: 'startTable', tableId: table.id })).t).toBe('ok');
    const { gameId } = await a.waitFor((m) => m.t === 'gameStart');
    expect(room(gameId).config.format).toBe(F);
    expect(room(gameId).seats.find((s: any) => s.bot).deck).toMatchObject({ format: F, cards: [{ name: 'Wastes', count: 99 }] });
    await concede(a, gameId);
    expect((await a.req({ t: 'rematch', gameId })).table).toMatchObject({ format: F, maxPlayers: 2 });
    await a.close();
  });

  it('the queue makes a rated duel on its own ladder, apart from people waiting for Commander', async () => {
    const [a, b, other] = await Promise.all(['DuelQA', 'DuelQB', 'DuelQC'].map((n) => TestClient.login(srv, n, { register: true })));
    await other!.req({ t: 'queue', format: 'commander', podSize: 2, bracket: null, deck: fixtureDeck() });
    expect(await a!.req({ t: 'queue', format: F, podSize: 2, bracket: 3, deck: duelDeck() })).toMatchObject({ t: 'queueStatus', queued: true });
    await b!.req({ t: 'queue', format: F, podSize: 2, bracket: 1, deck: duelDeck() });
    const { gameId } = await a!.waitFor((m) => m.t === 'gameStart');
    expect(other!.find((m) => m.t === 'gameStart')).toBeUndefined();
    await concede(b!, gameId);
    expect((await a!.waitFor((m) => m.t === 'gameOver')).ratingChanges[a!.userId]).toMatchObject({ before: 1000, after: 1016 });
    const rows = async (format: string) => (await a!.req({ t: 'getLadder', format, kind: 'duel' })).rows.map((r: any) => r.name);
    expect(await rows(F)).toEqual(['DuelQA', 'DuelQB']);
    expect(await rows('commander')).toEqual([]);
    await Promise.all([a, b, other].map((c) => c!.close()));
  });

  it('random decks: both players are dealt the Duel version of a ready-made deck', async () => {
    const a = await TestClient.login(srv, 'DuelRandA'), b = await TestClient.login(srv, 'DuelRandB');
    const { table } = await create(a, { deck: undefined, randomDecks: true });
    await b.req({ t: 'joinTable', tableId: table.id });
    for (const c of [a, b]) await c.req({ t: 'ready', tableId: table.id, ready: true });
    expect((await a.req({ t: 'startTable', tableId: table.id })).t).toBe('ok');
    const { gameId } = await a.waitFor((m) => m.t === 'gameStart');
    for (const s of room(gameId).seats) expect(s.deck).toMatchObject({ format: F, cards: [{ name: 'Wastes', count: 99 }] });
    room(gameId).abort('test over');
    for (const c of [a, b]) await c.req({ t: 'leaveTable', tableId: table.id });
    await Promise.all([a, b].map((c) => c.req({ t: 'queue', format: F, podSize: 2, bracket: null, randomDecks: true })));
    const next = await b.waitFor((m) => m.t === 'gameStart' && m.gameId !== gameId);
    expect(room(next.gameId).config.format).toBe(F);
    await a.close(); await b.close();
  });
});
