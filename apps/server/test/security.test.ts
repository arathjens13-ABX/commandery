import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ServerHandle } from '../src/server.js';
import { TestClient, fixtureDeck, startServer } from './helpers.js';

let srv: ServerHandle;
beforeAll(async () => { srv = await startServer({ wsBurst: 15, wsPerSec: 1 }); });
afterAll(async () => { await srv.close(); });

describe('origin check', () => {
  it('rejects foreign origins, accepts same-host, localhost (dev) and no origin', async () => {
    await expect(TestClient.connect(srv.wsUrl, { origin: 'https://evil.example' })).rejects.toThrow(/403/);
    const same = await TestClient.connect(srv.wsUrl, { origin: `http://127.0.0.1:${srv.port}` });
    const local = await TestClient.connect(srv.wsUrl, { origin: 'http://localhost:5173' });
    const none = await TestClient.connect(srv.wsUrl);
    for (const c of [same, local, none]) { expect((await c.req({ t: 'ping' })).t).toBe('pong'); await c.close(); }
  });
  it('honours ALLOWED_ORIGINS and production mode', async () => {
    const prod = await startServer({ dev: false, allowedOrigins: ['https://play.example.com'] });
    try {
      await expect(TestClient.connect(prod.wsUrl, { origin: 'http://localhost:5173' })).rejects.toThrow(/403/);
      const ok = await TestClient.connect(prod.wsUrl, { origin: 'https://play.example.com' });
      expect((await ok.req({ t: 'ping' })).t).toBe('pong');
      await ok.close();
    } finally { await prod.close(); }
  });
});

describe('limits', () => {
  it('rate-limits a flood of messages', async () => {
    const c = await TestClient.connect(srv.wsUrl);
    for (let i = 0; i < 60; i++) c.send({ t: 'ping' });
    const e = await c.waitFor((m) => m.t === 'error' && m.code === 'rate_limited');
    expect(e.message).toMatch(/too fast/);
    await c.close();
  });
  it('closes connections that send frames over 64KB', async () => {
    const c = await TestClient.connect(srv.wsUrl);
    c.ws.send(JSON.stringify({ t: 'ping', pad: 'x'.repeat(70_000) }));
    expect(await c.closed()).toBe(1009);
  });
  it('requires hello first and rejects garbage', async () => {
    const c = await TestClient.connect(srv.wsUrl);
    expect((await c.req({ t: 'getLadder', format: 'commander' })).code).toBe('auth');
    c.ws.send('not json');
    expect((await c.waitFor((m) => m.t === 'error' && m.code === 'invalid')).message).toMatch(/JSON/);
    await c.close();
  });
  it('caps decks at 200 lines / 120 chars and validates server-side', async () => {
    const c = await TestClient.login(srv);
    const many = { ...fixtureDeck(), cards: Array.from({ length: 201 }, (_, i) => ({ name: `Card ${i}`, count: 1 })) };
    expect((await c.req({ t: 'validateDeck', deck: many })).message).toMatch(/too many lines/);
    const longName = { ...fixtureDeck(), cards: [{ name: 'x'.repeat(121), count: 1 }] };
    expect((await c.req({ t: 'validateDeck', deck: longName })).t).toBe('error');
    const bad = { ...fixtureDeck(), cards: [{ name: 'Wastes', count: 98 }] };
    const v = await c.req({ t: 'validateDeck', deck: bad });
    expect(v.t).toBe('deckValidation');
    expect(v.result.ok).toBe(false);
    const t = await c.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: bad });
    expect(t).toMatchObject({ t: 'error', code: 'invalid' });
    const good = await c.req({ t: 'validateDeck', deck: fixtureDeck() });
    expect(good.result.ok).toBe(true);
    await c.close();
  });
});

