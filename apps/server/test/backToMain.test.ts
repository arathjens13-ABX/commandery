// Back to main phase 1, with the real engine
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { TestClient, startServer } from './helpers.js';

let srv: ServerHandle;
beforeAll(async () => { srv = await startServer({ engine: 'real', dataDir: fileURLToPath(new URL('../../../data/generated', import.meta.url)), undoTimeoutMs: 1500 }); }, 60_000);
afterAll(async () => { await srv.close(); });

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const view = (c: TestClient, id: string) => [...c.msgs].reverse().find((m) => m.t === 'gameView' && m.gameId === id)?.view;
const QUIET = 'Isamaru, Hound of Konda';
/** At the beginning of combat, each player reveals and draws */
const DRAWS = "Ambassador K'Ehleyr";
const deck = (commander: string) => ({ name: 'T', format: 'commander', commanders: [commander], cards: [{ name: 'Plains', count: 99 }] });
let n = 0;

interface Table { id: string; people: TestClient[]; room: any; me: TestClient; other?: TestClient }
async function table(people: number, commander = QUIET, rated = false): Promise<Table> {
  const all = await Promise.all(Array.from({ length: people }, () => TestClient.login(srv, `Back${++n}`, { register: rated })));
  const d = deck(commander);
  const made = await all[0]!.req({ t: 'createTable', format: 'commander', maxPlayers: Math.max(2, people), bracket: null, rated, deck: d });
  const tableId = made.table.id as string;
  if (people === 1) await all[0]!.req({ t: 'addBot', tableId, level: 'easy' });
  for (const c of all.slice(1)) await c.req({ t: 'joinTable', tableId, deck: d });
  for (const c of all) await c.req({ t: 'ready', tableId, ready: true });
  await all[0]!.req({ t: 'startTable', tableId });
  const id = (await all[0]!.waitFor((m) => m.t === 'gameStart')).gameId as string;
  await settle();
  return { id, people: all, room: srv.hub.roomById(id), me: all[0]! };
}
const answer = async (c: TestClient, id: string, response: unknown) => {
  const v = view(c, id);
  const r = await c.req({ t: 'game', gameId: id, version: v.version, input: { type: 'respond', decisionId: v.pending.decision.id, response } });
  expect(r).toMatchObject({ t: 'ok' });
  await settle(40);
};
/** Keeps a land in hand once the commander is out, so that leaving the main phase is a choice, and stops at the attack */
async function toAttack(t: Table): Promise<void> {
  for (let i = 0; i < 600; i++) {
    const c = t.people.find((x) => view(x, t.id)?.pending?.mine);
    if (!c) { await settle(20); continue; }
    const v = view(c, t.id);
    const d = v.pending.decision;
    const out = v.zones[v.you].battlefield.some((o: string) => v.objects[o].types?.includes('Creature') || v.objects[o].power != null);
    if (d.kind === 'declareAttackers') {
      if (v.zones[v.you].hand.length && t.room.engineGame.mainExit()) { t.me = c; t.other = t.people.find((x) => x !== c); return; }
      await answer(c, t.id, { kind: 'attackers', attacks: [] });
    } else if (d.kind === 'mulligan') await answer(c, t.id, { kind: 'mulligan', keep: true });
    else if (d.kind === 'priority') {
      const cast = d.actions.find((x: any) => x.type === 'cast' && x.affordable !== false);
      const a = cast ?? (out ? undefined : d.actions.find((x: any) => x.type === 'playLand')) ?? d.actions.find((x: any) => x.type === 'pass');
      await answer(c, t.id, { kind: 'action', actionId: a.id });
    } else {
      expect(t.room.engineGame.timeoutDefault().ok).toBe(true);
      t.room.afterChange();
      await settle(30);
    }
  }
  throw new Error('never got to attack');
}
const undo = async (c: TestClient, gameId: string, action: string) => { const r = await c.req({ t: 'undo', gameId, action }); await settle(); return r; };
const back = (t: Table) => view(t.me, t.id).backToMain;
function inMain(t: Table): void {
  const v = view(t.me, t.id);
  expect([v.step, v.activePlayer]).toEqual(['main1', v.you]);
  expect(v.pending).toMatchObject({ mine: true, decision: { kind: 'priority' } });
  expect(v.pending.decision.actions.some((a: any) => a.type === 'playLand')).toBe(true);
  expect(v.backToMain).toBeUndefined();
}
const pass = (t: Table) => answer(t.me, t.id, { kind: 'action', actionId: view(t.me, t.id).pending.decision.actions.find((a: any) => a.type === 'pass' && !a.until).id });
const cards = (t: Table) => t.room.engineGame.g.s.lists;
const lastUndo = (c: TestClient) => [...c.msgs].reverse().find((m) => m.t === 'undo');

it('against bots it is instant, as often as you like, until attackers are confirmed', async () => {
  const t = await table(1);
  await toAttack(t);
  for (let i = 0; i < 3; i++) {
    expect(back(t)).toBe('now');
    expect(await undo(t.me, t.id, 'back')).toMatchObject({ t: 'ok' });
    expect(lastUndo(t.me)).toMatchObject({ outcome: 'done', back: true, state: null });
    inMain(t);
    expect(await undo(t.me, t.id, 'back')).toMatchObject({ t: 'error' });
    await pass(t);
    expect(view(t.me, t.id).pending.decision.kind).toBe('declareAttackers');
  }
  const a = view(t.me, t.id).pending.decision.attackers[0];
  await answer(t.me, t.id, { kind: 'attackers', attacks: [{ attacker: a.id, target: a.canAttack[0] }] });
  expect(back(t)).toBeUndefined();
  expect(await undo(t.me, t.id, 'back')).toMatchObject({ t: 'error' });
  // plain undo, twice without a wait
  expect(await undo(t.me, t.id, 'request')).toMatchObject({ t: 'ok' });
  expect(view(t.me, t.id).pending.decision.kind).toBe('declareAttackers');
  expect(await undo(t.me, t.id, 'request')).toMatchObject({ t: 'ok' });
  inMain(t);
}, 60_000);

