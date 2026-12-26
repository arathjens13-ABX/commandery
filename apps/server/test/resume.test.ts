// Running games survive a restart of the server, orderly or not (journal.ts).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { planResume } from '../src/journal.js';
import { TestClient, fixtureDeck, seatTable, startServer } from './helpers.js';

let dir = '';
let srv: ServerHandle;
const boot = async (over: Parameters<typeof startServer>[0] = {}) => { srv = await startServer({ dbPath: path.join(dir, 'live.db'), ...over }); return srv; };
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmdry-resume-')); });
afterEach(async () => { await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });

/** The same player in a new connection, as the browser does it. */
async function back(c: TestClient): Promise<{ c: TestClient; welcome: any }> {
  const n = await TestClient.connect(srv.wsUrl);
  const welcome = await n.req({ t: 'hello', token: c.token });
  Object.assign(n, { token: c.token, userId: welcome.user.id, name: welcome.user.name });
  return { c: n, welcome };
}
const settle = () => new Promise((r) => setTimeout(r, 80));
const lastView = (c: TestClient, gameId: string) => [...c.msgs].reverse().find((m) => m.t === 'gameView' && m.gameId === gameId)?.view;
const room = (id: string) => srv.hub.roomById(id)!;
/** Changes the database as if the process had died in the middle of something. */
const sql = (q: string, ...args: any[]) => srv.db.raw.prepare(q).run(...args);

async function answer(c: TestClient, gameId: string): Promise<void> {
  const v = lastView(c, gameId);
  expect(v.pending?.mine).toBe(true);
  const d = v.pending.decision;
  const response = d.kind === 'mulligan' ? { kind: 'mulligan', keep: true } : (await import('../../../packages/engine/src/mock.js')).mockRespond(d);
  expect((await c.req({ t: 'game', gameId, version: v.version, input: { type: 'respond', decisionId: d.id, response } })).t).toBe('ok');
  await settle();
}
/** Two people, a few moves in. */
async function playing(opts: { rated?: boolean; register?: boolean; moves?: number } = {}) {
  const [a, b] = await Promise.all(['Ann', 'Ben'].map((n) => TestClient.login(srv, n, { register: opts.register })));
  const tableId = await seatTable(a!, [b!], { rated: opts.rated ?? false });
  await a!.req({ t: 'startTable', tableId });
  const gameId = (await a!.waitFor((m) => m.t === 'gameStart')).gameId as string;
  await settle();
  for (let i = 0; i < (opts.moves ?? 4); i++) await answer(lastView(a!, gameId).pending?.mine ? a! : b!, gameId);
  return { a: a!, b: b!, gameId, tableId };
}
/** Orderly stop, then whatever `between` does to the saved game, then a new server. */
async function restart(between?: () => void, over: Parameters<typeof startServer>[0] = {}) {
  await srv.close();
  if (between) {
    srv = await startServer({ dbPath: ':memory:' });
    const { Db } = await import('../src/db.js');
    const mem = srv;
    const db = new Db(path.join(dir, 'live.db'));
    (srv as any) = { db };
    between();
    db.close();
    await mem.close();
  }
  await boot(over);
}

