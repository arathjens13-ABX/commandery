import { afterEach, beforeEach, expect, it } from 'vitest';
import { mockRespond } from '../../../packages/engine/src/mock.js';
import type { ServerHandle } from '../src/server.js';
import { TestClient, seatTable, startServer } from './helpers.js';

let srv: ServerHandle;
beforeEach(async () => { srv = await startServer(); });
afterEach(async () => { await srv.close(); });
const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const lastView = (c: TestClient, id: string) => [...c.msgs].reverse().find((m) => m.t === 'gameView' && m.gameId === id)?.view;

/** The next answer takes `parts` parts of 20 ms */
async function looping(parts: number) {
  const [a, b, other] = await Promise.all(['Ann', 'Ben', 'Cas'].map((n) => TestClient.login(srv, n))) as [TestClient, TestClient, TestClient];
  const tableId = await seatTable(a, [b], { rated: false });
  await a.req({ t: 'startTable', tableId });
  const gameId = (await a.waitFor((m) => m.t === 'gameStart')).gameId as string;
  await settle();
  const game = srv.hub.roomById(gameId)!.engineGame as any;
  let left = 0;
  const { respond, pending } = game;
  game.respond = (...x: any[]) => { const r = respond.apply(game, x); left = parts; return r; };
  game.pending = () => (left ? null : pending.call(game));
  game.busy = () => left > 0;
  game.work = () => { const t = performance.now(); while (performance.now() - t < 20); left--; };
  const c = lastView(a, gameId).pending?.mine ? a : b;
  const v = lastView(c, gameId);
  const d = v.pending.decision;
  const response = d.kind === 'mulligan' ? { kind: 'mulligan', keep: true } : mockRespond(d);
  expect((await c.req({ t: 'game', gameId, version: v.version, input: { type: 'respond', decisionId: d.id, response } })).t).toBe('ok');
  return { a, b, other, gameId, left: () => left };
}

it('a long loop leaves room for everyone else, and then goes on', async () => {
  const g = await looping(40);
  const t = performance.now();
  for (let i = 0; i < 5; i++) await g.other.req({ t: 'getLadder', format: 'commander' });
  expect(performance.now() - t).toBeLessThan(500);
  expect(g.left()).toBeGreaterThan(0);
  while (g.left()) await settle(50);
  await settle();
  expect(srv.hub.roomById(g.gameId)!.state).toBe('running');
  expect([g.a, g.b].filter((c) => lastView(c, g.gameId).pending?.mine)).toHaveLength(1);
});

it('conceding during a long loop counts once it is worked out', async () => {
  const g = await looping(20);
  expect((await g.b.req({ t: 'game', gameId: g.gameId, version: 0, input: { type: 'concede' } })).t).toBe('ok');
  expect(g.left()).toBeGreaterThan(0);
  const over = await g.a.waitFor((m) => m.t === 'gameOver');
  expect(g.left()).toBe(0);
  expect(over.result.winner).toBe(g.a.userId);
});
