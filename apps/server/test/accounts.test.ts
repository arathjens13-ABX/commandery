import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { SAVE_LIMITS } from '../src/saves.js';
import { hashRecoveryCode, newRecoveryCode } from '../src/auth.js';
import { TestClient, seatTable, startServer } from './helpers.js';

let srv: ServerHandle;
let clients: TestClient[] = [];
beforeEach(async () => { srv = await startServer(); });
afterEach(async () => { for (const c of clients) await c.close(); clients = []; await srv.close(); });

const client = async (name?: string, register = false) => { const c = await TestClient.login(srv, name, { register }); clients.push(c); return c; };
const guest = () => client();
const signIn = async (name: string, password = 'secret-pass') => { const c = await guest(); return { c, r: await c.req({ t: 'login', name, password }) }; };
const deck = (name = 'D', n = 1) => ({ name, format: 'commander', commanders: ['Fixture Commander'], cards: Array.from({ length: n }, (_, i) => ({ name: `Card number ${i}`, count: 1 })) });
const sync = (c: TestClient, since: number, ...changes: unknown[]) => c.req({ t: 'sync', since, changes });

describe('recovery code', () => {
  it('comes with registration, signs in once with a new password, and is replaced', async () => {
    const a = await guest();
    const reg = await a.req({ t: 'register', name: 'Ann', password: 'secret-pass' });
    expect(reg).toMatchObject({ t: 'welcome', hasRecoveryCode: true });
    expect(reg.recoveryCode).toMatch(/^([0-9A-Z]{5}-){3}[0-9A-Z]{5}$/);
    const b = await guest();
    expect(await b.req({ t: 'recover', name: 'Ann', code: newRecoveryCode(), password: 'brand-new' })).toMatchObject({ t: 'error', code: 'auth' });
    expect(await b.req({ t: 'recover', name: 'Nobody', code: reg.recoveryCode, password: 'brand-new' })).toMatchObject({ t: 'error', code: 'auth' });
    expect(await b.req({ t: 'recover', name: 'Ann', code: reg.recoveryCode, password: 'x' })).toMatchObject({ t: 'error', code: 'invalid' });
    const closed = a.closed();
    const rec = await b.req({ t: 'recover', name: 'ann', code: ` ${reg.recoveryCode.toLowerCase().replaceAll('-', ' ')}`, password: 'brand-new' });
    expect(rec).toMatchObject({ t: 'welcome', user: { id: a.userId, name: 'Ann', registered: true } });
    expect(rec.recoveryCode).not.toBe(reg.recoveryCode);
    expect(await closed).toBe(4001);
    // the old session, password and code are all dead
    const c = await TestClient.connect(srv.wsUrl); clients.push(c);
    expect((await c.req({ t: 'hello', token: a.token })).user.registered).toBe(false);
    expect(await c.req({ t: 'login', name: 'Ann', password: 'secret-pass' })).toMatchObject({ code: 'auth' });
    expect(await c.req({ t: 'recover', name: 'Ann', code: reg.recoveryCode, password: 'third-pass' })).toMatchObject({ code: 'auth' });
    expect(await c.req({ t: 'login', name: 'Ann', password: 'brand-new' })).toMatchObject({ t: 'welcome' });
  });

  it('reads misread letters', () => {
    expect(hashRecoveryCode('o1lab-00000-00000-00000')).toBe(hashRecoveryCode('011AB 00000 00000 0OOOO'));
  });

  it('guessing is throttled together with log in', async () => {
    await client('Ann', true);
    const b = await guest();
    for (let i = 0; i < srv.cfg.loginMaxFails; i++) expect(await b.req({ t: 'recover', name: 'Ann', code: newRecoveryCode(), password: 'brand-new' })).toMatchObject({ code: 'auth' });
    expect(await b.req({ t: 'recover', name: 'Ann', code: newRecoveryCode(), password: 'brand-new' })).toMatchObject({ code: 'rate_limited' });
    expect(await b.req({ t: 'login', name: 'Ann', password: 'secret-pass' })).toMatchObject({ code: 'rate_limited' });
  });

  it('an account from before recovery codes can make one', async () => {
    const a = await client('Ann', true);
    srv.db.raw.exec('UPDATE users SET recovery=NULL');
    const { c, r } = await signIn('Ann');
    expect(r.hasRecoveryCode).toBe(false);
    expect(r.recoveryCode).toBeUndefined();
    const g = await guest();
    expect(await g.req({ t: 'recover', name: 'Ann', code: '', password: 'brand-new' })).toMatchObject({ code: 'auth' });
    expect(await c.req({ t: 'newRecoveryCode', password: 'nope-nope' })).toMatchObject({ code: 'auth' });
    const made = await c.req({ t: 'newRecoveryCode', password: 'secret-pass' });
    expect(await g.req({ t: 'recover', name: 'Ann', code: made.code, password: 'brand-new' })).toMatchObject({ t: 'welcome', user: { id: a.userId } });
  });
});

