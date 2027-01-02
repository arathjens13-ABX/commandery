import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';
import { normalizeName, tokenArtId } from '@commandery/shared';
import type { CardDef, TokenDef } from '@commandery/shared';
import { loadEditions, printingsOf, rankImagePrintings, rankTokenImages } from './editions.js';
import { PICTURES_FILE, printingKey } from './pictures.js';
import { crossover, isCard, pickShots, shotOf, writePrintings, type ScryPrinting, type Shot } from './printings.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FORGE_RES = resolve(process.env.FORGE_RES ?? join(HERE, '../../../vendor/forge/forge-gui/res'));
const DATA = resolve(process.env.CARDDB_OUT ?? join(HERE, '../../../data/generated'));
const HEADERS = { 'User-Agent': 'commandery-carddb/1.0', Accept: 'application/json' };

interface ScryCard extends Omit<ScryPrinting, 'card_faces'> {
  image_status: string;
  image_uris?: { normal?: string };
  card_faces?: { image_uris?: { normal?: string }; illustration_id?: string; flavor_name?: string }[];
}
interface Found {
  key: string;
  line: string;
  released: string;
  digital: boolean;
  crossover: boolean;
}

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

async function scryfall(): Promise<{ byKey: Map<string, Found>; byName: Map<string, Found[]>; shots: Map<string, Shot>; shotsByName: Map<string, Shot[]>; updated: string }> {
  const list = (await (await fetch('https://api.scryfall.com/bulk-data', { headers: HEADERS })).json()) as { data: { type: string; updated_at: string; jsonl_download_uri: string }[] };
  const bulk = list.data.find((d) => d.type === 'default_cards');
  if (!bulk) throw new Error('Scryfall lists no default_cards file');
  const res = await fetch(bulk.jsonl_download_uri, { headers: HEADERS });
  if (!res.ok || !res.body) throw new Error(`${bulk.jsonl_download_uri}: ${res.status}`);
  const byKey = new Map<string, Found>();
  const byName = new Map<string, Found[]>();
  const shots = new Map<string, Shot>();
  const shotsByName = new Map<string, Shot[]>();
  const unzipped = Readable.fromWeb(res.body as ReadableStream).pipe(createGunzip());
  for await (const row of createInterface({ input: unzipped })) {
    if (!row.startsWith('{')) continue;
    const c = JSON.parse(row) as ScryCard;
    const line = toLine(c);
    if (!line) continue;
    const found: Found = { key: printingKey(c.set, c.collector_number), line, released: c.released_at, digital: c.digital, crossover: crossover(c) };
    byKey.set(found.key, found);
    for (const n of new Set([c.name, c.name.split(' // ')[0]!].map(normalizeName))) byName.set(n, [...(byName.get(n) ?? []), found]);
    const shot = shotOf(c, line.split('\t')[2]!);
    if (!shot) continue;
    shots.set(found.key, shot);
    if (!isCard(c)) continue;
    for (const n of new Set([c.name, c.name.split(' // ')[0]!].map(normalizeName))) {
      const same = shotsByName.get(n);
      if (same) same.push(shot);
      else shotsByName.set(n, [shot]);
    }
  }
  if (byKey.size < 100_000) throw new Error(`only ${byKey.size} pictures in Scryfall's file: cut off?`);
  return { byKey, byName, shots, shotsByName, updated: bulk.updated_at.slice(0, 10) };
}

const load = <T>(f: string): T => JSON.parse(readFileSync(join(DATA, f), 'utf8')) as T;
const cards = load<CardDef[]>('cards.full.json');
const tokens = load<TokenDef[]>('tokens.json');
const ed = loadEditions(join(FORGE_RES, 'editions'), (m) => console.warn(m));
const { byKey, byName, shots, shotsByName, updated } = await scryfall();
const isCrossover = (set: string, collector: string) => !!byKey.get(printingKey(set, collector))?.crossover;

const lines = new Set<string>();
const standIns: string[] = [];
const chosen = new Map<string, Found>();
const without: CardDef[] = [];
for (const c of cards) {
  const hit = rankImagePrintings(printingsOf(ed, c), isCrossover).map((p) => byKey.get(printingKey(p.set, p.collector))).find(Boolean);
  if (!hit) {
    without.push(c);
    continue;
  }
  chosen.set(normalizeName(c.name), hit);
  lines.add(hit.line);
}
const nothing: string[] = [];
for (const c of without) {
  const own = [...(byName.get(normalizeName(c.name)) ?? [])].sort((a, b) => Number(a.digital) - Number(b.digital) || Number(a.crossover) - Number(b.crossover) || b.released.localeCompare(a.released))[0];
  const like = own ?? chosen.get(normalizeName(c.name.replace(/^[AP]-/, '')));
  if (!like) {
    nothing.push(c.name);
    continue;
  }
  if (own) chosen.set(normalizeName(c.name), own);
  lines.add(like.line);
  standIns.push([`=${c.name}`, like.key, own ? '' : 'B'].join('\t').trimEnd());
}
const tokensWithout: string[] = [];
for (const t of tokens) {
  const hit = rankTokenImages(ed.tokens.get(t.id), isCrossover).map((p) => byKey.get(printingKey(p.set, p.collector))).find(Boolean);
  if (hit) lines.add(hit.line);
  else tokensWithout.push(t.id);
}

const printings = new Map<string, Shot[]>();
for (const c of cards) {
  const usual = chosen.get(normalizeName(c.name))?.key;
  const own =
    shotsByName.get(normalizeName(c.name)) ??
    shotsByName.get(normalizeName(c.faces[0]!.name)) ??
    // Rick, Steadfast Leader
    printingsOf(ed, c).map((p) => shots.get(printingKey(p.set, p.collector))).filter((s): s is Shot => !!s);
  const shown = usual ? shots.get(usual) : undefined;
  printings.set(c.id, pickShots(shown ? [...own, shown] : own, usual));
}
for (const t of tokens) {
  const own = rankTokenImages(ed.tokens.get(t.id), isCrossover).map((p) => shots.get(printingKey(p.set, p.collector))).filter((s): s is Shot => !!s);
  printings.set(tokenArtId(t.id), pickShots(own, own[0]?.key));
}
writePrintings(printings, updated);

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
writeFileSync(
  PICTURES_FILE,
  [`# Picture ids from Scryfall's card file of ${updated}. Written by src/fetchPictures.ts; format: src/pictures.ts.`, ...[...lines].sort(byText), ...standIns.sort(byText), ''].join('\n'),
);
console.log(`${lines.size} pictures, ${standIns.length} stand-ins -> ${PICTURES_FILE}`);
console.log(`cards without a picture: ${nothing.length} ${nothing.join('; ')}`);
console.log(`tokens that borrow a painting: ${tokensWithout.length} ${tokensWithout.join(' ')}`);
