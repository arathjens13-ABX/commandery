// Independent review: server-level hidden-information, authorization and malformed-input probes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, seatTable, startServer, type Msg } from './helpers.js';
import { preconToDeck } from '../src/cards/store.js';
import { createServer } from '../src/server.js';
import { silentLogger } from '../src/util.js';
import { unpackSteps } from '@commandery/shared';

// ------------------------------------------------------------------------------------------------ mock-engine server
let srv: ServerHandle;
beforeAll(async () => { srv = await startServer({ wsBurst: 100000, wsPerSec: 100000 }); });
afterAll(async () => { await srv.close(); });

describe('authorization', () => {
  it('only the host can kick / start / add bots; outsiders cannot touch a table, chat in it, or send game input', async () => {
    const host = await TestClient.login(srv, 'Hosty');
    const guest = await TestClient.login(srv, 'Guesty');
    const outsider = await TestClient.login(srv, 'Outy');
    const created = await host.req({ t: 'createTable', format: 'commander', maxPlayers: 3, bracket: null, rated: false, deck: fixtureDeck() });
    const id = created.table.id as string;
    expect((await guest.req({ t: 'joinTable', tableId: id, deck: fixtureDeck('Fixture Commander Two') })).t).toBe('table');
    for (const m of [
      { t: 'kick', tableId: id, userId: host.userId }, { t: 'startTable', tableId: id }, { t: 'addBot', tableId: id },
    ]) expect((await guest.req(m)).code, JSON.stringify(m)).toBe('illegal');
    for (const m of [
      { t: 'kick', tableId: id, userId: guest.userId }, { t: 'startTable', tableId: id }, { t: 'addBot', tableId: id }, { t: 'ready', tableId: id, ready: true },
      { t: 'setDeck', tableId: id, deck: fixtureDeck() }, { t: 'leaveTable', tableId: id },
    ]) expect((await outsider.req(m)).code, JSON.stringify(m)).toBe('illegal');
    expect((await outsider.req({ t: 'chat', room: `table:${id}`, text: 'hi' })).code).toBe('illegal');
    expect((await outsider.req({ t: 'game', gameId: 'gnope', version: 1, input: { type: 'concede' } })).code).toBe('not_found');
    for (const c of [host, guest, outsider]) await c.close();
  });

  it('password tables reject wrong / missing passwords; password games cannot be spectated; non-players cannot use game chat or send input', async () => {
    const host = await TestClient.login(srv, 'PwHost');
    const guest = await TestClient.login(srv, 'PwGuest');
    const spy = await TestClient.login(srv, 'PwSpy');
    const created = await host.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, password: 'hunter2', deck: fixtureDeck() });
    const id = created.table.id as string;
    expect((await spy.req({ t: 'joinTable', tableId: id, deck: fixtureDeck() })).code).toBe('auth');
    expect((await spy.req({ t: 'joinTable', tableId: id, deck: fixtureDeck(), password: 'nope' })).code).toBe('auth');
    expect((await spy.req({ t: 'joinTable', tableId: id, deck: fixtureDeck(), password: { $ne: 1 } })).code).toBe('auth');
    expect((await guest.req({ t: 'joinTable', tableId: id, deck: fixtureDeck('Fixture Commander Two'), password: 'hunter2' })).t).toBe('table');
    for (const c of [host, guest]) await c.req({ t: 'ready', tableId: id, ready: true });
    expect((await host.req({ t: 'startTable', tableId: id })).t).toBe('ok');
    const gameId = (await host.waitFor((m) => m.t === 'gameStart')).gameId as string;
    const view = await host.waitFor((m) => m.t === 'gameView');
    expect((await spy.req({ t: 'spectate', gameId })).code).toBe('illegal');
    expect((await spy.req({ t: 'chat', room: `game:${gameId}`, text: 'x' })).code).toBe('illegal');
    expect((await spy.req({ t: 'chat', room: `spectate:${gameId}`, text: 'x' })).code).toBe('illegal');
    expect((await spy.req({ t: 'game', gameId, version: view.view.version, input: { type: 'concede' } })).message).toMatch(/not a player/i);
    expect((await spy.req({ t: 'getReplay', gameId })).code).toBe('not_found'); // running game: no replay
    expect((await spy.req({ t: 'rematch', gameId })).code).toBe('not_found');
    // the lobby never lists the private game for spectating
    const lobby = (await spy.waitFor((m) => m.t === 'lobby', 3000, true));
    expect(lobby.games.some((g: Msg) => g.id === gameId)).toBe(false);
    for (const c of [host, guest, spy]) await c.close();
  });
});

