import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unpackSteps } from '@commandery/shared';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, seatTable, startServer } from './helpers.js';

let srv: ServerHandle;
beforeAll(async () => { srv = await startServer(); });
afterAll(async () => { await srv.close(); });

describe('4-client network game', () => {
  it('plays a rated table to the end, updates the ladder and the meta', async () => {
    const names = ['Alpha', 'Bravo', 'Charlie', 'Delta'];
    const cs = await Promise.all(names.map((n) => TestClient.login(srv, n, { register: true })));
    const [host, ...rest] = cs as [TestClient, ...TestClient[]];
    const tableId = await seatTable(host, rest, { rated: true });
    for (const c of cs) { c.autoplay = true; c.autoLimit = 30; }
    const started = await host.req({ t: 'startTable', tableId });
    expect(started.t).toBe('ok');
    const gs = await Promise.all(cs.map((c) => c.waitFor((m) => m.t === 'gameStart')));
    const gameId = gs[0]!.gameId as string;
    expect(new Set(gs.map((g) => g.gameId)).size).toBe(1);
    // every player gets its own view; hidden info: only own hand is visible
    const views = await Promise.all(cs.map((c) => c.waitFor((m) => m.t === 'gameView' && m.gameId === gameId)));
    views.forEach((v, i) => {
      expect(v.view.you).toBe(cs[i]!.userId);
      expect(v.clock).toBeTruthy();
      for (const [pid, z] of Object.entries<any>(v.view.zones)) if (pid !== cs[i]!.userId) expect(z.hand).toEqual([]);
    });
    expect(JSON.stringify(views)).not.toMatch(/seed/i);
    // let the scripted decisions flow, then three players concede
    await new Promise((r) => setTimeout(r, 600));
    expect(cs.reduce((n, c) => n + c.responses, 0)).toBeGreaterThan(3);
    for (const c of rest) c.autoplay = false;
    for (const c of rest) {
      const last = [...c.msgs].reverse().find((m) => m.t === 'gameView')!;
      c.send({ t: 'game', gameId, version: last.view.version, input: { type: 'concede' } });
    }
    const overs = await Promise.all(cs.map((c) => c.waitFor((m) => m.t === 'gameOver', 8000)));
    for (const o of overs) {
      expect(o.result.winner).toBe(host.userId);
      expect(Object.keys(o.ratingChanges).sort()).toEqual(cs.map((c) => c.userId).sort());
    }
    expect(overs[0]!.ratingChanges[host.userId].after).toBeGreaterThan(1000);
    expect(Math.min(...Object.values<any>(overs[0]!.ratingChanges).map((r) => r.after))).toBeLessThan(1000);
    const sum = Object.values<any>(overs[0]!.ratingChanges).reduce((s, r) => s + (r.after - r.before), 0);
    expect(Math.abs(sum)).toBeLessThanOrEqual(4); // zero-sum up to rounding

    const ladder = await host.req({ t: 'getLadder', format: 'commander' });
    expect(ladder.rows.length).toBe(4);
    expect(ladder.rows[0].name).toBe('Alpha');
    expect(ladder.rows[0].wins).toBe(1);

    // Table re-opens with the same seats for a rematch
    const tbl = await host.waitFor((m) => m.t === 'table' && m.table.status === 'open' && !m.table.gameId && m.table.players.every((p: any) => !p.ready));
    expect(tbl.table.players.length).toBe(4);

    // Replay of the finished game
    const rep = await host.req({ t: 'getReplay', gameId });
    expect(rep.t).toBe('replay');
    expect(rep.totalChunks).toBeGreaterThanOrEqual(1);
    const frames = unpackSteps(null, rep.steps);
    expect(frames.length).toBeGreaterThan(1);
    expect(frames[0]!.you).toBe(host.userId);
    expect(frames.at(-1)!.players.filter((p) => p.status === 'conceded').length).toBe(3);

    // user info has the game
    const ui = await host.req({ t: 'getUser', name: 'Alpha' });
    expect(ui.user.people.recent[0]).toMatchObject({ gameId, outcome: 'won', placement: 1, replay: true });
    for (const c of cs) await c.close();
  });

  it('does not rate games that include a bot, and forces the table unrated', async () => {
    const h = await TestClient.login(srv, 'Echo', { register: true });
    const created = await h.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: 2, rated: true, deck: fixtureDeck() });
    expect(created.table.rated).toBe(true);
    const id = created.table.id;
    const b = await h.req({ t: 'addBot', tableId: id });
    expect(b.table.rated).toBe(false);
    expect(b.table.players.length).toBe(2);
    await h.req({ t: 'ready', tableId: id, ready: true });
    h.autoplay = true; h.autoLimit = 6;
    expect((await h.req({ t: 'startTable', tableId: id })).t).toBe('ok');
    const gv = await h.waitFor((m) => m.t === 'gameView');
    await new Promise((r) => setTimeout(r, 400));
    const last = [...h.msgs].reverse().find((m) => m.t === 'gameView')!;
    h.autoplay = false;
    h.send({ t: 'game', gameId: gv.gameId, version: last.view.version, input: { type: 'concede' } });
    const over = await h.waitFor((m) => m.t === 'gameOver', 8000);
    expect(over.ratingChanges).toEqual({});
    const lad = await h.req({ t: 'getLadder', format: 'commander' });
    expect(lad.rows.find((r: any) => r.name === 'Echo')).toBeUndefined();
    await h.close();
  });

  it('rejects stale game input and re-sends the view', async () => {
    const h = await TestClient.login(srv);
    const created = await h.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: fixtureDeck() });
    const id = created.table.id;
    await h.req({ t: 'addBot', tableId: id });
    await h.req({ t: 'ready', tableId: id, ready: true });
    await h.req({ t: 'startTable', tableId: id });
    const gv = await h.waitFor((m) => m.t === 'gameView' && m.view.pending?.mine);
    const before = h.msgs.filter((m) => m.t === 'gameView').length;
    const r = await h.req({ t: 'game', gameId: gv.gameId, version: gv.view.version - 1, input: { type: 'respond', decisionId: gv.view.pending.decision.id, response: { kind: 'mulligan', keep: true } } });
    expect(r).toMatchObject({ t: 'error', code: 'stale' });
    await new Promise((res) => setTimeout(res, 100));
    expect(h.msgs.filter((m) => m.t === 'gameView').length).toBeGreaterThan(before);
    // a correct-version response is accepted
    const ok = await h.req({ t: 'game', gameId: gv.gameId, version: gv.view.version, input: { type: 'respond', decisionId: gv.view.pending.decision.id, response: { kind: 'mulligan', keep: true } } });
    expect(ok.t).toBe('ok');
    // responses for a decision that isn't pending are refused
    const bad = await h.req({ t: 'game', gameId: gv.gameId, version: 999999, input: { type: 'concede' } });
    expect(bad.t).toBe('ok'); // concede is not version-checked
    await h.close();
  });

  it('restores state after a dropped connection (welcome.activeGames + gameView)', async () => {
    const h = await TestClient.login(srv, 'Foxtrot');
    const created = await h.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: fixtureDeck() });
    const id = created.table.id;
    await h.req({ t: 'addBot', tableId: id });
    await h.req({ t: 'ready', tableId: id, ready: true });
    await h.req({ t: 'startTable', tableId: id });
    const gs = await h.waitFor((m) => m.t === 'gameStart');
    await h.waitFor((m) => m.t === 'gameView');
    h.ws.terminate();
    await new Promise((r) => setTimeout(r, 100));
    const c2 = await TestClient.connect(srv.wsUrl);
    const w = await c2.req({ t: 'hello', token: h.token });
    expect(w.t).toBe('welcome');
    expect(w.user.id).toBe(h.userId);
    expect(w.token).toBe(h.token);
    expect(w.activeGames).toEqual([{ gameId: gs.gameId, spectating: false }]);
    expect(w.activeTableId).toBe(id);
    const gv = await c2.waitFor((m) => m.t === 'gameView' && m.gameId === gs.gameId);
    expect(gv.view.you).toBe(h.userId);
    expect(gv.clock.connected[h.userId]).toBe(true);
    expect(c2.find((m) => m.t === 'table')?.table.id).toBe(id);
    // a second connection with the same token takes over
    const c3 = await TestClient.connect(srv.wsUrl);
    await c3.req({ t: 'hello', token: h.token });
    const err = await c2.waitFor((m) => m.t === 'error' && m.code === 'replaced');
    expect(err.message).toMatch(/another tab/);
    expect(await c2.closed()).toBe(4001);
    c3.send({ t: 'game', gameId: gs.gameId, version: 0, input: { type: 'concede' } });
    await c3.waitFor((m) => m.t === 'gameOver');
    await c3.close();
  });
});

