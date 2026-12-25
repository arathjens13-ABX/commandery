// Finding a replay again after the game (myGames), and what a rebuilt replay says about itself.
import { afterEach, describe, expect, it } from 'vitest';
import { unpackSteps, type FinishedGame } from '@commandery/shared';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, seatTable, startServer } from './helpers.js';

const servers: ServerHandle[] = [];
const boot = async (over: Parameters<typeof startServer>[0] = {}) => { const s = await startServer(over); servers.push(s); return s; };
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => s.close())); });

async function played(srv: ServerHandle, a: TestClient, b: TestClient): Promise<string> {
  const tableId = await seatTable(a, [b], { rated: false });
  await a.req({ t: 'startTable', tableId });
  const gameId = (await a.waitFor((m) => m.t === 'gameStart')).gameId as string;
  a.send({ t: 'game', gameId, version: 0, input: { type: 'concede' } });
  await b.waitFor((m) => m.t === 'gameOver' && m.gameId === gameId);
  return gameId;
}
const mine = async (c: TestClient) => (await c.req({ t: 'myGames' })).games as FinishedGame[];

describe('myGames', () => {
  it('lists the games you sat in, and nothing for anybody else', async () => {
    const srv = await boot();
    const [a, b, spy] = await Promise.all(['Ann', 'Ben', 'Spy'].map((n) => TestClient.login(srv, n)));
    expect(await mine(a!)).toEqual([]);
    const gameId = await played(srv, a!, b!);
    const [g] = await mine(a!);
    expect(g).toMatchObject({ gameId, winner: b!.userId, abandoned: false });
    expect(g!.players.map((p) => [p.name, p.you])).toEqual([['Ann', true], ['Ben', false]]);
    expect(g!.players[0]!.commanders).toEqual(fixtureDeck().commanders);
    expect((await mine(b!))[0]!.players.find((p) => p.you)!.name).toBe('Ben');
    expect(await mine(spy!)).toEqual([]);
    // your own deck by name, nobody else's
    expect(g!.players.map((p) => p.deck)).toEqual([fixtureDeck().name, undefined]);
    // no user ids beyond the seats' own, no seed, no deck lists
    expect(JSON.stringify(await mine(a!))).not.toMatch(/seed|"cards"|userId/);
    for (const c of [a!, b!, spy!]) await c.close();
  });

  it('says which bots sat there, so the game can be played again', async () => {
    const srv = await boot();
    const a = await TestClient.login(srv, 'Ann');
    const { table } = await a.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: fixtureDeck(), practice: true, variant: 'planechase' });
    await a.req({ t: 'addBot', tableId: table.id, level: 'hard' });
    await a.req({ t: 'ready', tableId: table.id, ready: true });
    await a.req({ t: 'startTable', tableId: table.id });
    const gameId = (await a.waitFor((m) => m.t === 'gameStart')).gameId as string;
    a.send({ t: 'game', gameId, version: 0, input: { type: 'concede' } });
    await a.waitFor((m) => m.t === 'gameOver' && m.gameId === gameId);
    const [g] = await mine(a);
    const bot = g!.players.find((p) => !p.you)!;
    expect(g).toMatchObject({ gameId, variant: 'planechase' });
    expect(bot).toMatchObject({ bot: true, level: 'hard' });
    expect(srv.store.precon(bot.preconId!)?.commanders).toEqual(bot.commanders);
    await a.close();
  });

  it('leaves out running games, broken ones and old ones, and survives reconnecting', async () => {
    const srv = await boot();
    const a = await TestClient.login(srv, 'Ann');
    const b = await TestClient.login(srv, 'Ben');
    const gameId = await played(srv, a, b);
    await a.close();
    const again = await TestClient.connect(srv.wsUrl);
    await again.req({ t: 'hello', token: a.token });
    expect((await mine(again)).map((g) => g.gameId)).toEqual([gameId]);
    srv.db.raw.exec(`UPDATE games SET ended_at = ended_at - 31 * 86400000`);
    expect(await mine(again)).toEqual([]);
    srv.db.raw.exec(`UPDATE games SET ended_at = ended_at + 31 * 86400000, aborted = 1, result = '{"winner":null,"placements":[],"turns":3,"reason":"Server restarted"}'`);
    expect(await mine(again)).toEqual([]);
    expect(await again.req({ t: 'spectate', gameId })).toMatchObject({ t: 'gameEnded', replay: false });
    await again.close(); await b.close();
  });
});

describe('replays after an update', () => {
  it('says so when the server runs other code than the game was played on', async () => {
    const srv = await boot({ buildSha: 'new' });
    const a = await TestClient.login(srv, 'Ann');
    const b = await TestClient.login(srv, 'Ben');
    const gameId = await played(srv, a, b);
    expect((await a.req({ t: 'getReplay', gameId })).notes).toEqual({});
    srv.db.raw.exec(`UPDATE games SET build = 'old'`);
    expect((await a.req({ t: 'getReplay', gameId })).notes).toEqual({ updated: true });
    await a.close(); await b.close();
  });

  it('shows the game up to the move that no longer fits, instead of nothing', async () => {
    const srv = await boot();
    const a = await TestClient.login(srv, 'Ann');
    const b = await TestClient.login(srv, 'Ben');
    const gameId = await played(srv, a, b);
    const row = srv.db.game(gameId)!;
    const inputs = JSON.parse(row.inputs) as unknown[];
    const whole = unpackSteps(null, (await a.req({ t: 'getReplay', gameId })).steps);
    srv.db.raw.prepare('UPDATE games SET inputs=? WHERE id=?').run(JSON.stringify([...inputs, { type: 'respond', player: 'nobody', decisionId: 999, response: {} }]), gameId);
    const rep = await a.req({ t: 'getReplay', gameId });
    expect(rep.notes).toEqual({ cut: true });
    expect(unpackSteps(null, rep.steps)).toEqual(whole);
    await a.close(); await b.close();
  });

  it('tells a client that has to wait for how long', async () => {
    const srv = await boot({ replayCooldownMs: 10_000 });
    const a = await TestClient.login(srv, 'Ann');
    const b = await TestClient.login(srv, 'Ben');
    const gameId = await played(srv, a, b);
    await a.req({ t: 'getReplay', gameId });
    const r = await a.req({ t: 'getReplay', gameId });
    expect(r.code).toBe('rate_limited');
    expect(r.retryAfterMs).toBeGreaterThan(5000);
    expect(r.retryAfterMs).toBeLessThanOrEqual(10_000);
    await a.close(); await b.close();
  });
});
