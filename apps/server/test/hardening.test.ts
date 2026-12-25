// Review hardening: login/IP throttling, guest caps + cleanup, setStops spam, replay limits, TRUST_PROXY, explicit dev mode,
// consent-based rematch invitations, generic abort messages.
import { afterEach, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { originAllowed } from '../src/server.js';
import { loadConfig, parseTrustProxy } from '../src/config.js';
import { clientIp } from '../src/ip.js';
import { TestClient, fixtureDeck, seatTable, startServer } from './helpers.js';

const servers: ServerHandle[] = [];
const boot = async (over: Parameters<typeof startServer>[0] = {}) => { const s = await startServer(over); servers.push(s); return s; };
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => s.close())); });

const from = (srv: ServerHandle, ip: string) => TestClient.connect(srv.wsUrl, { 'x-forwarded-for': ip });
async function hello(c: TestClient, name?: string) { const w = await c.req({ t: 'hello', name }); return w; }

describe('login throttling (name, ip) + per-IP scrypt budget', () => {
  it('one IP failing 5 times cannot lock the victim out from another IP; success resets the counter', async () => {
    const srv = await boot({ trustProxy: 1 });
    const v = await from(srv, '10.0.0.1'); await hello(v, 'Victim');
    expect((await v.req({ t: 'register', name: 'Victim', password: 'correct-horse' })).t).toBe('welcome');
    const atk = await from(srv, '10.0.0.2'); await hello(atk);
    for (let i = 0; i < 5; i++) expect((await atk.req({ t: 'login', name: 'Victim', password: 'nope-nope' })).code).toBe('auth');
    expect((await atk.req({ t: 'login', name: 'Victim', password: 'nope-nope' })).code).toBe('rate_limited');
    expect((await atk.req({ t: 'login', name: 'Victim', password: 'correct-horse' })).code).toBe('rate_limited'); // locked for that (name, IP) only
    const real = await from(srv, '10.0.0.3'); await hello(real);
    expect((await real.req({ t: 'login', name: 'Victim', password: 'correct-horse' })).t).toBe('welcome');
    // failures then success on the same (name, IP) reset the counter
    const u = await from(srv, '10.0.0.4'); await hello(u);
    for (let i = 0; i < 4; i++) await u.req({ t: 'login', name: 'Victim', password: 'bad-bad' });
    expect((await u.req({ t: 'login', name: 'Victim', password: 'correct-horse' })).t).toBe('welcome');
    await u.req({ t: 'logout' });
    for (let i = 0; i < 4; i++) expect((await u.req({ t: 'login', name: 'Victim', password: 'bad-bad' })).code).toBe('auth');
    for (const c of [v, atk, real, u]) await c.close();
  });

  it('caps scrypt-costing operations per IP (login, register, table password join) regardless of name', async () => {
    const srv = await boot({ trustProxy: 1, authPerIpPerMin: 3 });
    const a = await from(srv, '10.1.0.1'); await hello(a);
    for (const n of ['One', 'Two', 'Three']) expect((await a.req({ t: 'login', name: n, password: 'whatever' })).code).toBe('auth');
    expect((await a.req({ t: 'login', name: 'Four', password: 'whatever' })).code).toBe('rate_limited');
    expect((await a.req({ t: 'register', name: 'Fresh', password: 'secret-pass' })).code).toBe('rate_limited');
    const host = await from(srv, '10.1.0.2'); await hello(host, 'PwHost');
    const t = await host.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: fixtureDeck(), password: 'tbl' });
    expect(t.t).toBe('table');
    const other = await from(srv, '10.1.0.3'); await hello(other);
    for (let i = 0; i < 2; i++) expect((await other.req({ t: 'joinTable', tableId: t.table.id, password: 'bad', deck: fixtureDeck() })).code).toBe('auth');
    expect((await other.req({ t: 'joinTable', tableId: t.table.id, password: 'bad', deck: fixtureDeck() })).code).toBe('auth'); // 3rd allowed
    expect((await other.req({ t: 'joinTable', tableId: t.table.id, password: 'tbl', deck: fixtureDeck() })).code).toBe('rate_limited');
    for (const c of [a, host, other]) await c.close();
  });
});