describe('a game goes on after a restart', () => {
  it('at the same point, with its table, and can be finished and rated', async () => {
    await boot();
    const g = await playing({ rated: true, register: true });
    const before = lastView(g.a, g.gameId);
    const inputs = room(g.gameId).engineGame.inputLog();
    expect(srv.db.liveInputs(g.gameId).map((r) => JSON.parse(r.input))).toEqual(inputs);
    await restart();
    const a = await back(g.a);
    expect(a.welcome.activeGames).toMatchObject([{ gameId: g.gameId, spectating: false }]);
    expect(a.welcome.activeTableId).toBe(g.tableId);
    await srv.hub.restored;
    const b = await back(g.b);
    await settle();
    expect(room(g.gameId).engineGame.inputLog()).toEqual(inputs);
    for (const c of [a.c, b.c]) {
      const note = c.msgs.findIndex((m) => m.t === 'gameResumed');
      expect(c.msgs[note]).toMatchObject({ gameId: g.gameId, rewound: false, text: expect.stringMatching(/where you left it/) });
      expect(c.msgs.findIndex((m) => m.t === 'gameView')).toBeGreaterThan(note);
      expect(c.all((m) => m.t === 'gameResumed')).toHaveLength(1);
    }
    const after = lastView(a.c, g.gameId);
    expect(after.version).toBeGreaterThan(before.version); // clients ignore older views
    expect({ ...after, version: 0 }).toEqual({ ...before, version: 0 });

    // a player who comes back once more is not told again
    await b.c.close();
    const b2 = await back(g.b);
    await settle();
    expect(b2.c.find((m) => m.t === 'gameResumed')).toBeUndefined();

    await answer(after.pending?.mine ? a.c : b2.c, g.gameId);
    await b2.c.req({ t: 'game', gameId: g.gameId, version: 0, input: { type: 'concede' } });
    const over = await a.c.waitFor((m) => m.t === 'gameOver');
    expect(over.result.winner).toBe(g.a.userId);
    expect(over.ratingChanges[g.a.userId]).toBeTruthy();
    expect(srv.db.liveGames()).toEqual([]);
    expect(srv.db.liveInputs(g.gameId)).toEqual([]);
    // the table is open again for a rematch
    const t = await a.c.waitFor((m) => m.t === 'table' && m.table.status === 'open');
    expect(t.table).toMatchObject({ id: g.tableId, players: [{ id: g.a.userId }, { id: g.b.userId }] });
    // and the whole game can be replayed
    expect((await a.c.req({ t: 'getReplay', gameId: g.gameId })).notes).toEqual({});
  });

  it('more than once, also right after the first move', async () => {
    await boot();
    const g = await playing({ moves: 1 });
    for (let i = 0; i < 4; i++) {
      await restart();
      await srv.hub.restored;
      const [a, b] = [(await back(g.a)).c, (await back(g.b)).c];
      await settle();
      const n = room(g.gameId).engineGame.inputLog().length;
      expect(n).toBe(1 + i);
      await answer(lastView(a, g.gameId).pending?.mine ? a : b, g.gameId);
    }
  });

  it('holds clocks and bots until somebody is back, and ends when nobody comes', async () => {
    await boot();
    const a = await TestClient.login(srv, 'Solo');
    const t = await a.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, practice: true, deck: fixtureDeck() });
    await a.req({ t: 'addBot', tableId: t.table.id });
    await a.req({ t: 'ready', tableId: t.table.id, ready: true });
    await a.req({ t: 'startTable', tableId: t.table.id });
    const gameId = (await a.waitFor((m) => m.t === 'gameStart')).gameId;
    await settle();
    await restart(() => sql(`UPDATE live_games SET state = json_set(state, '$.bank', json(?))`, JSON.stringify({ [a.userId]: 5000 })), { clockDecisionMs: 1000, resumeSlackMs: 60_000 });
    await srv.hub.restored;
    await settle();
    const n = room(gameId).engineGame.inputLog().length;
    expect((room(gameId) as any).clock).toBeNull();
    const b = await back(a);
    await settle();
    const clock = [...b.c.msgs].reverse().find((m) => m.t === 'clock' || m.t === 'gameView')!.clock;
    expect(clock.running).toBe(a.userId);
    expect(clock.bankMs[a.userId]).toBe(5000);
    expect(clock.deadlineTs - Date.now()).toBeGreaterThan(60_000);
    expect(room(gameId).engineGame.inputLog().length).toBeGreaterThanOrEqual(n);

    await restart(undefined, { resumeWaitMs: 300 });
    await srv.hub.restored;
    expect(srv.hub.stats().games).toBe(1);
    await new Promise((r) => setTimeout(r, 1500));
    expect(srv.hub.stats()).toMatchObject({ games: 0, tables: 0 });
    expect(srv.db.game(gameId)!.ended_at).not.toBeNull();
  });

  it('after an undo, without the moves that were taken back', async () => {
    await boot();
    const g = await playing({ moves: 1 });
    const first = [g.a, g.b].find((c) => (room(g.gameId).engineGame.inputLog()[0] as any).player === c.userId)!;
    const other = first === g.a ? g.b : g.a;
    await first.req({ t: 'undo', gameId: g.gameId, action: 'request' });
    await other.req({ t: 'undo', gameId: g.gameId, action: 'allow' });
    await settle();
    const seen = lastView(first, g.gameId).version;
    expect(srv.db.liveInputs(g.gameId)).toHaveLength(0);
    await restart();
    await srv.hub.restored;
    const c = (await back(first)).c;
    await settle();
    expect(room(g.gameId).engineGame.inputLog()).toHaveLength(0);
    expect(lastView(c, g.gameId).version).toBeGreaterThan(seen);
  });
});

