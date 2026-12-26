// Brawl and Oathbreaker tables: seats, deck checks, bots, random decks, the queue, challenges, and what counts as the leader in the tiers.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { computeMeta } from '../src/meta.js';
import { TestClient, fixtureDeck, startServer } from './helpers.js';

let srv: ServerHandle;
const oathPrecon = (id: string) => ({ id, name: id, set: 'OATH', format: 'oathbreaker', commanders: ['Fixture Walker', 'Fixture Spell'], cards: [{ name: 'Wastes', count: 58 }] });
beforeAll(async () => {
  srv = await startServer();
  (srv as any).hub.store.precons = [...(srv as any).hub.store.precons, oathPrecon('oath-a')];
});
afterAll(async () => { await srv.close(); });

const brawlDeck = () => ({ name: 'Brawl', format: 'brawl', commanders: ['Fixture Walker'], cards: [{ name: 'Wastes', count: 99 }] });
const oathDeck = () => ({ name: 'Oath', format: 'oathbreaker', commanders: ['Fixture Walker', 'Fixture Spell'], cards: [{ name: 'Wastes', count: 58 }] });
const create = (c: TestClient, deck: { format: string } | undefined, extra: Record<string, unknown> = {}) => c.req({ t: 'createTable', format: deck?.format, maxPlayers: 2, bracket: null, rated: false, deck, ...extra });
const room = (id: string) => (srv as any).hub.roomById(id);
const concede = async (c: TestClient, gameId: string) => {
  const v = await c.waitFor((m) => m.t === 'gameView' && m.gameId === gameId);
  return c.req({ t: 'game', gameId, version: v.view.version, input: { type: 'concede' } });
};

describe('brawl and oathbreaker', () => {
  it('each has its own seats and deck checks', async () => {
    const a = await TestClient.login(srv, 'FmtRules');
    const refused = async (deck: any, why: string | RegExp, extra = {}) => expect(await create(a, deck, extra)).toMatchObject({ t: 'error', message: expect.stringMatching(why) });
    await refused({ ...fixtureDeck(), format: 'brawl' }, 'Sol Ring');
    await refused(brawlDeck(), /./, { maxPlayers: 3 });
    await refused(brawlDeck(), 'Planechase', { variant: 'planechase' });
    await refused({ ...oathDeck(), commanders: ['Fixture Walker'] }, /60|signature/);
    await refused({ ...oathDeck(), commanders: ['Fixture Commander', 'Fixture Spell'] }, 'Oathbreaker');
    await refused(oathDeck(), 'Brawl deck', { format: 'brawl' });
    await refused(oathDeck(), /./, { maxPlayers: 5 });
    expect((await create(a, oathDeck(), { maxPlayers: 4, bracket: 3 })).table).toMatchObject({ format: 'oathbreaker', maxPlayers: 4, bracket: null });
    await a.close();
  });

  it('a pod of Oathbreaker with bots: they get ready-made decks of the format, and nothing else is accepted', async () => {
    const a = await TestClient.login(srv, 'FmtOath');
    const { table } = await create(a, oathDeck(), { maxPlayers: 4, practice: true });
    expect(await a.req({ t: 'addBot', tableId: table.id, preconId: 'fixture-a' })).toMatchObject({ t: 'error', message: expect.stringContaining('Oathbreaker') });
    for (const preconId of ['oath-a', undefined, undefined]) expect((await a.req({ t: 'addBot', tableId: table.id, preconId })).t).toBe('table');
    await a.req({ t: 'ready', tableId: table.id, ready: true });
    expect((await a.req({ t: 'startTable', tableId: table.id })).t).toBe('ok');
    const { gameId } = await a.waitFor((m) => m.t === 'gameStart');
    expect(room(gameId).config.format).toBe('oathbreaker');
    expect(room(gameId).seats).toHaveLength(4);
    for (const s of room(gameId).seats) expect(s.deck).toMatchObject({ format: 'oathbreaker', commanders: ['Fixture Walker', 'Fixture Spell'] });
    await concede(a, gameId);
    await a.close();
  });

  it('ready-made decks made for Oathbreaker never turn up in the other formats', () => {
    const { store } = (srv as any).hub;
    for (const f of ['commander', 'duel-commander', 'brawl']) expect(store.botPrecons(f).map((p: any) => p.id), f).not.toContain('oath-a');
    expect(store.botPrecons('oathbreaker').map((p: any) => p.id)).toEqual(['oath-a']);
    expect(store.botPrecons('brawl').map((p: any) => p.id)).toEqual(['fixture-a', 'fixture-b']);
  });

  it.each(['brawl', 'oathbreaker'])('%s: the queue, a rated game on its own ladder, a challenge, random decks, a rematch', async (format) => {
    const deck = format === 'brawl' ? brawlDeck : oathDeck;
    const [a, b] = await Promise.all(['A', 'B'].map((x) => TestClient.login(srv, `Fmt${format}${x}`, { register: true })));
    for (const c of [a!, b!]) await c.req({ t: 'queue', format, podSize: 2, bracket: null, deck: deck() });
    const { gameId } = await a!.waitFor((m) => m.t === 'gameStart');
    await concede(b!, gameId);
    expect((await a!.waitFor((m) => m.t === 'gameOver')).ratingChanges[a!.userId]).toMatchObject({ before: 1000, after: 1016 });
    expect((await a!.req({ t: 'getLadder', format, kind: 'duel' })).rows).toHaveLength(2);
    expect((await a!.req({ t: 'getLadder', format: 'commander', kind: 'duel' })).rows).toEqual([]);
    expect((await a!.req({ t: 'getUser', name: `Fmt${format}A`, format })).user.people.games).toBe(1);

    await a!.req({ t: 'challenge', to: `Fmt${format}B`, format, deck: deck() });
    const { challengeId } = await b!.waitFor((m) => m.t === 'challengeIn');
    await b!.req({ t: 'challengeReply', challengeId, accept: true, deck: deck() });
    const second = await a!.waitFor((m) => m.t === 'gameStart' && m.gameId !== gameId);
    expect(room(second.gameId).config.format).toBe(format);
    await concede(b!, second.gameId);
    for (const c of [a!, b!]) await c.req({ t: 'leaveTable', gameId: second.gameId });

    const { table } = await create(a!, undefined, { format, randomDecks: true });
    await a!.req({ t: 'addBot', tableId: table.id });
    await a!.req({ t: 'ready', tableId: table.id, ready: true });
    expect((await a!.req({ t: 'startTable', tableId: table.id })).t).toBe('ok');
    const third = await a!.waitFor((m) => m.t === 'gameStart' && m.gameId !== gameId && m.gameId !== second.gameId);
    for (const s of room(third.gameId).seats) expect(s.deck.format).toBe(format);
    await concede(a!, third.gameId);
    expect((await a!.req({ t: 'rematch', gameId: third.gameId })).table).toMatchObject({ format, maxPlayers: 2 });
    await Promise.all([a!.close(), b!.close()]);
  });

  it('the tiers go by the Oathbreaker, not by its signature spell', () => {
    const { store, db } = (srv as any).hub;
    const stats = computeMeta(db, store, 'oathbreaker', 'all', null);
    expect(stats.commanders.map((r) => r.name)).toEqual(['Fixture Walker']);
  });
});