describe('accounts', () => {
  it('registers, reserves names, logs in with the password, resumes by token', async () => {
    const c = await TestClient.login(srv, 'Zed Wolf');
    expect(c.name).toBe('Zed Wolf');
    const r = await c.req({ t: 'register', name: 'Zed Wolf', password: 'hunter22' });
    expect(r).toMatchObject({ t: 'welcome', user: { name: 'Zed Wolf', registered: true } });

    const d = await TestClient.connect(srv.wsUrl);
    const h = await d.req({ t: 'hello', name: 'zed wolf' }); // reserved (registered) -> gets a generated guest name
    expect(h.user.name).toMatch(/^Guest\d+$/);
    expect((await d.req({ t: 'register', name: 'Zed Wolf', password: 'abcdef' })).message).toMatch(/taken/);
    expect((await d.req({ t: 'register', name: 'a', password: 'abcdef' })).code).toBe('invalid');
    expect((await d.req({ t: 'register', name: 'Bad<name>', password: 'abcdef' })).code).toBe('invalid');
    expect((await d.req({ t: 'register', name: 'Guest12', password: 'abcdef' })).message).toMatch(/reserved/);
    expect((await d.req({ t: 'login', name: 'Zed Wolf', password: 'wrong' })).code).toBe('auth');
    const l = await d.req({ t: 'login', name: 'zed wolf', password: 'hunter22' });
    expect(l).toMatchObject({ t: 'welcome', user: { id: c.userId, registered: true } });
    expect(l.token).not.toBe(c.token);
    expect(await c.closed()).toBe(4001); // old connection was replaced
    // tokens are stored hashed
    const rows = srv.db.raw.prepare('SELECT token_hash FROM sessions').all() as { token_hash: string }[];
    expect(rows.every((x) => x.token_hash.length === 64 && x.token_hash !== l.token)).toBe(true);
    const pass = (srv.db.raw.prepare("SELECT pass FROM users WHERE name='Zed Wolf'").get() as { pass: string }).pass;
    expect(pass.startsWith('scrypt$')).toBe(true);
    const out = await d.req({ t: 'logout' });
    expect(out.t).toBe('welcome');
    expect(out.user.registered).toBe(false);
    await d.close();
    const e = await TestClient.connect(srv.wsUrl);
    const bad = await e.req({ t: 'hello', token: l.token }); // logged-out token no longer valid
    expect(bad.user.id).not.toBe(c.userId);
    await e.close();
  });
});

describe('static endpoints', () => {
  it('serves /health and gzip+ETag data files', async () => {
    const h = await (await fetch(`${srv.url}/health`)).json() as { ok: boolean; engine: string };
    expect(h).toMatchObject({ ok: true, engine: 'mock' });
    const r = await fetch(`${srv.url}/data/cards.client.json`, { headers: { 'accept-encoding': 'identity' } });
    expect(r.status).toBe(200);
    const etag = r.headers.get('etag')!;
    expect(etag).toBeTruthy();
    expect(r.headers.get('cache-control')).toMatch(/max-age/);
    expect(Array.isArray(await r.json())).toBe(true);
    const r304 = await fetch(`${srv.url}/data/cards.client.json`, { headers: { 'if-none-match': etag } });
    expect(r304.status).toBe(304);
    for (const f of ['precons.json', 'brackets.json']) expect((await fetch(`${srv.url}/data/${f}`)).status).toBe(200);
    expect((await fetch(`${srv.url}/data/support.json`)).status).toBe(404);
    // Traversal must never return a file outside the web root (SPA fallback or 403/404 are both acceptable).
    for (const p of ['/../../etc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/..%2f..%2fetc%2fpasswd']) {
      const t = await (await fetch(`${srv.url}${p}`)).text();
      expect(t).not.toMatch(/root:.*:0:0:/);
    }
    expect([200, 404]).toContain((await fetch(`${srv.url}/some/spa/route`)).status); // index.html if web built, else explanatory 404
  });
  it('speaks gzip when asked', async () => {
    const big = await startServer();
    try {
      const raw = await new Promise<{ enc: string | undefined }>((resolve) => {
        import('node:http').then(({ default: http }) => http.get(`${big.url}/data/cards.client.json`, { headers: { 'accept-encoding': 'gzip' } }, (res) => { res.resume(); resolve({ enc: res.headers['content-encoding'] }); }));
      });
      expect(raw.enc).toBe('gzip');
    } finally { await big.close(); }
  });
});

void WebSocket;
