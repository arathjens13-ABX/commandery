// GET /api/import?url=<archidekt or moxfield deck link or id>  ->  { ok, site, id, name, text, cards }
//
// SSRF / abuse controls: the client never supplies a URL we fetch. We parse out (site, id) with strict regexes and build the
// upstream URL ourselves against a fixed host allow-list; redirects are followed manually and only to allow-listed hosts;
// responses are size-capped and time-limited; per-IP rate limit; short in-memory cache by (site, id).
// Disable with IMPORT_URL=off.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Config } from '../config.js';
import { clientIp } from '../ip.js';
import { API_HOSTS, apiUrl, deckToText, parseArchidekt, parseDeckRef, parseMoxfield, type SiteDeck } from './sites.js';

export * from './sites.js';

export type ImportCode = 'bad_url' | 'disabled' | 'rate_limited' | 'not_found' | 'private' | 'blocked' | 'timeout' | 'too_large' | 'upstream' | 'unrecognised';

export class ImportError extends Error {
  constructor(public code: ImportCode, message: string, public status: number) {
    super(message);
  }
}

export interface ImportOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  ratePerMin?: number;
  cacheMs?: number;
  cacheMax?: number;
  now?: () => number;
}

const HINT = 'Open the deck on the site, choose Export -> "Copy as text", and paste it into the Paste text tab.';

export class ImportService {
  private hits = new Map<string, number[]>();
  private cache = new Map<string, { at: number; value: ImportOutput }>();
  private o: Required<Omit<ImportOptions, 'fetch'>> & { fetch?: typeof fetch };

  constructor(private cfg: Pick<Config, 'trustProxy'>, opts: ImportOptions = {}, private enabled = process.env.IMPORT_URL !== 'off') {
    this.o = {
      timeoutMs: 8000, maxBytes: 2 * 1024 * 1024, maxRedirects: 2, ratePerMin: 12, cacheMs: 5 * 60_000, cacheMax: 200, now: Date.now, ...opts,
    };
  }

  private rateOk(ip: string): boolean {
    const now = this.o.now();
    const arr = (this.hits.get(ip) ?? []).filter((t) => now - t < 60_000);
    if (arr.length >= this.o.ratePerMin) {
      this.hits.set(ip, arr);
      return false;
    }
    arr.push(now);
    this.hits.set(ip, arr);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.some((t) => now - t < 60_000)) this.hits.delete(k);
    return true;
  }

  private async get(url: string): Promise<unknown> {
    const f = this.o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
    let cur = url;
    for (let hop = 0; hop <= this.o.maxRedirects; hop++) {
      const u = new URL(cur);
      if (u.protocol !== 'https:' || !API_HOSTS.has(u.hostname)) throw new ImportError('blocked', 'Refusing to follow a redirect to another host.', 502);
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), this.o.timeoutMs);
      try {
        const res = await f(cur, {
          redirect: 'manual',
          signal: ctl.signal,
          headers: { accept: 'application/json', 'user-agent': 'Commandery-deck-import/1.0' },
        });
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get('location');
          if (!loc) throw new ImportError('upstream', 'The deck site sent an empty redirect.', 502);
          cur = new URL(loc, cur).toString();
          continue;
        }
        if (res.status === 404) throw new ImportError('not_found', 'Deck not found. Check the link.', 404);
        if (res.status === 401 || res.status === 403) {
          const server = (res.headers.get('server') ?? '').toLowerCase();
          if (server.includes('cloudflare') || res.headers.get('cf-mitigated')) throw new ImportError('blocked', `The deck site blocked the request. ${HINT}`, 502);
          throw new ImportError('private', `This deck is private or the site refused access. ${HINT}`, 403);
        }
        if (res.status === 429) throw new ImportError('upstream', `The deck site is rate limiting us. Try again in a minute, or: ${HINT}`, 502);
        if (!res.ok) throw new ImportError('upstream', `The deck site answered ${res.status}. ${HINT}`, 502);
        const len = Number(res.headers.get('content-length') ?? 0);
        if (len > this.o.maxBytes) throw new ImportError('too_large', 'The deck response is too large.', 502);
        const text = await readCapped(res, this.o.maxBytes);
        try {
          return JSON.parse(text);
        } catch {
          // Cloudflare challenge pages are HTML
          throw new ImportError('blocked', `The deck site did not return a deck (likely a bot check). ${HINT}`, 502);
        }
      } catch (e) {
        if (e instanceof ImportError) throw e;
        if ((e as Error)?.name === 'AbortError') throw new ImportError('timeout', `The deck site took too long to answer. ${HINT}`, 504);
        throw new ImportError('upstream', `Could not reach the deck site. ${HINT}`, 502);
      } finally {
        clearTimeout(timer);
      }
    }
    throw new ImportError('upstream', 'Too many redirects.', 502);
  }

  async importUrl(input: string, ip = 'local'): Promise<ImportOutput> {
    if (!this.enabled) throw new ImportError('disabled', 'Link import is turned off on this server. Paste the decklist text instead.', 503);
    const ref = parseDeckRef(input);
    if (!ref) throw new ImportError('bad_url', 'Paste a link like https://archidekt.com/decks/123456 or https://moxfield.com/decks/AbC_dEf', 400);
    const key = `${ref.site}:${ref.id}`;
    const hit = this.cache.get(key);
    if (hit && this.o.now() - hit.at < this.o.cacheMs) return hit.value;
    if (!this.rateOk(ip)) throw new ImportError('rate_limited', 'Too many imports. Wait a minute and try again.', 429);
    const json = await this.get(apiUrl(ref.site, ref.id));
    let deck: SiteDeck;
    try {
      deck = ref.site === 'archidekt' ? parseArchidekt(json, ref.id) : parseMoxfield(json, ref.id);
    } catch {
      throw new ImportError('unrecognised', `Could not read the deck data from ${ref.site}. ${HINT}`, 502);
    }
    const cards = deck.commanders.length + deck.main.reduce((n, c) => n + c.count, 0);
    if (!cards) throw new ImportError('unrecognised', `That deck has no cards (or is private). ${HINT}`, 404);
    const value: ImportOutput = { ok: true, site: ref.site, id: ref.id, name: deck.name || '', text: deckToText(deck), cards };
    this.cache.set(key, { at: this.o.now(), value });
    if (this.cache.size > this.o.cacheMax) this.cache.delete(this.cache.keys().next().value as string);
    return value;
  }

  /** Route handler for GET /api/import. */
  async handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'HEAD') return void send(200, {});
    try {
      send(200, await this.importUrl(url.searchParams.get('url') ?? '', clientIp(req, this.cfg)));
    } catch (e) {
      if (e instanceof ImportError) return void send(e.status, { ok: false, code: e.code, error: e.message });
      send(500, { ok: false, code: 'upstream', error: `Import failed. ${HINT}` });
    }
  }
}

export interface ImportOutput {
  ok: true;
  site: 'archidekt' | 'moxfield';
  id: string;
  name: string;
  text: string;
  cards: number;
}

async function readCapped(res: Response, max: number): Promise<string> {
  if (!res.body) {
    const t = await res.text();
    if (t.length > max) throw new ImportError('too_large', 'The deck response is too large.', 502);
    return t;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      void reader.cancel();
      throw new ImportError('too_large', 'The deck response is too large.', 502);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
