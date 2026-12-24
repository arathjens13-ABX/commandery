// Random battle: the server deals every seat a different ready-made deck when the game starts, and new ones for a rematch.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PreconDeck } from '@commandery/shared';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, startServer, type Msg } from './helpers.js';

let srv: ServerHandle;
const [A, B] = ['Fixture Commander', 'Fixture Commander Two'];
// the fixture has two commanders, so pairs make up the rest; the last deck has the pair of the third, so only one of them may be dealt in a game
const decks: PreconDeck[] = [[A], [B], [A, B], [A, A], [B, B], [B, A]].map((commanders, i) => ({
  id: `p${i}`, name: `Deck ${i}`, set: 'TST', commanders, cards: [{ name: 'Wastes', count: 99 }],
}));
beforeAll(async () => {
  srv = await startServer();
  (srv as any).hub.store.botPrecons = () => decks;
});
afterAll(async () => { await srv.close(); });

const create = (c: TestClient, extra: Record<string, unknown> = {}) =>
  c.req({ t: 'createTable', format: 'commander', maxPlayers: 4, bracket: null, rated: false, randomDecks: true, ...extra });
const room = (id: string) => (srv as any).hub.roomById(id);
const names = (id: string): string[] => room(id).seats.map((s: any) => s.deck.name);
const leaders = (id: string): string[] => room(id).seats.map((s: any) => [...s.deck.commanders].sort().join());

describe('random battle', () => {
  it('against bots: no deck needed, everyone is dealt a different one, and a rematch deals again', async () => {
    const a = await TestClient.login(srv, 'RandSolo');
    const { table } = await create(a, { practice: true });
    expect(table.randomDecks).toBe(true);
    for (let i = 0; i < 3; i++) await a.req({ t: 'addBot', tableId: table.id, level: 'hard' });
    const last = await a.req({ t: 'ready', tableId: table.id, ready: true });
    expect(last.table.players.map((p: any) => p.commanders)).toEqual([[], [], [], []]);
    expect((await a.req({ t: 'startTable', tableId: table.id })).t).toBe('ok');
    let { gameId } = await a.waitFor((m) => m.t === 'gameStart');
    const seen = new Set<string>();
    for (let game = 0; game < 6; game++) {
      expect(new Set(leaders(gameId)).size).toBe(4);
      seen.add(names(gameId).join());
      const v = await a.waitFor((m) => m.t === 'gameView' && m.gameId === gameId);
      expect(Object.values(v.view.dealt)).toEqual(names(gameId));
      await a.req({ t: 'game', gameId, version: v.view.version, input: { type: 'concede' } });
      if (room(gameId).state === 'running') room(gameId).abort('test over');
      const old = gameId;
      expect((await a.req({ t: 'rematch', gameId })).t).toBe('table');
      ({ gameId } = await a.waitFor((m) => m.t === 'gameStart' && m.gameId !== old));
      expect(room(gameId).seats.filter((s: any) => s.bot).map((s: any) => s.level)).toEqual(['hard', 'hard', 'hard']);
    }
    expect(seen.size).toBeGreaterThan(1);
    await a.close();
  });

  it('with people: joining needs no deck, decks stay hidden until the start, and the table deals again afterwards', async () => {
    const a = await TestClient.login(srv, 'RandHost'), b = await TestClient.login(srv, 'RandGuest');
    const { table } = await create(a, { maxPlayers: 3, bracket: 4 });
    expect(table.bracket).toBeNull();
    expect((await b.req({ t: 'peekTable', tableId: table.id, invite: table.invite })).table.randomDecks).toBe(true);
    expect((await b.req({ t: 'joinTable', tableId: table.id })).t).toBe('table');
    expect((await b.req({ t: 'setDeck', tableId: table.id, deck: fixtureDeck() })).code).toBe('illegal');
    expect((await a.req({ t: 'addBot', tableId: table.id, preconId: 'fixture-none' })).t).toBe('error');
    await a.req({ t: 'addBot', tableId: table.id });
    for (const c of [a, b]) await c.req({ t: 'ready', tableId: table.id, ready: true });
    await a.req({ t: 'startTable', tableId: table.id });
    const { gameId } = await b.waitFor((m) => m.t === 'gameStart');
    expect(new Set(leaders(gameId)).size).toBe(3);
    expect(room(gameId).rated).toBe(false);
    room(gameId).abort('test over');
    const again: Msg = await b.waitFor((m) => m.t === 'table' && m.table.status === 'open');
    expect(again.table.randomDecks).toBe(true);
    expect(again.table.players.map((p: any) => p.commanders)).toEqual([[], [], []]);
    await a.req({ t: 'rematch', gameId });
    await b.req({ t: 'rematch', gameId });
    const next = await b.waitFor((m) => m.t === 'gameStart' && m.gameId !== gameId);
    expect(new Set(leaders(next.gameId)).size).toBe(3);
    await a.close(); await b.close();
  });

  it('queue: random players are matched only with each other, unrated, with different decks', async () => {
    const [a, b, own] = await Promise.all(['RandQA', 'RandQB', 'RandQOwn'].map((n) => TestClient.login(srv, n)));
    const q = { t: 'queue', format: 'commander', podSize: 2, bracket: null };
    expect((await own!.req({ ...q })).code).toBe('invalid'); // your own deck is still required without randomDecks
    await own!.req({ ...q, deck: fixtureDeck() });
    const first = await a!.req({ ...q, bracket: 3, randomDecks: true });
    expect(first).toMatchObject({ t: 'queueStatus', queued: true, randomDecks: true, waiting: 1 });
    await b!.req({ ...q, randomDecks: true });
    const { gameId } = await a!.waitFor((m) => m.t === 'gameStart');
    const r = room(gameId);
    expect(r.humans().map((s: any) => s.name).sort()).toEqual(['RandQA', 'RandQB']);
    expect(own!.find((m) => m.t === 'gameStart')).toBeUndefined();
    expect(r.rated).toBe(false);
    expect(new Set(leaders(gameId)).size).toBe(2);
    r.abort('test over');
    const again = await a!.req({ t: 'rematch', gameId });
    expect(again.table.randomDecks).toBe(true);
    expect(again.table.players[0].commanders).toEqual([]);
    await Promise.all([a, b, own].map((c) => c!.close()));
  });

  it('refuses rated random tables, and ordinary tables still need a deck and never show dealt decks', async () => {
    const a = await TestClient.login(srv, 'RandRules');
    expect((await create(a, { rated: true })).code).toBe('invalid');
    expect((await create(a, { randomDecks: false })).code).toBe('invalid');
    const { table } = await create(a, { randomDecks: undefined, deck: fixtureDeck(), maxPlayers: 2 });
    const b = await TestClient.login(srv, 'RandNoDeck');
    expect((await b.req({ t: 'joinTable', tableId: table.id })).code).toBe('invalid');
    await b.req({ t: 'joinTable', tableId: table.id, deck: fixtureDeck() });
    for (const c of [a, b]) await c.req({ t: 'ready', tableId: table.id, ready: true });
    await a.req({ t: 'startTable', tableId: table.id });
    expect((await a.waitFor((m) => m.t === 'gameView')).view.dealt).toBeUndefined();
    await a.close(); await b.close();
  });
});
