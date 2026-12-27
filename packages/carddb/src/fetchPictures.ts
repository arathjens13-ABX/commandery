// Writes ../pictures.tsv from Scryfall's daily card file (about 60 MB). Needs data/generated: build the card data first.
// Run after moving to a newer Forge commit, or to pick up better scans: npm run pictures -w @commandery/carddb
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';
import { normalizeName } from '@commandery/shared';
import type { CardDef, TokenDef } from '@commandery/shared';
import { loadEditions, printingsOf, rankImagePrintings, rankTokenImages } from './editions.js';
import { PICTURES_FILE, printingKey } from './pictures.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FORGE_RES = resolve(process.env.FORGE_RES ?? join(HERE, '../../../vendor/forge/forge-gui/res'));
const DATA = resolve(process.env.CARDDB_OUT ?? join(HERE, '../../../data/generated'));
const HEADERS = { 'User-Agent': 'commandery-carddb/1.0', Accept: 'application/json' };

interface ScryCard {
  id: string;
  name: string;
  set: string;
  collector_number: string;
  released_at: string;
  digital: boolean;
  image_status: string;
  artist?: string;
  type_line?: string;
  frame_effects?: string[];
  image_uris?: { normal?: string };
  card_faces?: { image_uris?: { normal?: string } }[];
}
interface Found {
  key: string;
  line: string;
  released: string;
  digital: boolean;
}

/** The address the site builds from an id. A picture that lives anywhere else is left out, and looked up in the browser as before. */
const addressOf = (id: string, side: 'front' | 'back') => `https://cards.scryfall.io/normal/${side}/${id[0]}/${id[1]}/${id}.jpg`;

function toLine(c: ScryCard): string | null {
  if (c.image_status === 'missing' || c.image_status === 'placeholder') return null;
  const urls = (c.image_uris ? [c.image_uris] : (c.card_faces ?? []).map((f) => f.image_uris)).map((u) => u?.normal?.replace(/\?.*$/, ''));
  if (urls[0] !== addressOf(c.id, 'front')) return null;
  const back = urls.length > 1;
  if (back && (urls.length > 2 || urls[1] !== addressOf(c.id, 'back'))) return null;
  const frame = /Planeswalker/.test(c.type_line ?? '') ? 'W' : c.frame_effects?.includes('inverted') ? 'S' : '';
  return [printingKey(c.set, c.collector_number), c.id, (back ? '2' : '') + frame, c.artist ?? ''].join('\t');
}

async function scryfall(): Promise<{ byKey: Map<string, Found>; byName: Map<string, Found[]>; updated: string }> {
  const list = (await (await fetch('https://api.scryfall.com/bulk-data', { headers: HEADERS })).json()) as { data: { type: string; updated_at: string; jsonl_download_uri: string }[] };
  const bulk = list.data.find((d) => d.type === 'default_cards');
  if (!bulk) throw new Error('Scryfall lists no default_cards file');
  const res = await fetch(bulk.jsonl_download_uri, { headers: HEADERS });
  if (!res.ok || !res.body) throw new Error(`${bulk.jsonl_download_uri}: ${res.status}`);
  const byKey = new Map<string, Found>();
  const byName = new Map<string, Found[]>();
  const unzipped = Readable.fromWeb(res.body as ReadableStream).pipe(createGunzip());
  for await (const row of createInterface({ input: unzipped })) {
    if (!row.startsWith('{')) continue;
    const c = JSON.parse(row) as ScryCard;
    const line = toLine(c);
    if (!line) continue;
    const found: Found = { key: printingKey(c.set, c.collector_number), line, released: c.released_at, digital: c.digital };
    byKey.set(found.key, found);
    for (const n of new Set([c.name, c.name.split(' // ')[0]!].map(normalizeName))) byName.set(n, [...(byName.get(n) ?? []), found]);
  }
  if (byKey.size < 100_000) throw new Error(`only ${byKey.size} pictures in Scryfall's file: cut off?`);
  return { byKey, byName, updated: bulk.updated_at.slice(0, 10) };
}

const load = <T>(f: string): T => JSON.parse(readFileSync(join(DATA, f), 'utf8')) as T;
const cards = load<CardDef[]>('cards.full.json');
const tokens = load<TokenDef[]>('tokens.json');
const ed = loadEditions(join(FORGE_RES, 'editions'), (m) => console.warn(m));
const { byKey, byName, updated } = await scryfall();

const lines = new Set<string>();
const standIns: string[] = [];
const chosen = new Map<string, Found>();
const without: CardDef[] = [];
for (const c of cards) {
  const hit = rankImagePrintings(printingsOf(ed, c)).map((p) => byKey.get(printingKey(p.set, p.collector))).find(Boolean);
  if (!hit) {
    without.push(c);
    continue;
  }
  chosen.set(normalizeName(c.name), hit);
  lines.add(hit.line);
}
const nothing: string[] = [];
for (const c of without) {
  const own = [...(byName.get(normalizeName(c.name)) ?? [])].sort((a, b) => Number(a.digital) - Number(b.digital) || b.released.localeCompare(a.released))[0];
  // "A-" is Arena's rebalanced version of a paper card, "P-" a playtest one
  const like = own ?? chosen.get(normalizeName(c.name.replace(/^[AP]-/, '')));
  if (!like) {
    nothing.push(c.name);
    continue;
  }
  lines.add(like.line);
  standIns.push([`=${c.name}`, like.key, own ? '' : 'B'].join('\t').trimEnd());
}
const tokensWithout: string[] = [];
for (const t of tokens) {
  const hit = rankTokenImages(ed.tokens.get(t.id)).map((p) => byKey.get(printingKey(p.set, p.collector))).find(Boolean);
  if (hit) lines.add(hit.line);
  else tokensWithout.push(t.id);
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
writeFileSync(
  PICTURES_FILE,
  [`# Picture ids from Scryfall's card file of ${updated}. Written by src/fetchPictures.ts; format: src/pictures.ts.`, ...[...lines].sort(byText), ...standIns.sort(byText), ''].join('\n'),
);
console.log(`${lines.size} pictures, ${standIns.length} stand-ins -> ${PICTURES_FILE}`);
console.log(`cards without a picture: ${nothing.length} ${nothing.join('; ')}`);
console.log(`tokens that borrow a painting: ${tokensWithout.length} ${tokensWithout.join(' ')}`);
