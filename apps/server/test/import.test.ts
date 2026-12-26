import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImportError, ImportService, deckToText, parseArchidekt, parseDeckRef, parseMoxfield } from '../src/import/index.js';
import type { ServerHandle } from '../src/server.js';
import { startServer } from './helpers.js';

// Hand-authored fixtures (no network in the sandbox). See the uncertainty note in src/import/sites.ts.
const ARCHIDEKT = {
  id: 123456,
  name: 'Atraxa Counters',
  categories: [
    { name: 'Commander', includedInDeck: true },
    { name: 'Ramp', includedInDeck: true },
    { name: 'Maybeboard', includedInDeck: false },
    { name: 'Shelf', includedInDeck: false },
  ],
  cards: [
    { quantity: 1, categories: ['Commander'], card: { oracleCard: { name: "Atraxa, Praetors' Voice" } } },
    { quantity: 1, categories: ['Ramp'], card: { oracleCard: { name: 'Sol Ring' } } },
    { quantity: 30, categories: ['Land'], card: { oracleCard: { name: 'Forest' } } },
    { quantity: 1, categories: null, card: { oracleCard: { name: 'Fire // Ice' } } },
    { quantity: 1, categories: ['Maybeboard'], card: { oracleCard: { name: 'Doubling Season' } } },
    { quantity: 1, categories: ['Shelf'], card: { oracleCard: { name: 'Mana Crypt' } } },
    { quantity: 1, categories: ['Sideboard'], card: { oracleCard: { name: 'Lurrus of the Dream-Den' } } },
    { quantity: 1, categories: ['Companion'], card: { oracleCard: { name: 'Zirda, the Dawnwaker' } } },
  ],
};
const MOXFIELD_V3 = {
  name: 'Moxfield Deck',
  boards: {
    mainboard: { count: 3, cards: { a1: { quantity: 1, boardType: 'mainboard', card: { name: 'Sol Ring' } }, a2: { quantity: 2, card: { name: 'Island' } } } },
    commanders: { count: 1, cards: { c1: { quantity: 1, card: { name: 'Thrasios, Triton Hero' } } } },
    sideboard: { count: 1, cards: { s1: { quantity: 1, card: { name: 'Lurrus of the Dream-Den' } } } },
    maybeboard: { count: 1, cards: { m1: { quantity: 1, card: { name: 'Doubling Season' } } } },
    companions: { count: 0, cards: {} },
  },
};
const MOXFIELD_V2 = { name: 'Old shape', mainboard: { x: { quantity: 3, card: { name: 'Forest' } } }, commanders: { y: { quantity: 1, card: { name: 'Atraxa, Praetors\' Voice' } } }, sideboard: {}, maybeboard: {} };

describe('parseDeckRef', () => {
  it('accepts archidekt / moxfield links and bare ids', () => {
    expect(parseDeckRef('https://archidekt.com/decks/123456/atraxa_counters')).toEqual({ site: 'archidekt', id: '123456' });
    expect(parseDeckRef('https://www.archidekt.com/decks/123456#tab')).toEqual({ site: 'archidekt', id: '123456' });
    expect(parseDeckRef('archidekt.com/decks/9')).toEqual({ site: 'archidekt', id: '9' });
    expect(parseDeckRef('https://moxfield.com/decks/AbC_dEf-12')).toEqual({ site: 'moxfield', id: 'AbC_dEf-12' });
    expect(parseDeckRef('https://www.moxfield.com/decks/AbC_dEf-12/primer')).toEqual({ site: 'moxfield', id: 'AbC_dEf-12' });
    expect(parseDeckRef('123456')).toEqual({ site: 'archidekt', id: '123456' });
    expect(parseDeckRef('AbCdEf12')).toEqual({ site: 'moxfield', id: 'AbCdEf12' });
  });
  it('rejects other hosts, credentials, schemes and tricks', () => {
    for (const bad of [
      'https://evil.com/decks/123456', 'https://archidekt.com.evil.com/decks/1', 'https://evil.com/?u=https://archidekt.com/decks/1',
      'https://user:pw@archidekt.com/decks/1', 'ftp://archidekt.com/decks/1', 'file:///etc/passwd', 'http://127.0.0.1/decks/1', 'https://archidekt.com/users/1',
      'https://moxfield.com/users/abc', '', ' ', 'x'.repeat(400), '../../etc', 'https://archidekt.com/decks/abc', 'https://notmoxfield.com/decks/abcdef',
    ]) expect(parseDeckRef(bad), bad).toBeNull();
  });
});

