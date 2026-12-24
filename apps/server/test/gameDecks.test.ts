// Seeing everyone's deck after a game: only for its players, and never before the whole game is over.
import { afterEach, describe, expect, it } from 'vitest';
import type { PlayedDeck } from '@commandery/shared';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, seatTable, startServer } from './helpers.js';

const servers: ServerHandle[] = [];
const boot = async () => { const s = await startServer(); servers.push(s); return s; };
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => s.close())); });

const start = async (host: TestClient, tableId: string) => {
  await host.req({ t: 'startTable', tableId });
  return (await host.waitFor((m) => m.t === 'gameStart')).gameId as string;
};
const concede = (c: TestClient, gameId: string) => c.req({ t: 'game', gameId, version: 0, input: { type: 'concede' } });

describe('getGameDecks', () => {
  it('stays closed for a knocked-out player until the whole game is over, then opens for every player', async () => {
    const srv = await boot();
    const [a, b, d, spy] = await Promise.all(['Ann', 'Ben', 'Dee', 'Spy'].map((n) => TestClient.login(srv, n))) as [TestClient, TestClient, TestClient, TestClient];
    const gameId = await start(a, await seatTable(a, [b, d], { rated: false }));
    expect(await a.req({ t: 'getGameDecks', gameId })).toMatchObject({ t: 'error', code: 'illegal' });
    await concede(a, gameId);
    expect(await a.req({ t: 'getGameDecks', gameId })).toMatchObject({ t: 'error', code: 'illegal' });
    // leaving the table for good does not open them either
    await a.req({ t: 'leaveTable', tableId: '', gameId });
    expect(await a.req({ t: 'getGameDecks', gameId })).toMatchObject({ t: 'error', code: 'illegal' });
    expect(await spy.req({ t: 'getGameDecks', gameId })).toMatchObject({ t: 'error', code: 'not_found' });
    // nobody was sent a list on the way (your own is echoed nowhere either)
    for (const c of [a, b, d, spy]) expect(JSON.stringify(c.msgs)).not.toContain('"count":98');

    await concede(b, gameId);
    await d.waitFor((m) => m.t === 'gameOver' && m.gameId === gameId);
    for (const c of [a, b, d]) {
      const { decks } = await c.req({ t: 'getGameDecks', gameId }) as unknown as { decks: PlayedDeck[] };
      expect(decks.map((x) => [x.player, x.name, x.bot, x.deck.commanders]).sort()).toEqual([
        [a.userId, 'Ann', false, ['Fixture Commander']], [b.userId, 'Ben', false, ['Fixture Commander Two']], [d.userId, 'Dee', false, ['Fixture Commander Two']],
      ].sort());
      for (const x of decks) expect(x.deck.cards).toEqual(fixtureDeck().cards);
      expect(JSON.stringify(decks)).not.toMatch(/userId|seed/);
    }
    expect(await spy.req({ t: 'getGameDecks', gameId })).toMatchObject({ t: 'error', code: 'not_found' });
    for (const c of [a, b, d, spy]) await c.close();
  });

  it('shows bot decks, also when the game ended because the only person left', async () => {
    const srv = await boot();
    const a = await TestClient.login(srv, 'Ann');
    const { table } = await a.req({ t: 'createTable', format: 'commander', maxPlayers: 3, bracket: null, rated: false, deck: fixtureDeck(), practice: true });
    await a.req({ t: 'addBot', tableId: table.id });
    await a.req({ t: 'addBot', tableId: table.id });
    await a.req({ t: 'ready', tableId: table.id, ready: true });
    const gameId = await start(a, table.id);
    await concede(a, gameId);
    await a.req({ t: 'leaveTable', tableId: '', gameId });
    await a.waitFor((m) => m.t === 'gameOver' && m.gameId === gameId);
    const { decks } = await a.req({ t: 'getGameDecks', gameId }) as unknown as { decks: PlayedDeck[] };
    const bots = decks.filter((x) => x.bot);
    expect(bots).toHaveLength(2);
    for (const x of bots) expect(x.deck.commanders.length + x.deck.cards.reduce((n, c) => n + c.count, 0)).toBe(100);
    await a.close();
  });

  it('answers a malformed or unknown game with an error', async () => {
    const srv = await boot();
    const a = await TestClient.login(srv, 'Ann');
    expect(await a.req({ t: 'getGameDecks' })).toMatchObject({ t: 'error', code: 'invalid' });
    expect(await a.req({ t: 'getGameDecks', gameId: 'g0000000000' })).toMatchObject({ t: 'error', code: 'not_found' });
    await a.close();
  });
});