describe('malformed ClientMsg fuzz', () => {
  it('never produces an internal error, a crash or a dropped connection', async () => {
    const c = await TestClient.login(srv, 'Fuzzy');
    const junk: unknown[] = [null, undefined, 1, -1, 1e999, 'x', '', 'x'.repeat(5000), [], {}, true, { $ne: 1 }, ['a'], '__proto__', { __proto__: { t: 'x' } }];
    const types = ['register', 'login', 'logout', 'chat', 'pm', 'validateDeck', 'createTable', 'joinTable', 'setDeck', 'ready', 'leaveTable', 'kick', 'addBot', 'startTable', 'queue', 'unqueue',
      'challenge', 'challengeReply', 'cancelChallenge', 'rematch', 'game', 'spectate', 'unspectate', 'getReplay', 'myGames', 'getLadder', 'getMeta', 'getUser', 'hello', 'ping', 'bogus', '__proto__', 'constructor'];
    const fields = ['name', 'password', 'room', 'text', 'to', 'deck', 'format', 'title', 'maxPlayers', 'bracket', 'rated', 'tableId', 'userId', 'preconId', 'podSize', 'challengeId', 'accept', 'gameId', 'input', 'version', 'period', 'token'];
    const internal: string[] = [];
    let sent = 0;
    for (const t of types) {
      for (const f of fields) {
        for (const j of junk) {
          if (j === undefined) continue;
          const rid = ++sent;
          c.send({ t, rid, [f]: j });
          if (sent % 50 === 0) await new Promise((r) => setTimeout(r, 5));
        }
      }
      // structurally-nested junk
      for (const input of [{ type: 'respond' }, { type: 'respond', decisionId: 'x', response: null }, { type: 'manual', op: null }, { type: 'setStops', stops: null }, { type: 'setStops', stops: { myTurn: 5 } }, { type: 'respond', decisionId: 1, response: { kind: 'attackers' } }, { type: 'manual', op: { op: 'life', player: 'x', delta: 'y' } }, { type: 'nope' }, 5, 'x', null]) c.send({ t: 'game', gameId: 'gx', version: 1, input, rid: ++sent });
      c.send({ t: 'createTable', rid: ++sent, format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: { name: {}, format: 'commander', commanders: [{}], cards: [null] } });
      c.send({ t: 'createTable', rid: ++sent, format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: { name: 'x', format: 'commander', commanders: ['Fixture Commander'], cards: [{ name: 'Wastes', count: 1e9 }, { name: 5, count: 1 }] } });
    }
    await new Promise((r) => setTimeout(r, 1500));
    for (const m of c.msgs) if (m.t === 'error' && m.code === 'internal') internal.push(m.message);
    expect(internal).toEqual([]);
    expect(c.ws.readyState).toBe(1);
    (c as unknown as { rid: number }).rid = 10_000_000;
    const pong = await c.req({ t: 'ping' });
    expect(pong, JSON.stringify(pong)).toMatchObject({ t: 'pong' });
    await c.close();
  }, 60_000);
});

describe('http', () => {
  it('does not allow path traversal out of the web dist, nor expose server-only files', async () => {
    for (const p of ['/../../../package.json', '/%2e%2e/%2e%2e/package.json', '/..%2f..%2fpackage.json', '/assets/../../../../etc/passwd', '/%5c..%5c..%5cpackage.json', '/data/cards.full.json', '/cards.full.json', '/commandery.db', '/data/../data/commandery.db']) {
      const r = await fetch(`${srv.url}${p}`, { redirect: 'manual' });
      const body = await r.text();
      expect(body, p).not.toMatch(/"workspaces"|root:|SQLite format|"scripts"/);
    }
    const r = await fetch(`${srv.url}/health`);
    const h = await r.json() as Record<string, unknown>;
    expect(JSON.stringify(h)).not.toMatch(/seed|token|password/i);
  });
});