describe('site parsers', () => {
  it('archidekt: commander, categories, maybe/side/companion split', () => {
    const d = parseArchidekt(ARCHIDEKT, '123456');
    expect(d.name).toBe('Atraxa Counters');
    expect(d.commanders).toEqual([{ name: "Atraxa, Praetors' Voice", count: 1 }]);
    expect(d.main.map((c) => [c.name, c.count, c.category])).toEqual([['Sol Ring', 1, 'Ramp'], ['Forest', 30, 'Land'], ['Fire // Ice', 1, undefined]]);
    expect(d.maybe.map((c) => c.name)).toEqual(['Doubling Season', 'Mana Crypt']);
    expect(d.side.map((c) => c.name)).toEqual(['Lurrus of the Dream-Den']);
    expect(d.companions.map((c) => c.name)).toEqual(['Zirda, the Dawnwaker']);
    expect(() => parseArchidekt({ error: 'x' }, '1')).toThrow();
  });
  it('moxfield v3 and v2 shapes', () => {
    const d = parseMoxfield(MOXFIELD_V3, 'x');
    expect(d.commanders[0]!.name).toBe('Thrasios, Triton Hero');
    expect(d.main).toEqual([{ name: 'Sol Ring', count: 1 }, { name: 'Island', count: 2 }]);
    expect(d.side).toHaveLength(1);
    expect(d.maybe).toHaveLength(1);
    expect(d.oathbreaker).toBe(false);
    const board = (...names: string[]) => ({ cards: Object.fromEntries(names.map((name, i) => [i, { quantity: 1, card: { name } }])) });
    const oath = parseMoxfield({ name: 'Fire', boards: { commanders: board('Chandra, Torch of Defiance'), signatureSpells: board('Lightning Bolt'), mainboard: board('Mountain') } }, 'z');
    expect(oath.commanders.map((c) => c.name)).toEqual(['Chandra, Torch of Defiance', 'Lightning Bolt']);
    expect(deckToText(oath)).toContain('Oathbreaker\n1 Chandra, Torch of Defiance\n1 Lightning Bolt\n');
    const o = parseMoxfield(MOXFIELD_V2, 'y');
    expect(o.commanders[0]!.name).toBe("Atraxa, Praetors' Voice");
    expect(o.main).toEqual([{ name: 'Forest', count: 3 }]);
    expect(() => parseMoxfield({ message: 'nope' }, 'z')).toThrow();
  });
  it('deckToText produces a decklist the client parser understands', () => {
    const t = deckToText(parseArchidekt(ARCHIDEKT, '1'));
    expect(t).toMatch(/^Name: Atraxa Counters\nCommander\n1 Atraxa, Praetors' Voice\n\nDeck\n1 Sol Ring \[Ramp\]\n30 Forest \[Land\]\n1 Fire \/\/ Ice\n/);
    expect(t).toContain('\nSideboard\n1 Lurrus');
    expect(t).toContain('\nMaybeboard\n1 Doubling Season');
  });
});

const jsonRes = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });
const svc = (f: (url: string, init?: RequestInit) => Promise<Response> | Response, o: object = {}) =>
  new ImportService({ trustProxy: false }, { fetch: ((u: string, i?: RequestInit) => Promise.resolve(f(String(u), i))) as unknown as typeof fetch, ...o }, true);