describe('a game that is still being brought back', () => {
  it('keeps its seats, answers "one moment" and is not reported as ended', async () => {
    await boot();
    const g = await playing();
    await srv.close();
    // hold the rebuild back until we let it go
    const { Hub } = await import('../src/hub.js');
    const real = (Hub.prototype as any).restoreGames;
    let go!: () => void;
    const gate = new Promise<void>((r) => { go = r; });
    (Hub.prototype as any).restoreGames = async function (this: any) { await gate; return real.call(this); };
    try { await boot(); } finally { (Hub.prototype as any).restoreGames = real; }
    expect(srv.hub.stats()).toMatchObject({ games: 1, restoring: 1 });
    const a = await back(g.a);
    expect(a.welcome.activeGames).toEqual([{ gameId: g.gameId, spectating: false, restoring: true }]);
    expect(await a.c.req({ t: 'spectate', gameId: g.gameId })).toMatchObject({ t: 'gameRestoring', gameId: g.gameId });
    for (const m of [{ t: 'game', gameId: g.gameId, version: 1, input: { type: 'concede' } }, { t: 'undo', gameId: g.gameId, action: 'request' }, { t: 'leaveTable', gameId: g.gameId }, { t: 'logout' }]) {
      expect(await a.c.req(m)).toMatchObject({ t: 'error', message: expect.stringMatching(/bringing this game back/) });
    }
    const watcher = await TestClient.login(srv, 'Eve');
    expect((await watcher.req({ t: 'spectate', gameId: g.gameId })).t).toBe('gameRestoring');
    // a name of somebody who is not back yet stays theirs
    expect((await TestClient.login(srv, 'Ben')).name).not.toBe('Ben');
    expect((await a.c.req({ t: 'reportCard', gameId: g.gameId, card: null, note: 'x', seen: null })).t).toBe('cardReported');
    go();
    await srv.hub.restored;
    await a.c.waitFor((m) => m.t === 'gameView');
    expect((await watcher.req({ t: 'spectate', gameId: g.gameId })).t).toBe('ok');
  });
});