it('against bots a beginning of combat trigger is taken back too', async () => {
  const t = await table(1, DRAWS);
  await toAttack(t);
  const now = structuredClone(cards(t));
  expect(back(t)).toBe('now');
  expect(await undo(t.me, t.id, 'back')).toMatchObject({ t: 'ok' });
  inMain(t);
  const you = view(t.me, t.id).you;
  expect(cards(t)[you].library.length).toBe(now[you].library.length + 1);
  expect(cards(t)[you].hand.length).toBe(now[you].hand.length - 1);
}, 60_000);

it('with people it is instant if nothing happened, with a wait before the next one', async () => {
  const t = await table(2);
  await toAttack(t);
  expect(back(t)).toBe('now');
  expect(view(t.other!, t.id).backToMain).toBeUndefined();
  expect(await undo(t.other!, t.id, 'back')).toMatchObject({ t: 'error' });
  expect(await undo(t.me, t.id, 'back')).toMatchObject({ t: 'ok' });
  inMain(t);
  expect(lastUndo(t.other!)).toMatchObject({ outcome: 'done', who: t.me.name, back: true });
  expect(t.other!.all((m) => m.t === 'undo' && !!m.state)).toEqual([]);
  await pass(t);
  expect(await undo(t.me, t.id, 'back')).toMatchObject({ t: 'error', code: 'rate_limited' });
}, 60_000);

it('with people the table is asked once something happened', async () => {
  const t = await table(2, DRAWS);
  await toAttack(t);
  expect(back(t)).toBe('ask');
  expect(await undo(t.me, t.id, 'back')).toMatchObject({ t: 'ok' });
  expect(lastUndo(t.other!)).toMatchObject({ state: { back: true, byName: t.me.name } });
  expect(view(t.me, t.id).step).toBe('declareAttackers');
  expect(await undo(t.other!, t.id, 'deny')).toMatchObject({ t: 'ok' });
  expect(lastUndo(t.me)).toMatchObject({ outcome: 'denied', back: true });
  expect(view(t.me, t.id).step).toBe('declareAttackers');
  t.room.lastUndoAsk = {};
  await undo(t.me, t.id, 'back');
  expect(await undo(t.other!, t.id, 'allow')).toMatchObject({ t: 'ok' });
  inMain(t);
  // attackers confirmed while the question is open
  await pass(t);
  for (let i = 0; i < 10 && view(t.me, t.id).pending?.decision?.kind !== 'declareAttackers'; i++) await settle();
  t.room.lastUndoAsk = {};
  await undo(t.me, t.id, 'back');
  await answer(t.me, t.id, { kind: 'attackers', attacks: [] });
  expect(lastUndo(t.other!)).toMatchObject({ outcome: 'cancelled', back: true, state: null });
  expect(await undo(t.other!, t.id, 'allow')).toMatchObject({ t: 'error' });
}, 60_000);

it('a change made by hand counts as something, and a player who conceded stays out', async () => {
  const t = await table(3);
  await toAttack(t);
  const [x, y] = t.people.filter((p) => p !== t.me) as [TestClient, TestClient];
  const stops = { myTurn: ['main1', 'beginCombat', 'main2'], opponentsTurn: ['main1'], autoPassNoActions: false };
  expect(await t.me.req({ t: 'game', gameId: t.id, version: 0, input: { type: 'setStops', stops } })).toMatchObject({ t: 'ok' });
  await settle();
  expect(back(t)).toBe('now');
  await undo(t.me, t.id, 'back');
  inMain(t);
  t.room.lastUndoAsk = {};
  await pass(t);
  for (let i = 0; i < 10 && view(t.me, t.id).step !== 'beginCombat'; i++) {
    const c = t.people.find((p) => view(p, t.id)?.pending?.mine)!;
    await answer(c, t.id, { kind: 'action', actionId: view(c, t.id).pending.decision.actions.find((a: any) => a.type === 'pass').id });
  }
  const v = view(t.me, t.id);
  expect(v.pending).toMatchObject({ mine: true, decision: { kind: 'priority' } });
  expect(back(t)).toBe('now');
  expect(await t.me.req({ t: 'game', gameId: t.id, version: v.version, input: { type: 'manual', op: { op: 'life', player: v.you, delta: -3 } } })).toMatchObject({ t: 'ok' });
  await settle();
  expect(back(t)).toBe('ask');
  await y.req({ t: 'game', gameId: t.id, version: 0, input: { type: 'concede' } });
  await settle();
  await undo(t.me, t.id, 'back');
  expect(lastUndo(x)!.state.waitingNames).toEqual([x.name]);
  await undo(x, t.id, 'allow');
  inMain(t);
  const ps = view(t.me, t.id).players;
  expect(ps.find((p: any) => p.id === v.you).life).toBe(40);
  expect(ps.filter((p: any) => p.status !== 'playing')).toHaveLength(1);
}, 60_000);

it('is off in rated games, and the way back survives a restart', async () => {
  const t = await table(2, QUIET, true);
  await toAttack(t);
  expect(back(t)).toBeUndefined();
  expect(await undo(t.me, t.id, 'back')).toMatchObject({ t: 'error' });
  const g = t.room.engineGame;
  const again = t.room.deps.adapter.replayGame(t.room.config, g.inputLog());
  expect(again.mainExit()).toEqual(g.mainExit());
  expect(g.mainExit()).toMatchObject({ quiet: true });
}, 60_000);