describe('ImportService', () => {
  it('fetches archidekt and moxfield from fixed API URLs, never redirecting', async () => {
    const seen: { url: string; redirect?: string }[] = [];
    const s = svc((u, i) => { seen.push({ url: u, redirect: i?.redirect }); return jsonRes(u.includes('archidekt') ? ARCHIDEKT : MOXFIELD_V3); });
    const a = await s.importUrl('https://archidekt.com/decks/123456/foo');
    expect(a).toMatchObject({ ok: true, site: 'archidekt', id: '123456', name: 'Atraxa Counters', cards: 33 });
    const m = await s.importUrl('https://moxfield.com/decks/AbCdEf12');
    expect(m).toMatchObject({ site: 'moxfield', cards: 4 });
    expect(seen.map((x) => x.url)).toEqual(['https://archidekt.com/api/decks/123456/', 'https://api2.moxfield.com/v3/decks/all/AbCdEf12']);
    expect(seen.every((x) => x.redirect === 'manual')).toBe(true);
  });

  it('caches by deck id', async () => {
    const f = vi.fn(() => jsonRes(ARCHIDEKT));
    const s = svc(f);
    await s.importUrl('https://archidekt.com/decks/1');
    await s.importUrl('https://archidekt.com/decks/1/other-slug');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('rejects bad links before any network call', async () => {
    const f = vi.fn(() => jsonRes({}));
    const s = svc(f);
    for (const bad of ['https://evil.com/decks/1', 'http://169.254.169.254/latest/meta-data', 'javascript:alert(1)']) {
      await expect(s.importUrl(bad)).rejects.toMatchObject({ code: 'bad_url', status: 400 });
    }
    expect(f).not.toHaveBeenCalled();
  });

  it('follows redirects only to allow-listed hosts', async () => {
    const hops: string[] = [];
    const ok = svc((u) => { hops.push(u); return u === 'https://archidekt.com/api/decks/5/' ? new Response(null, { status: 301, headers: { location: 'https://www.archidekt.com/api/decks/5/' } }) : jsonRes(ARCHIDEKT); });
    await expect(ok.importUrl('archidekt.com/decks/5')).resolves.toMatchObject({ ok: true });
    expect(hops).toEqual(['https://archidekt.com/api/decks/5/', 'https://www.archidekt.com/api/decks/5/']);
    for (const loc of ['https://evil.example/x', 'http://archidekt.com/api/decks/5/', 'http://127.0.0.1:8080/health', '//evil.example/x']) {
      const s = svc(() => new Response(null, { status: 302, headers: { location: loc } }));
      await expect(s.importUrl('archidekt.com/decks/6'), loc).rejects.toMatchObject({ code: 'blocked' });
    }
    const loop = svc(() => new Response(null, { status: 302, headers: { location: 'https://archidekt.com/api/decks/7/' } }));
    await expect(loop.importUrl('archidekt.com/decks/7')).rejects.toBeInstanceOf(ImportError);
  });

  it('maps upstream failures to clear messages that suggest copy-as-text', async () => {
    const code = async (r: () => Response | Promise<Response>) => svc(r).importUrl('https://moxfield.com/decks/abcdef').catch((e: ImportError) => e);
    const nf = await code(() => new Response('', { status: 404 }));
    expect(nf).toMatchObject({ code: 'not_found', status: 404 });
    const priv = await code(() => new Response('', { status: 403 }));
    expect(priv).toMatchObject({ code: 'private' });
    expect(priv.message).toMatch(/Copy as text/);
    const cf = await code(() => new Response('<html>Just a moment...</html>', { status: 403, headers: { server: 'cloudflare' } }));
    expect(cf).toMatchObject({ code: 'blocked' });
    expect(cf.message).toMatch(/Copy as text/);
    const html = await code(() => new Response('<html>challenge</html>', { status: 200 }));
    expect(html).toMatchObject({ code: 'blocked' });
    const e500 = await code(() => new Response('', { status: 500 }));
    expect(e500).toMatchObject({ code: 'upstream' });
    const shape = await code(() => jsonRes({ unexpected: true }));
    expect(shape).toMatchObject({ code: 'unrecognised' });
    const empty = await code(() => jsonRes({ name: 'x', boards: { mainboard: { cards: {} }, commanders: { cards: {} } } }));
    expect(empty).toMatchObject({ code: 'unrecognised' });
    const net = await code(() => { throw new Error('ECONNREFUSED'); });
    expect(net).toMatchObject({ code: 'upstream' });
  });

  it('times out and caps the body size', async () => {
    const slow = svc((_u, i) => new Promise<Response>((_res, rej) => i?.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))), { timeoutMs: 30 });
    await expect(slow.importUrl('archidekt.com/decks/9')).rejects.toMatchObject({ code: 'timeout', status: 504 });
    const big = svc(() => new Response('{"cards":[' + '0,'.repeat(3000) + '0]}', { status: 200 }), { maxBytes: 1000 });
    await expect(big.importUrl('archidekt.com/decks/10')).rejects.toMatchObject({ code: 'too_large' });
    const declared = svc(() => new Response('{}', { status: 200, headers: { 'content-length': '999999999' } }), { maxBytes: 1000 });
    await expect(declared.importUrl('archidekt.com/decks/11')).rejects.toMatchObject({ code: 'too_large' });
  });

  it('rate limits per IP (cache hits do not count)', async () => {
    let t = 0;
    const s = svc(() => jsonRes(ARCHIDEKT), { ratePerMin: 3, now: () => t, cacheMs: 0 });
    for (let i = 1; i <= 3; i++) await s.importUrl(`archidekt.com/decks/${i}`, '1.1.1.1');
    await expect(s.importUrl('archidekt.com/decks/4', '1.1.1.1')).rejects.toMatchObject({ code: 'rate_limited', status: 429 });
    await expect(s.importUrl('archidekt.com/decks/4', '2.2.2.2')).resolves.toBeTruthy();
    t = 61_000;
    await expect(s.importUrl('archidekt.com/decks/4', '1.1.1.1')).resolves.toBeTruthy();
  });

  it('can be disabled', async () => {
    const s = new ImportService({ trustProxy: false }, {}, false);
    await expect(s.importUrl('archidekt.com/decks/1')).rejects.toMatchObject({ code: 'disabled', status: 503 });
  });
});