// ----------------------------------------------------------------------------------------- real engine over WebSocket
describe('real engine over the wire', () => {
  it('delivers redacted views only, never a seed; replays only for finished games and only as spectator views', async () => {
    const real = await createServer(
      { port: 0, host: '127.0.0.1', dbPath: ':memory:', dev: true, botMinMs: 0, botMaxMs: 0, heartbeatMs: 60_000, authPerIpPerMin: 100_000, guestsPerIpPerHour: 100_000, replayCooldownMs: 0, wsBurst: 100000, wsPerSec: 100000 },
      silentLogger,
      { ...process.env, ENGINE: 'auto' },
    );
    try {
      expect(real.adapter.name).toBe('real');
      const precons = real.store.botPrecons();
      expect(precons.length).toBeGreaterThan(1);
      const deckA = preconToDeck(precons[0]!, 'commander');
      const deckB = preconToDeck(precons[1]!, 'commander');
      const a = await TestClient.login(real, 'RealA');
      const b = await TestClient.login(real, 'RealB');
      const spec = await TestClient.login(real, 'RealSpec');
      const t = await a.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: deckA });
      expect(t.t, JSON.stringify(t)).toBe('table');
      const id = t.table.id as string;
      expect((await b.req({ t: 'joinTable', tableId: id, deck: deckB })).t).toBe('table');
      for (const c of [a, b]) await c.req({ t: 'ready', tableId: id, ready: true });
      expect((await a.req({ t: 'startTable', tableId: id })).t).toBe('ok');
      const gameId = (await a.waitFor((m) => m.t === 'gameStart')).gameId as string;
      const room = real.hub.roomById(gameId)!;
      expect((await spec.req({ t: 'spectate', gameId })).t).toBe('ok');
      expect((await a.req({ t: 'getReplay', gameId })).code).toBe('not_found');

      // Malformed game input must be answered with an error, not abort the (possibly rated) game.
      for (const input of [{ type: 'setStops', stops: { myTurn: 5, opponentsTurn: 5 } }, { type: 'setStops', stops: {} }, { type: 'manual', op: { op: 'reveal', cards: 'x', to: null } }, { type: 'respond', decisionId: room.engineGame.pending()!.decision.id, response: { kind: 'attackers' } }]) {
        const r = await a.req({ t: 'game', gameId, version: room.engineGame.version(), input });
        expect(r.t, JSON.stringify(input)).toBe('error');
        expect(r.code, JSON.stringify(input)).not.toBe('internal');
        expect(room.state).toBe('running');
      }
      // Drive both players through the wire for a while, with the engine's own bot as the "human".
      const idOf: Record<string, string> = { [a.userId]: a.userId, [b.userId]: b.userId };
      for (let i = 0; i < 400 && room.state === 'running'; i++) {
        const p = room.engineGame.pending();
        if (!p) break;
        const c = p.player === a.userId ? a : b;
        const resp = real.adapter.botRespond(room.engineGame, p.player);
        const r = await c.req({ t: 'game', gameId, version: room.engineGame.version(), input: { type: 'respond', decisionId: p.decision.id, response: resp } });
        if (r.t === 'error' && r.code !== 'stale') {
          // fall back to the default so the loop keeps moving
          room.engineGame.timeoutDefault();
        }
      }
      await new Promise((r) => setTimeout(r, 100));
      for (const [c, you] of [[a, a.userId], [b, b.userId], [spec, null]] as const) {
        const views = c.all((m) => m.t === 'gameView');
        expect(views.length).toBeGreaterThan(1);
        const raw = JSON.stringify(c.msgs);
        expect(raw).not.toMatch(/"seed"|"rng"|rngState/i);
        for (const v of views) {
          expect(v.view.you).toBe(you);
          for (const [pid, z] of Object.entries<any>(v.view.zones)) {
            // An opponent's hand ids may only appear while the engine deliberately exposes them: an open reveal window
            // (lasts until the next step; this made the test flaky when a random game happened to reveal a card), or the
            // viewer's own pending choice offering those very cards. Anything else is a leak.
            if (pid !== you) {
              const pend = v.view.pending?.mine ? v.view.pending.decision : null;
              const offered = new Set<string>([...(pend?.from ?? []), ...(pend?.cards ?? [])]);
              const leaked = z.hand.filter((id: string) => !(v.view.revealed ?? []).some((r: any) => r.cards.includes(id)) && !offered.has(id));
              expect(leaked, `${you} sees ${pid}'s hand ids`).toEqual([]);
            }
            expect(z.library).toBeUndefined();
          }
        }
        // the last view the client got must be exactly the engine's view for that viewer (the server adds nothing)
        const last = views[views.length - 1]!;
        if (last.view.version === room.engineGame.version()) expect(last.view).toEqual(JSON.parse(JSON.stringify(room.engineGame.view(you))));
      }
      // spectator never receives a player's decision payload
      for (const v of spec.all((m) => m.t === 'gameView')) expect(v.view.pending === null || v.view.pending.mine === false).toBe(true);

      // finish: b concedes -> replay becomes available, as spectator frames for a spectator
      const last = [...b.msgs].reverse().find((m) => m.t === 'gameView')!;
      b.send({ t: 'game', gameId, version: room.engineGame.version(), input: { type: 'concede' } });
      void last;
      await a.waitFor((m) => m.t === 'gameOver', 8000);
      const rep = await spec.req({ t: 'getReplay', gameId }, 20_000);
      expect(rep.t, JSON.stringify(rep).slice(0, 200)).toBe('replay');
      const allFrames: any[] = [];
      for (const m of spec.all((x) => x.t === 'replay')) allFrames.push(...unpackSteps(allFrames.at(-1) ?? null, m.steps));
      expect(allFrames.length).toBeGreaterThan(0);
      expect(JSON.stringify(allFrames)).not.toMatch(/"seed"|"rng"/i);
      for (const f of allFrames) {
        expect(f.you).toBeNull();
        // only cards in an open public reveal window may show up in a hand (see the live-view check above)
        for (const z of Object.values<any>(f.zones)) expect(z.hand.filter((id: string) => !(f.revealed ?? []).some((r: any) => r.to === 'all' && r.cards.includes(id)))).toEqual([]);
      }
      // the players get their own seat's view: their own hand and nobody else's; with hideHands exactly what a spectator gets
      const framesOf = async (c: TestClient, hideHands?: boolean) => {
        const before = c.all((x) => x.t === 'replay').length;
        const first = await c.req({ t: 'getReplay', gameId, ...(hideHands ? { hideHands } : {}) }, 20_000);
        await expect.poll(() => c.all((x) => x.t === 'replay').length, { timeout: 20_000 }).toBe(before + first.totalChunks);
        return unpackSteps(null, c.all((x) => x.t === 'replay').slice(before).flatMap((m) => m.steps));
      };
      for (const [c, other] of [[a, b.userId], [b, a.userId]] as const) {
        const own = await framesOf(c);
        expect(own.length).toBe(allFrames.length);
        expect(own.some((f) => f.zones[c.userId]!.hand.length > 0)).toBe(true);
        expect(JSON.stringify(own)).not.toMatch(/"seed"|"rng"/i);
        for (const f of own) {
          expect(f.you).toBe(c.userId);
          const pend = f.pending?.mine ? (f.pending.decision as any) : null;
          const offered = new Set<string>([...(pend?.from ?? []), ...(pend?.cards ?? [])]);
          expect(f.zones[other]!.hand.filter((id) => !(f.revealed ?? []).some((r) => r.cards.includes(id)) && !offered.has(id))).toEqual([]);
        }
        expect(await framesOf(c, true)).toEqual(allFrames);
      }
      void idOf;
      for (const c of [a, b, spec]) await c.close();
    } finally { await real.close(); }
  }, 120_000);
});