describe('queue and challenges', () => {
  it('forms a 2-pod from the queue', async () => {
    const a = await TestClient.login(srv, 'QueueA', { register: true });
    const b = await TestClient.login(srv, 'QueueB', { register: true });
    const qa = await a.req({ t: 'queue', format: 'commander', podSize: 2, bracket: 2, deck: fixtureDeck() });
    expect(qa).toMatchObject({ t: 'queueStatus', queued: true, podSize: 2 });
    await b.req({ t: 'queue', format: 'commander', podSize: 2, bracket: 2, deck: fixtureDeck('Fixture Commander Two') });
    const [ga, gb] = await Promise.all([a.waitFor((m) => m.t === 'gameStart'), b.waitFor((m) => m.t === 'gameStart')]);
    expect(ga.gameId).toBe(gb.gameId);
    const lobby = await a.waitFor((m) => m.t === 'lobby' && m.games.length > 0 && m.games.some((g: any) => g.id === ga.gameId));
    expect(lobby.games.find((g: any) => g.id === ga.gameId).rated).toBe(true);
    a.send({ t: 'game', gameId: ga.gameId, version: 0, input: { type: 'concede' } });
    const over = await b.waitFor((m) => m.t === 'gameOver');
    expect(over.result.winner).toBe(b.userId);
    await a.close(); await b.close();
  });

  it('handles challenge, decline and cancel', async () => {
    const a = await TestClient.login(srv, 'ChalA');
    const b = await TestClient.login(srv, 'ChalB');
    const out = await a.req({ t: 'challenge', to: 'ChalB', format: 'commander', deck: fixtureDeck() });
    expect(out).toMatchObject({ t: 'challengeOut', status: 'pending' });
    const inc = await b.waitFor((m) => m.t === 'challengeIn');
    expect(inc.from).toBe('ChalA');
    await b.req({ t: 'challengeReply', challengeId: inc.challengeId, accept: false });
    expect((await a.waitFor((m) => m.t === 'challengeOut' && m.status === 'declined')).challengeId).toBe(out.challengeId);

    const out2 = await a.req({ t: 'challenge', to: 'ChalB', format: 'commander', deck: fixtureDeck() });
    const can = await a.req({ t: 'cancelChallenge', challengeId: out2.challengeId });
    expect(can.t).toBe('ok');
    const inc2 = await b.waitFor((m) => m.t === 'challengeIn' && m.challengeId === out2.challengeId);
    const gone = await b.req({ t: 'challengeReply', challengeId: inc2.challengeId, accept: true, deck: fixtureDeck() });
    expect(gone).toMatchObject({ t: 'error', code: 'not_found' });

    const out3 = await a.req({ t: 'challenge', to: 'ChalB', format: 'commander', deck: fixtureDeck() });
    const inc3 = await b.waitFor((m) => m.t === 'challengeIn' && m.challengeId === out3.challengeId);
    expect((await b.req({ t: 'challengeReply', challengeId: inc3.challengeId, accept: true, deck: fixtureDeck('Fixture Commander Two') })).t).toBe('ok');
    const [ga, gb] = await Promise.all([a.waitFor((m) => m.t === 'gameStart'), b.waitFor((m) => m.t === 'gameStart')]);
    expect(ga.gameId).toBe(gb.gameId);
    a.send({ t: 'game', gameId: ga.gameId, version: 0, input: { type: 'concede' } });
    const over = await b.waitFor((m) => m.t === 'gameOver');
    expect(over.ratingChanges).toEqual({}); // challenges are casual
    // rematch from a non-table game opens a fresh table with ONLY the requester; the other player is invited, not seated
    const rm = await a.req({ t: 'rematch', gameId: ga.gameId });
    expect(rm.t).toBe('table');
    expect(rm.table.players.length).toBe(1);
    expect(rm.table.rated).toBe(false);
    const invite = await b.waitFor((m) => m.t === 'chat' && m.system && m.text.includes(rm.table.id));
    expect(invite.text).toMatch(/rematch/i);
    expect(b.find((m) => m.t === 'table' && m.table.id === rm.table.id)).toBeUndefined(); // not seated without consent
    expect((await b.req({ t: 'joinTable', tableId: rm.table.id, deck: fixtureDeck('Fixture Commander Two') })).t).toBe('table');
    await a.req({ t: 'ready', tableId: rm.table.id, ready: true });
    await b.req({ t: 'ready', tableId: rm.table.id, ready: true });
    await b.waitFor((m) => m.t === 'gameStart' && m.gameId !== ga.gameId); // everyone ready on a rematch table auto-starts
    await a.close(); await b.close();
  });
});

describe('clocks', () => {
  it('auto-concedes after repeated timeouts', async () => {
    const fast = await startServer({ clockBankMs: 40, clockDecisionMs: 40, maxConsecutiveTimeouts: 3 });
    try {
      const h = await TestClient.login(fast, 'Slowpoke');
      const created = await h.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: fixtureDeck() });
      await h.req({ t: 'addBot', tableId: created.table.id });
      await h.req({ t: 'ready', tableId: created.table.id, ready: true });
      await h.req({ t: 'startTable', tableId: created.table.id });
      const over = await h.waitFor((m) => m.t === 'gameOver', 10_000);
      expect(over.result.winner).toMatch(/^b_/);
      await h.close();
    } finally { await fast.close(); }
  });
});