describe('GET /api/import over HTTP', () => {
  let srv: ServerHandle | null = null;
  afterEach(async () => {
    vi.unstubAllGlobals();
    await srv?.close();
    srv = null;
  });

  it('returns plain decklist text + name; errors are JSON with a code', async () => {
    srv = await startServer();
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', (u: string | URL | Request, init?: RequestInit) => {
      const url = String(u);
      if (url.startsWith('https://archidekt.com/api/decks/42/')) return Promise.resolve(jsonRes(ARCHIDEKT));
      if (url.startsWith('https://api2.moxfield.com/')) return Promise.resolve(new Response('', { status: 403, headers: { server: 'cloudflare' } }));
      return real(u, init);
    });
    const ok = await fetch(`${srv.url}/api/import?url=${encodeURIComponent('https://archidekt.com/decks/42/x')}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toMatch(/json/);
    const body = (await ok.json()) as { ok: boolean; name: string; text: string; site: string };
    expect(body).toMatchObject({ ok: true, site: 'archidekt', name: 'Atraxa Counters' });
    expect(body.text).toContain('Commander\n1 Atraxa');
    const blocked = await fetch(`${srv.url}/api/import?url=${encodeURIComponent('https://moxfield.com/decks/AbCdEf12')}`);
    expect(blocked.status).toBe(502);
    expect(await blocked.json()).toMatchObject({ ok: false, code: 'blocked' });
    const bad = await fetch(`${srv.url}/api/import?url=${encodeURIComponent('https://evil.com/x')}`);
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ code: 'bad_url' });
    const noUrl = await fetch(`${srv.url}/api/import`);
    expect(noUrl.status).toBe(400);
    const post = await fetch(`${srv.url}/api/import?url=x`, { method: 'POST' });
    expect(post.status).toBe(405);
  });
});