describe('guest creation cap and cleanup', () => {
  it('limits new guest sessions per IP; token resumes and other IPs are unaffected', async () => {
    const srv = await boot({ trustProxy: 1, guestsPerIpPerHour: 3 });
    let token = '';
    for (let i = 0; i < 3; i++) { const c = await from(srv, '10.2.0.1'); const w = await hello(c); token = w.token; await c.close(); }
    const over = await from(srv, '10.2.0.1');
    const limited = await over.req({ t: 'hello' });
    expect(limited.code).toBe('rate_limited');
    expect(limited.retryAfterMs).toBeGreaterThan(0);
    expect(limited.retryAfterMs).toBeLessThanOrEqual(3600_000);
    expect(limited.message).toMatch(/try again in \d+ (minute|second)/i);
    expect(await over.closed()).toBe(4429);
    const resume = await from(srv, '10.2.0.1');
    expect((await resume.req({ t: 'hello', token })).t).toBe('welcome'); // existing sessions still resume
    const other = await from(srv, '10.2.0.9');
    expect((await other.req({ t: 'hello' })).t).toBe('welcome');
    await resume.close(); await other.close();
  });

  it('a guest token is reusable any number of times (reloads, new tabs) without spending the guest budget; the default budget is 60/hour', async () => {
    const srv = await boot({ trustProxy: 1, guestsPerIpPerHour: 2 });
    const first = await from(srv, '10.3.0.1');
    const w = await hello(first);
    const ids = new Set<string>([w.user.id]);
    for (let i = 0; i < 8; i++) { // reload / second tab: the newest connection takes over the same guest
      const c = await from(srv, '10.3.0.1');
      const r = await c.req({ t: 'hello', token: w.token });
      expect(r.t).toBe('welcome');
      ids.add(r.user.id);
      await c.close();
    }
    expect(ids.size).toBe(1);
    const fresh = await from(srv, '10.3.0.1');
    expect((await fresh.req({ t: 'hello' })).t).toBe('welcome'); // second (and last) new guest of the hour: the 8 resumes cost nothing
    await first.close(); await fresh.close();
    const { loadConfig } = await import('../src/config.js');
    expect(loadConfig({}).guestsPerIpPerHour).toBe(60);
  });

  it('cleanup removes expired sessions and old guests without games, keeping registered users and guests with games', () => {
    return boot().then((srv) => {
      const db = srv.db;
      const day = 24 * 3600_000, now = Date.now();
      for (const [id, reg] of [['u_oldguest', false], ['u_oldplayed', false], ['u_oldreg', true], ['u_newguest', false]] as const) db.insertUser({ id, name: id, registered: reg });
      db.raw.prepare('UPDATE users SET last_seen=? WHERE id IN (?,?,?)').run(now - 40 * day, 'u_oldguest', 'u_oldplayed', 'u_oldreg');
      db.insertGamePlayer('g1', 'u_oldplayed', 1, 2, [], 'commander', { won: true, bots: 0, private: false });
      db.insertSession('expired', 'u_oldguest', now - 1000);
      db.insertSession('live', 'u_newguest', now + day);
      const r = srv.hub.runCleanup();
      expect(r).toEqual({ sessions: 1, guests: 1 });
      expect(db.userById('u_oldguest')).toBeUndefined();
      for (const id of ['u_oldplayed', 'u_oldreg', 'u_newguest']) expect(db.userById(id)).toBeDefined();
      expect(db.sessionUser('live')).toBeDefined();
      expect(db.sessionUser('expired')).toBeUndefined();
    });
  });
});

async function startGame(srv: ServerHandle, opts: { password?: string } = {}) {
  const a = await TestClient.login(srv, 'Aa'), b = await TestClient.login(srv, 'Bb');
  let id: string;
  if (opts.password) {
    const created = await a.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: fixtureDeck(), password: opts.password });
    id = created.table.id;
    await b.req({ t: 'joinTable', tableId: id, password: opts.password, deck: fixtureDeck('Fixture Commander Two') });
    await a.req({ t: 'ready', tableId: id, ready: true }); await b.req({ t: 'ready', tableId: id, ready: true });
  } else id = await seatTable(a, [b], { rated: false });
  await a.req({ t: 'startTable', tableId: id });
  const start = await a.waitFor((m) => m.t === 'gameStart');
  return { a, b, gameId: start.gameId as string };
}
const gameOf = (srv: ServerHandle, id: string) => (srv.hub.roomById(id) as unknown as { game: { inputLog(): unknown[]; version(): number } }).game;

