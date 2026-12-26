// Client-only deck sharing: the deck is encoded into the URL hash (compressed with CompressionStream when available,
// then base64url). No server involved; the link is /decks/import#d=<payload>.
import { commandZoneSize, type DeckList } from '@commandery/shared';

export interface SharedDeck {
  name: string;
  format: DeckList['format'];
  commanders: string[];
  cards: { name: string; count: number }[];
  companion?: string;
}

/** wire format v1: compact arrays, card lines as "<count> <name>" */
type Wire = [1, string, number, string[], string[], string?];
/** The number of a format in a link is its place here, so only ever add to the end. */
const WIRE_FORMATS: DeckList['format'][] = ['commander', 'duel-commander', 'brawl', 'oathbreaker'];

const HASH_KEY = 'd=';
export const MAX_SHARE_CARDS = 400;

export function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

async function pipe(bytes: Uint8Array, stream: { writable: WritableStream; readable: ReadableStream }): Promise<Uint8Array> {
  const w = stream.writable.getWriter();
  w.write(bytes as unknown as BufferSource).then(() => w.close()).catch(() => undefined);
  const buf = await new Response(stream.readable).arrayBuffer();
  return new Uint8Array(buf);
}

const hasCompression = () => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

export function toWire(d: SharedDeck): Wire {
  const w: Wire = [1, d.name, WIRE_FORMATS.indexOf(d.format), d.commanders.slice(0, commandZoneSize(d.format)), d.cards.map((c) => `${c.count} ${c.name}`)];
  if (d.companion) w.push(d.companion);
  return w;
}

export function fromWire(raw: unknown): SharedDeck {
  if (!Array.isArray(raw) || raw[0] !== 1 || typeof raw[1] !== 'string' || !Array.isArray(raw[3]) || !Array.isArray(raw[4])) throw new Error('This share link is not a Commandery deck.');
  if (raw[4].length > MAX_SHARE_CARDS) throw new Error('This share link has too many cards.');
  const cards: SharedDeck['cards'] = [];
  for (const l of raw[4]) {
    const m = /^(\d{1,3}) (.{1,200})$/.exec(String(l));
    if (!m) continue;
    cards.push({ name: m[2]!, count: Number(m[1]) });
  }
  const format = WIRE_FORMATS[raw[2] as number] ?? 'commander';
  const commanders = raw[3].filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 200).slice(0, commandZoneSize(format));
  const d: SharedDeck = { name: raw[1].slice(0, 120) || 'Shared deck', format, commanders, cards };
  if (typeof raw[5] === 'string' && raw[5]) d.companion = raw[5].slice(0, 200);
  return d;
}

/** Payload for the URL hash: "z" + deflate-raw base64url (or "r" + plain base64url when compression is unavailable). */
export async function encodeDeck(d: SharedDeck): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(toWire(d)));
  if (hasCompression()) {
    const z = await pipe(bytes, new CompressionStream('deflate-raw'));
    return 'z' + toBase64Url(z);
  }
  return 'r' + toBase64Url(bytes);
}

export async function decodeDeck(payload: string): Promise<SharedDeck> {
  const kind = payload[0];
  if ((kind !== 'z' && kind !== 'r') || payload.length < 4) throw new Error('This share link is damaged.');
  if (payload.length > 60_000) throw new Error('This share link is too large.');
  let bytes: Uint8Array;
  try {
    bytes = fromBase64Url(payload.slice(1));
  } catch {
    throw new Error('This share link is damaged.');
  }
  if (kind === 'z') {
    if (!hasCompression()) throw new Error('This browser cannot open compressed share links.');
    try {
      bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
    } catch {
      throw new Error('This share link is damaged.');
    }
  }
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error('This share link is damaged.');
  }
  return fromWire(json);
}

export async function shareUrl(d: SharedDeck, origin = typeof location !== 'undefined' ? location.origin : ''): Promise<string> {
  return `${origin}/decks/import#${HASH_KEY}${await encodeDeck(d)}`;
}

/** The payload inside a location hash ("#d=..."), or null. */
export function payloadFromHash(hash: string): string | null {
  const h = hash.replace(/^#/, '');
  return h.startsWith(HASH_KEY) && h.length > HASH_KEY.length ? h.slice(HASH_KEY.length) : null;
}