describe('password change', () => {
  it('needs the current password and signs out every other device, not this one', async () => {
    const a = await client('Ann', true);
    const { c, r } = await signIn('Ann');
    expect(await c.req({ t: 'changePassword', current: 'wrong-one', password: 'brand-new' })).toMatchObject({ code: 'auth' });
    expect(await c.req({ t: 'changePassword', current: 'secret-pass', password: 'x' })).toMatchObject({ code: 'invalid' });
    expect(await c.req({ t: 'changePassword', current: 'secret-pass', password: 'brand-new' })).toMatchObject({ t: 'ok' });
    const d = await TestClient.connect(srv.wsUrl); clients.push(d);
    expect((await d.req({ t: 'hello', token: a.token })).user.registered).toBe(false);
    const e = await TestClient.connect(srv.wsUrl); clients.push(e);
    expect((await e.req({ t: 'hello', token: r.token })).user.name).toBe('Ann');
    expect((await signIn('Ann')).r).toMatchObject({ code: 'auth' });
    expect((await signIn('Ann', 'brand-new')).r).toMatchObject({ t: 'welcome' });
  });

  it('is refused to guests', async () => {
    const g = await guest();
    for (const m of [{ t: 'changePassword', current: 'secret-pass', password: 'brand-new' }, { t: 'newRecoveryCode', password: 'x' }, { t: 'deleteAccount', password: 'x' }]) expect(await g.req(m)).toMatchObject({ t: 'error', code: 'invalid' });
    expect(await sync(g, 0)).toMatchObject({ t: 'error', code: 'auth' });
  });
});

describe('account deletion', () => {
  it('removes the player and leaves the finished game to the others', async () => {
    const a = await client('Ann', true);
    const b = await client('Bob', true);
    const table = await seatTable(a, [b]);
    a.autoplay = b.autoplay = true;
    await a.req({ t: 'startTable', tableId: table });
    const start = await a.waitFor((m) => m.t === 'gameView');
    expect(await a.req({ t: 'deleteAccount', password: 'secret-pass' })).toMatchObject({ code: 'invalid' }); // still playing
    b.send({ t: 'game', gameId: start.gameId, version: b.msgs.findLast((m) => m.t === 'gameView')!.view.version, input: { type: 'concede' } });
    await a.waitFor((m) => m.t === 'gameOver', 15_000);
    await sync(a, 0, { key: 'deck:x', at: 1, data: deck() });
    const text = () => JSON.stringify(['users', 'sessions', 'ratings', 'game_players', 'saves', 'games'].map((t) => srv.db.raw.prepare(`SELECT * FROM ${t}`).all()));
    expect(text()).toContain('Ann');
    expect(await a.req({ t: 'deleteAccount', password: 'nope-nope' })).toMatchObject({ code: 'auth' });
    const out = await a.req({ t: 'deleteAccount', password: 'secret-pass' });
    expect(out).toMatchObject({ t: 'welcome', user: { registered: false } });
    expect(out.user.id).not.toBe(a.userId);
    expect(text()).not.toContain('Ann');
    for (const t of ['saves', 'sessions', 'ratings', 'game_players']) expect(srv.db.raw.prepare(`SELECT * FROM ${t} WHERE user_id=?`).all(a.userId), t).toEqual([]);
    // Bob still has the game and its replay
    const mine = await b.req({ t: 'myGames' });
    expect(mine.games[0].players.map((p: any) => p.name).sort()).toEqual(['Bob', 'Deleted player']);
    expect(await b.req({ t: 'getReplay', gameId: start.gameId })).toMatchObject({ t: 'replay' });
    expect((await signIn('Ann')).r).toMatchObject({ code: 'auth' });
    expect((await guest()).userId).toBeTruthy();
    const again = await guest();
    expect(await again.req({ t: 'register', name: 'Ann', password: 'secret-pass' })).toMatchObject({ t: 'welcome' }); // the name is free again
  });

  it('after conceding a game that goes on, nothing of the player is written back', async () => {
    const [a, b, d] = [await client('Ann', true), await client('Bob', true), await client('Dee', true)];
    const table = await seatTable(a, [b, d]);
    a.autoplay = b.autoplay = d.autoplay = true;
    await a.req({ t: 'startTable', tableId: table });
    const start = await a.waitFor((m) => m.t === 'gameView');
    const concede = async (c: TestClient) => { for (let i = 0; i < 40; i++) { const v = c.msgs.findLast((m) => m.t === 'gameView')!.view; const r = await c.req({ t: 'game', gameId: start.gameId, version: v.version, input: { type: 'concede' } }); if (r.t === 'ok') return; await new Promise((x) => setTimeout(x, 20)); } throw new Error('could not concede'); };
    await concede(a);
    expect(await a.req({ t: 'deleteAccount', password: 'secret-pass' })).toMatchObject({ t: 'welcome', user: { registered: false } });
    await concede(b);
    await d.waitFor((m) => m.t === 'gameOver', 15_000);
    for (const t of ['ratings', 'game_players']) expect(srv.db.raw.prepare(`SELECT * FROM ${t} WHERE user_id=?`).all(a.userId), t).toEqual([]);
    expect(JSON.stringify(srv.db.raw.prepare('SELECT seats, result FROM games').all())).not.toContain('Ann');
  });
});