describe('setStops spam', () => {
  it('ignores unchanged stops (no input-log append, no version bump) and rate-limits changes', async () => {
    const srv = await boot();
    const { a, b, gameId } = await startGame(srv);
    const stops = (n: number) => ({ myTurn: ['main1'].slice(0, n), opponentsTurn: [] as string[] });
    const g = gameOf(srv, gameId);
    expect((await a.req({ t: 'game', gameId, version: 0, input: { type: 'setStops', stops: stops(1) } })).t).toBe('ok');
    const n = g.inputLog().length, v = g.version();
    for (let i = 0; i < 5; i++) expect((await a.req({ t: 'game', gameId, version: 0, input: { type: 'setStops', stops: stops(1) } })).t).toBe('ok');
    expect(g.inputLog().length).toBe(n);
    expect(g.version()).toBe(v);
    const limited = await a.req({ t: 'game', gameId, version: 0, input: { type: 'setStops', stops: stops(0) } });
    expect(limited).toMatchObject({ t: 'error', code: 'rate_limited' });
    expect(g.inputLog().length).toBe(n);
    // another player is limited independently
    expect((await b.req({ t: 'game', gameId, version: 0, input: { type: 'setStops', stops: stops(1) } })).t).toBe('ok');
    await a.close(); await b.close();
  });
});

describe('getReplay limits', () => {
  async function finished(srv: ServerHandle, opts: { password?: string } = {}) {
    const { a, b, gameId } = await startGame(srv, opts);
    a.send({ t: 'game', gameId, version: 0, input: { type: 'concede' } });
    await b.waitFor((m) => m.t === 'gameOver');
    return { a, b, gameId };
  }
  it('has a per-connection cooldown', async () => {
    const srv = await boot({ replayCooldownMs: 10_000 });
    const { a, b, gameId } = await finished(srv);
    expect((await a.req({ t: 'getReplay', gameId }, 10_000)).t).toBe('replay');
    expect(await a.req({ t: 'getReplay', gameId })).toMatchObject({ t: 'error', code: 'rate_limited' });
    expect((await b.req({ t: 'getReplay', gameId }, 10_000)).t).toBe('replay'); // other connection unaffected
    await a.close(); await b.close();
  });
  it('caps concurrent re-simulations', async () => {
    const srv = await boot({ replayMaxConcurrent: 0 });
    const { a, b, gameId } = await finished(srv);
    expect(await a.req({ t: 'getReplay', gameId })).toMatchObject({ t: 'error', code: 'rate_limited' });
    await a.close(); await b.close();
  });
  it('refuses replays of password-table games unless the requester was seated', async () => {
    const srv = await boot();
    const { a, b, gameId } = await finished(srv, { password: 'pw' });
    const spy = await TestClient.login(srv, 'Spy');
    expect((await spy.req({ t: 'getReplay', gameId })).code).toBe('not_found');
    expect((await b.req({ t: 'getReplay', gameId }, 10_000)).t).toBe('replay');
    await a.close(); await b.close(); await spy.close();
  });
});