describe('a crash', () => {
  const crashed = (kind: string, input?: unknown) => () => sql(`UPDATE live_games SET busy = ?`, JSON.stringify({ kind, input }));

  it('takes back the move it happened in; the second time the game ends', async () => {
    await boot();
    const g = await playing({ rated: true, register: true });
    const n = room(g.gameId).engineGame.inputLog().length;
    const bad = { type: 'concede', player: g.a.userId };
    await restart(crashed('input', bad));
    await srv.hub.restored;
    const a = (await back(g.a)).c;
    const note = await a.waitFor((m) => m.t === 'gameResumed');
    expect(note).toMatchObject({ rewound: true, text: expect.stringMatching(/taken back/) });
    expect(room(g.gameId).engineGame.inputLog()).toHaveLength(n);
    expect(room(g.gameId).rated).toBe(true);
    expect(room(g.gameId).reportState(g.a.userId).undone).toEqual([{ at: n, inputs: [bad] }]);

    await restart(crashed('input', bad));
    const a2 = await back(g.a);
    expect(a2.welcome.activeGames).toEqual([]);
    const ended = await a2.c.req({ t: 'spectate', gameId: g.gameId });
    expect(ended).toMatchObject({ t: 'gameEnded', aborted: true, replay: false, result: { reason: expect.stringMatching(/stopped the server twice/) } });
    // everything played, and the move that did it, stays for a report
    expect(JSON.parse(srv.db.game(g.gameId)!.inputs)).toHaveLength(n + 1);
    expect(srv.db.liveGames()).toEqual([]);
  });

  it('while showing the result of a move takes that move back', async () => {
    await boot();
    const g = await playing();
    const inputs = room(g.gameId).engineGame.inputLog().slice();
    await restart(crashed('view'));
    await srv.hub.restored;
    expect(room(g.gameId).engineGame.inputLog()).toEqual(inputs.slice(0, -1));
    expect(srv.db.liveInputs(g.gameId)).toHaveLength(inputs.length - 1);
  });

  it('ends only the game that caused it', async () => {
    await boot();
    const g = await playing();
    const h = await Promise.all(['Cat', 'Dan'].map((n) => TestClient.login(srv, n)));
    const t = await seatTable(h[0]!, [h[1]!], { rated: false });
    await h[0]!.req({ t: 'startTable', tableId: t });
    const other = (await h[0]!.waitFor((m) => m.t === 'gameStart')).gameId;
    await settle();
    await restart(() => sql(`UPDATE live_games SET busy = '{"kind":"rebuild"}', strikes = 1 WHERE game_id = ?`, g.gameId));
    await srv.hub.restored;
    expect(room(g.gameId)).toBeUndefined();
    expect(room(other).state).toBe('running');
  });

  it('that cannot be blamed on a game does not go on forever', () => {
    const row = { game_id: 'g', state: '{}', tbl: null, busy: null, strikes: 0, resumes: 0, updated_at: 1000 };
    expect(planResume({ ...row, resumes: 2 }, [], 2000, 5000).end).toBeUndefined();
    expect(planResume({ ...row, resumes: 3 }, [], 2000, 5000).end).toBe('Server restarted');
    expect(planResume(row, [], 7000, 5000).end).toBe('Server restarted');
  });
});

describe('an update that plays the game differently', () => {
  it('goes back to the last point where both agree, and the game is no longer rated', async () => {
    await boot();
    const g = await playing({ rated: true, register: true, moves: 5 });
    const inputs = room(g.gameId).engineGame.inputLog().slice();
    const at = inputs.length - 2;
    await restart(() => sql(`UPDATE live_inputs SET digest = 'm:other' WHERE n = ?`, at));
    await srv.hub.restored;
    expect(room(g.gameId).engineGame.inputLog()).toEqual(inputs.slice(0, at));
    expect(srv.db.liveInputs(g.gameId)).toHaveLength(at);
    expect(room(g.gameId).rated).toBe(false);
    const a = (await back(g.a)).c;
    expect(await a.waitFor((m) => m.t === 'gameResumed')).toMatchObject({ rewound: true, text: expect.stringMatching(/update.*no longer rated/) });
    await settle();
    const b = (await back(g.b)).c;
    await settle();
    await answer(lastView(a, g.gameId).pending?.mine ? a : b, g.gameId);
  });

  it('ignores fingerprints that were made another way, and ends a game that differs from the start', async () => {
    await boot();
    const g = await playing();
    const n = room(g.gameId).engineGame.inputLog().length;
    await restart(() => sql(`UPDATE live_inputs SET digest = '99:abc'`));
    await srv.hub.restored;
    expect(room(g.gameId).engineGame.inputLog()).toHaveLength(n);
    await restart(() => sql(`UPDATE live_inputs SET digest = 'm:other' WHERE n = 0`));
    const a = (await back(g.a)).c;
    await srv.hub.restored;
    await settle();
    expect(room(g.gameId)).toBeUndefined();
    expect(await a.req({ t: 'spectate', gameId: g.gameId })).toMatchObject({ t: 'gameEnded', aborted: true });
    expect((await a.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: fixtureDeck() })).t).toBe('table');
  });
});
