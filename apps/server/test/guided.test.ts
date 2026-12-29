// Guided first game
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PreconDeck } from '@commandery/shared';
import { GUIDED } from '../src/guided.js';
import type { ServerHandle } from '../src/server.js';
import { TestClient, startServer } from './helpers.js';

let srv: ServerHandle;
let dir = '';
const precon = (id: string, commander: string): PreconDeck => ({ id, name: id, set: 'TST', commanders: [commander], cards: [{ name: 'Wastes', count: 99 }] });
const decks = [precon(GUIDED.you.precon, 'Fixture Commander'), precon(GUIDED.bot.precon, 'Fixture Commander Two')];
const boot = async (over: Parameters<typeof startServer>[0] = {}) => {
  srv = await startServer({ dbPath: path.join(dir, 'live.db'), ...over });
  (srv.hub as any).store.precon = (id: string) => decks.find((d) => d.id === id);
};
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmdry-guided-')); });
afterEach(async () => { await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const room = (id: string) => srv.hub.roomById(id)! as any;
const lastView = (c: TestClient, gameId: string) => [...c.msgs].reverse().find((m) => m.t === 'gameView' && m.gameId === gameId)!.view;
const settle = () => new Promise((r) => setTimeout(r, 100));
async function begin(name = 'Newbie') {
  const c = await TestClient.login(srv, name);
  expect((await c.req({ t: 'guidedGame' })).t).toBe('ok');
  const { gameId } = await c.waitFor((m) => m.t === 'gameStart');
  await c.waitFor((m) => m.t === 'gameView' && m.gameId === gameId && m.view.pending?.mine);
  return { c, gameId: gameId as string };
}
const keep = async (c: TestClient, gameId: string) => {
  const v = lastView(c, gameId);
  const r = await c.req({ t: 'game', gameId, version: v.version, input: { type: 'respond', decisionId: v.pending.decision.id, response: { kind: 'mulligan', keep: true } } });
  expect(r.t).toBe('ok');
  await settle();
};
const opening = (id: string, you: string) => {
  const bot = room(id).seats.find((s: any) => s.bot).id;
  return { [you]: GUIDED.you.top, [bot]: GUIDED.bot.top };
};

describe('guided first game', () => {
  it('starts at once, unrated, against one normal bot, with no clock shown', async () => {
    await boot();
    const { c, gameId } = await begin();
    expect(room(gameId).rated).toBe(false);
    expect(room(gameId).seats.map((s: any) => [s.bot, s.level])).toEqual([[false, undefined], [true, 'normal']]);
    expect(lastView(c, gameId).guided).toBe(true);
    const stored = JSON.parse((srv.db.raw.prepare('select config from games where id = ?').get(gameId) as any).config);
    expect(stored).toEqual({ randomizeFirst: false, opening: opening(gameId, c.userId) });
    expect(room(gameId).clockState()).toMatchObject({ running: null, deadlineTs: null });
    expect((await c.req({ t: 'guidedGame' })).code).toBe('illegal');
    await c.close();
  });

  it('says so when a deck is missing, and leaves the player free', async () => {
    await boot();
    (srv.hub as any).store.precon = () => undefined;
    const c = await TestClient.login(srv, 'NoDeck');
    expect(await c.req({ t: 'guidedGame' })).toMatchObject({ t: 'error', message: expect.stringMatching(/not available/) });
    (srv.hub as any).store.precon = (id: string) => decks.find((d) => d.id === id);
    expect((await c.req({ t: 'guidedGame' })).t).toBe('ok');
    await c.close();
  });

  it('stays guided after an undo', async () => {
    await boot();
    const { c, gameId } = await begin();
    await keep(c, gameId);
    expect((await c.req({ t: 'undo', gameId, action: 'request' })).t).toBe('ok');
    await settle();
    expect(lastView(c, gameId)).toMatchObject({ guided: true, pending: { mine: true, decision: { kind: 'mulligan' } } });
    expect(room(gameId).engineGame.inputLog()).toHaveLength(0);
    await c.close();
  });

  it('stays guided, with the same draws, after the server restarts', async () => {
    await boot();
    const { c, gameId } = await begin();
    const want = opening(gameId, c.userId);
    await keep(c, gameId);
    await srv.close();
    await boot();
    const n = await TestClient.connect(srv.wsUrl);
    await n.req({ t: 'hello', token: c.token });
    await srv.hub.restored;
    await n.waitFor((m) => m.t === 'gameView' && m.gameId === gameId, 5000, true);
    expect(lastView(n, gameId).guided).toBe(true);
    expect(room(gameId).guided).toBe(true);
    expect(JSON.parse((srv.db.raw.prepare('select config from games where id = ?').get(gameId) as any).config).opening).toEqual(want);
    await n.close();
  });

  it('is marked in the finished games, and a rematch is a normal game', async () => {
    await boot();
    const { c, gameId } = await begin();
    await c.req({ t: 'game', gameId, version: lastView(c, gameId).version, input: { type: 'concede' } });
    await settle();
    const games = (await c.req({ t: 'myGames' })).games;
    expect(games.find((g: any) => g.gameId === gameId)).toMatchObject({ guided: true });
    expect((await c.req({ t: 'rematch', gameId })).t).toBe('table');
    const next = (await c.waitFor((m) => m.t === 'gameStart' && m.gameId !== gameId)).gameId;
    await c.waitFor((m) => m.t === 'gameView' && m.gameId === next);
    expect(lastView(c, next).guided).toBeUndefined();
    expect(room(next).guided).toBe(false);
    await c.close();
  });
});