describe('TRUST_PROXY', () => {
  const req = (remote: string, xff?: string) => ({ headers: xff ? { 'x-forwarded-for': xff } : {}, socket: { remoteAddress: remote } }) as any;
  it('parses the env value', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('true')).toBe(1);
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy('10.0.0.1, 10.0.0.2')).toEqual(['10.0.0.1', '10.0.0.2']);
    expect(loadConfig({}).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: 'true' }).trustProxy).toBe(1);
  });
  it('ignores X-Forwarded-For when off, uses the right-most untrusted entry when on', () => {
    expect(clientIp(req('::ffff:5.5.5.5', '1.1.1.1'), { trustProxy: false })).toBe('5.5.5.5');
    expect(clientIp(req('10.0.0.1', '6.6.6.6, 1.2.3.4'), { trustProxy: 1 })).toBe('1.2.3.4'); // spoofed left entry ignored
    expect(clientIp(req('10.0.0.1', '1.2.3.4, 10.0.0.2'), { trustProxy: 2 })).toBe('1.2.3.4');
    expect(clientIp(req('10.0.0.1', '6.6.6.6, 1.2.3.4, 10.0.0.2'), { trustProxy: ['10.0.0.1', '10.0.0.2'] })).toBe('1.2.3.4');
    expect(clientIp(req('10.0.0.1'), { trustProxy: 1 })).toBe('10.0.0.1');
    expect(clientIp(req('10.0.0.1', 'garbage'), { trustProxy: 1 })).toBe('10.0.0.1');
  });
  it('maxConnsPerIp uses the forwarded client IP only when trusted', async () => {
    const off = await boot({ maxConnsPerIp: 1 });
    const c1 = await from(off, '1.1.1.1');
    await expect(from(off, '2.2.2.2')).rejects.toThrow(/503/); // header ignored: same socket IP
    const on = await boot({ maxConnsPerIp: 1, trustProxy: 1 });
    const d1 = await from(on, '1.1.1.1'); const d2 = await from(on, '2.2.2.2');
    await expect(from(on, '1.1.1.1')).rejects.toThrow(/503/);
    for (const c of [c1, d1, d2]) await c.close();
  });
});

describe('explicit dev mode', () => {
  it('is only on for NODE_ENV=development|test; unset and production are strict', () => {
    expect(loadConfig({}).dev).toBe(false);
    expect(loadConfig({ NODE_ENV: 'production' }).dev).toBe(false);
    expect(loadConfig({ NODE_ENV: 'staging' }).dev).toBe(false);
    expect(loadConfig({ NODE_ENV: 'development' }).dev).toBe(true);
    expect(loadConfig({ NODE_ENV: 'test' }).dev).toBe(true);
    expect(originAllowed('http://localhost:5173', 'example.com', loadConfig({}))).toBe(false);
    expect(originAllowed('http://localhost:5173', 'example.com', loadConfig({ NODE_ENV: 'development' }))).toBe(true);
  });
});

describe('rematch consent', () => {
  it('a challenge-game rematch seats only the requester and invites the others', async () => {
    const srv = await boot();
    const a = await TestClient.login(srv, 'RmA'), b = await TestClient.login(srv, 'RmB');
    const out = await a.req({ t: 'challenge', to: 'RmB', format: 'commander', deck: fixtureDeck() });
    const inc = await b.waitFor((m) => m.t === 'challengeIn');
    await b.req({ t: 'challengeReply', challengeId: inc.challengeId, accept: true, deck: fixtureDeck('Fixture Commander Two') });
    void out;
    const gs = await a.waitFor((m) => m.t === 'gameStart');
    a.send({ t: 'game', gameId: gs.gameId, version: 0, input: { type: 'concede' } });
    await b.waitFor((m) => m.t === 'gameOver');
    const rm = await a.req({ t: 'rematch', gameId: gs.gameId });
    expect(rm.table.players.map((p: any) => p.name)).toEqual(['RmA']);
    expect(rm.table.rated).toBe(false);
    await b.waitFor((m) => m.t === 'chat' && m.system && m.text.includes(rm.table.id));
    expect(b.find((m) => m.t === 'table' && m.table?.id === rm.table.id)).toBeUndefined();
    await a.close(); await b.close();
  });
});

describe('abort messages', () => {
  it('never send internal error text to clients', async () => {
    const srv = await boot();
    const { a, b, gameId } = await startGame(srv);
    srv.hub.roomById(gameId)!.abort('engine error: SECRET stack trace at /srv/engine.ts:42');
    const over = await a.waitFor((m) => m.t === 'gameOver');
    await b.waitFor((m) => m.t === 'gameOver');
    const all = JSON.stringify([...a.msgs, ...b.msgs]);
    expect(all).not.toMatch(/SECRET|engine\.ts/);
    expect(over.result.reason).toMatch(/^Game aborted due to an internal error/);
    const err = a.find((m) => m.t === 'error' && m.code === 'internal');
    expect(err?.message).toMatch(/internal error/);
    await a.close(); await b.close();
  });
});
