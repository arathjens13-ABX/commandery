// Bot difficulty on the server: set when a bot is added, changed by the host only, and kept through a rematch.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { StoredSeat } from '../src/db.js';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, startServer } from './helpers.js';

let srv: ServerHandle;
beforeAll(async () => { srv = await startServer({ abandonGameMs: 400 }); });
afterAll(async () => { await srv.close(); });

const table = (maxPlayers: number, extra = {}) => ({ t: 'createTable', format: 'commander', maxPlayers, bracket: null, rated: false, deck: fixtureDeck(), ...extra }) as const;
const levels = (t: any) => t.players.filter((p: any) => p.bot).map((p: any) => p.level);
const storedLevels = (gameId: string) => (JSON.parse(srv.hub.db.game(gameId)!.seats) as StoredSeat[]).filter((s) => s.bot).map((s) => s.level);

describe('bot levels', () => {
  it('adds bots at the asked level, normal when none is given, and refuses anything else', async () => {
    const a = await TestClient.login(srv, 'LevelHost', { register: true });
    const id = (await a.req(table(4))).table.id as string;
    await a.req({ t: 'addBot', tableId: id });
    await a.req({ t: 'addBot', tableId: id, level: 'hard' });
    expect((await a.req({ t: 'addBot', tableId: id, level: 'godlike' as never })).code).toBe('invalid');
    const t = await a.req({ t: 'addBot', tableId: id, level: 'easy' });
    expect(levels(t.table)).toEqual(['normal', 'hard', 'easy']);
    expect(t.table.players[0].level).toBeUndefined(); // people have no level
    await a.close();
  });

  it('lets only the host change a seated bot, and everyone at the table sees it', async () => {
    const a = await TestClient.login(srv, 'LevelHost2', { register: true });
    const b = await TestClient.login(srv, 'LevelGuest', { register: true });
    const id = (await a.req(table(3))).table.id as string;
    await b.req({ t: 'joinTable', tableId: id, deck: fixtureDeck() });
    const bot = (await a.req({ t: 'addBot', tableId: id })).table.players.find((p: any) => p.bot).id as string;
    expect((await b.req({ t: 'setBotLevel', tableId: id, botId: bot, level: 'easy' })).code).toBe('illegal');
    expect((await a.req({ t: 'setBotLevel', tableId: id, botId: bot, level: 'nope' as never })).code).toBe('invalid');
    expect((await a.req({ t: 'setBotLevel', tableId: id, botId: b.userId, level: 'hard' })).code).toBe('not_found');
    expect(levels((await a.req({ t: 'setBotLevel', tableId: id, botId: bot, level: 'hard' })).table)).toEqual(['hard']);
    await b.waitFor((m) => m.t === 'table' && levels(m.table)[0] === 'hard', 2000);
    await a.close(); await b.close();
  });

  it('plays the game at those levels and keeps them for the rematch', async () => {
    const a = await TestClient.login(srv, 'LevelRematch', { register: true });
    const id = (await a.req(table(3, { practice: true }))).table.id as string;
    await a.req({ t: 'addBot', tableId: id, level: 'hard' });
    await a.req({ t: 'addBot', tableId: id, level: 'easy' });
    await a.req({ t: 'ready', tableId: id, ready: true });
    await a.req({ t: 'startTable', tableId: id });
    const v = await a.waitFor((m) => m.t === 'gameView');
    const gameId = v.gameId as string;
    expect(storedLevels(gameId)).toEqual(['hard', 'easy']);
    expect((await a.req({ t: 'setBotLevel', tableId: id, botId: 'b_00000000', level: 'easy' })).code).toBe('illegal'); // not during the game
    a.send({ t: 'game', gameId, version: v.view.version, input: { type: 'concede' } });
    await a.waitFor((m) => m.t === 'gameView' && m.view.players.some((p: any) => p.status === 'conceded'), 3000);
    await a.req({ t: 'leaveTable', tableId: '', gameId });
    await a.waitFor((m) => m.t === 'gameOver' && m.gameId === gameId);
    await a.req({ t: 'rematch', gameId });
    const next = await a.waitFor((m) => m.t === 'gameStart' && m.gameId !== gameId, 3000);
    expect(storedLevels(next.gameId)).toEqual(['hard', 'easy']);
    await a.close();
  });

  it('hands each bot its own level when it has to decide', async () => {
    const seen = new Map<string, Set<string | undefined>>();
    const ad = srv.hub.adapter as { botRespond: (g: any, p: string, l?: string) => any };
    const real = ad.botRespond;
    ad.botRespond = (g, p, l) => { (seen.get(p) ?? seen.set(p, new Set()).get(p)!).add(l); return real(g, p, l); };
    const a = await TestClient.login(srv, 'LevelPass', { register: true });
    a.autoplay = true;
    const id = (await a.req(table(3, { practice: true }))).table.id as string;
    await a.req({ t: 'addBot', tableId: id, level: 'hard' });
    const t = (await a.req({ t: 'addBot', tableId: id, level: 'easy' })).table;
    await a.req({ t: 'ready', tableId: id, ready: true });
    await a.req({ t: 'startTable', tableId: id });
    const bots = t.players.filter((p: any) => p.bot);
    for (let i = 0; i < 60 && !bots.some((p: any) => seen.has(p.id)); i++) await new Promise((r) => setTimeout(r, 50));
    ad.botRespond = real;
    for (const [p, ls] of seen) expect([...ls]).toEqual([bots.find((b: any) => b.id === p).level]);
    expect(seen.size).toBeGreaterThan(0);
    await a.close();
  });
});