describe('sync', () => {
  it('carries decks and settings to another device, and the newest edit wins', async () => {
    const a = await client('Ann', true);
    const s1 = await sync(a, 0, { key: 'deck:one', at: 1000, data: deck('One') }, { key: 'set:sound', at: 1000, data: true });
    expect(s1).toMatchObject({ t: 'synced', rev: 2, items: [] });
    const { c: b } = await signIn('Ann');
    const s2 = await sync(b, 0);
    expect(s2.items.map((i: any) => i.key)).toEqual(['deck:one', 'set:sound']);
    expect(s2.items[0].data).toEqual(deck('One'));
    // b edits; an older edit made elsewhere comes in afterwards and loses
    await sync(b, 2, { key: 'deck:one', at: 3000, data: deck('Newer') });
    const { c } = await signIn('Ann');
    const s3 = await sync(c, 2, { key: 'deck:one', at: 2000, data: deck('Older') });
    expect(s3.items).toEqual([{ key: 'deck:one', at: 3000, data: deck('Newer') }]);
    // deleting is an edit like any other
    await sync(c, 3, { key: 'deck:one', at: 4000, data: null });
    expect((await sync(c, 3)).items).toEqual([{ key: 'deck:one', at: 4000, data: null }]);
    expect((await sync(c, 4, { key: 'deck:one', at: 3500, data: deck() })).items[0].data).toBeNull();
    expect((await sync(c, 4, { key: 'deck:one', at: 5000, data: deck('Back') })).items).toEqual([]);
  });

  it('keeps players apart', async () => {
    const a = await client('Ann', true);
    const b = await client('Bob', true);
    await sync(a, 0, { key: 'deck:one', at: 1, data: deck('Secret') });
    expect(await sync(b, 0)).toMatchObject({ rev: 0, items: [] });
    await sync(b, 0, { key: 'deck:one', at: 9, data: null });
    expect((await sync(a, 0)).items[0].data.name).toBe('Secret');
  });

  it('refuses bad items one by one and saves the rest', async () => {
    const a = await client('Ann', true);
    const r = await sync(a, 0, { key: 'deck:ok', at: 1, data: deck() }, { key: 'deck:bad', at: 1, data: { name: 'x' } }, { key: '__proto__', at: 1, data: 1 }, { key: 'set:x', at: 'now', data: 1 }, { key: 'set:x', at: 1 }, null,
      { key: 'deck:big', at: 1, data: { ...deck(), folder: 'x'.repeat(49 * 1024) } });
    expect(r.rev).toBe(1);
    expect(r.rejected.map((x: any) => x.key)).toEqual(['deck:bad', '__proto__', 'set:x', 'set:x', '', 'deck:big']);
    for (const bad of [{ since: -1, changes: [] }, { since: 0 }, { since: 0, changes: Array(201).fill({}) }]) expect(await a.req({ t: 'sync', ...bad })).toMatchObject({ code: 'invalid' });
  });

  it('a clock that runs ahead does not win forever', async () => {
    const a = await client('Ann', true);
    await sync(a, 0, { key: 'pins', at: Date.now() + 86_400_000, data: ['ahead'] });
    const { items, now } = await sync(a, 0);
    expect(items[0].at).toBeLessThanOrEqual(now + 60_000);
  });

  it('pages a large account, and stops at the limits', async () => {
    const a = await client('Ann', true);
    const old = { ...SAVE_LIMITS };
    for (let i = 0; i < 250; i += 50) await sync(a, 0, ...Array.from({ length: 50 }, (_, j) => ({ key: `deck:d${i + j}`, at: 1, data: deck(`D${i + j}`) })));
    const got = new Set<string>();
    let since = 0; let pages = 0;
    for (let r: any; ; pages++) { r = await sync(a, since); r.items.forEach((x: any) => got.add(x.key)); since = r.rev; if (!r.more) break; }
    expect([got.size, pages, since]).toEqual([250, 1, 250]);
    try {
      SAVE_LIMITS.items = 250; SAVE_LIMITS.deleted = 2;
      const full = await sync(a, 250, { key: 'deck:more', at: 1, data: deck() }, { key: 'deck:d0', at: 2, data: deck('edit') });
      expect(full.rejected).toEqual([{ key: 'deck:more', message: expect.stringContaining('full') }]);
      expect(full.rev).toBe(251);
      await sync(a, 251, ...[1, 2, 3, 4].map((i) => ({ key: `deck:d${i}`, at: 2, data: null })));
      expect(srv.db.saveTotals(a.userId)).toMatchObject({ rev: 255, items: 246, deleted: 2 });
      expect((await sync(a, 255, { key: 'deck:more', at: 1, data: deck() })).rejected).toBeUndefined();
    } finally { Object.assign(SAVE_LIMITS, old); }
  });

  it('asks for everything again after the database was restored from a backup', async () => {
    const a = await client('Ann', true);
    await sync(a, 0, { key: 'pins', at: 1, data: [] });
    expect(await sync(a, 40)).toMatchObject({ reset: true, rev: 1, items: [{ key: 'pins' }] });
  });
});
