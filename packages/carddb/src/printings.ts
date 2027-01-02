import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { artFileOf, artPrinting, type ArtFile, type ArtRow } from '@commandery/shared';

export const PRINTINGS_FILE = join(dirname(fileURLToPath(import.meta.url)), '../printings.tsv');

export interface ScryPrinting {
  id: string;
  name: string;
  lang: string;
  layout: string;
  set: string;
  set_name: string;
  collector_number: string;
  released_at: string;
  digital: boolean;
  oversized?: boolean;
  textless?: boolean;
  full_art?: boolean;
  border_color: string;
  frame: string;
  frame_effects?: string[];
  promo_types?: string[];
  illustration_id?: string;
  flavor_name?: string;
  type_line?: string;
  artist?: string;
  card_faces?: { illustration_id?: string; flavor_name?: string }[];
}

export interface Shot {
  key: string;
  painting: string;
  released: string;
  digital: boolean;
  oversized: boolean;
  setName: string;
  /** set/number, picture, marks, year, looks, language, other name, artist */
  line: (painting: number) => string;
}

const NOT_CARDS = new Set(['token', 'double_faced_token', 'art_series', 'emblem', 'front_card', 'vanguard', 'planar', 'scheme']);

/** Universes Beyond */
export const crossover = (c: Pick<ScryPrinting, 'promo_types'>): boolean => !!c.promo_types?.includes('universesbeyond');

/** c crossover, b borderless, s showcase, x extended, f full art, o old frame, u future frame, e etched, t textless */
function looksOf(c: ScryPrinting): string {
  const fx = new Set(c.frame_effects ?? []);
  return [
    crossover(c) && 'c',
    c.border_color === 'borderless' && 'b',
    fx.has('showcase') && 's',
    fx.has('extendedart') && 'x',
    (c.full_art || fx.has('fullart')) && 'f',
    (c.frame === '1993' || c.frame === '1997') && 'o',
    c.frame === 'future' && 'u',
    fx.has('etched') && 'e',
    c.textless && 't',
  ].filter(Boolean).join('');
}

export function shotOf(c: ScryPrinting, marks: string): Shot | null {
  const { lang } = c;
  const basic = /^Basic /.test(c.type_line ?? '');
  const hard = !basic && (lang !== 'en' || c.textless);
  const as = c.flavor_name ?? c.card_faces?.[0]?.flavor_name ?? '';
  const key = `${c.set}/${c.collector_number}`.toLowerCase();
  if (/[|\s]/.test(key)) return null;
  return {
    key,
    painting: c.illustration_id ?? c.card_faces?.[0]?.illustration_id ?? c.id,
    released: c.released_at,
    digital: c.digital,
    oversized: !!c.oversized,
    setName: c.set_name,
    line: (n) =>
      [key, Buffer.from(c.id.replace(/-/g, ''), 'hex').toString('base64url'), marks + (hard ? 'h' : ''), c.released_at.slice(0, 4), n, looksOf(c), lang === 'en' ? '' : lang, as, (c.artist ?? '').replace(/[|\t]/g, ' ')].join('\t'),
  };
}

export const isCard = (c: ScryPrinting): boolean => !NOT_CARDS.has(c.layout);

/** Newest first, paper only, the usual printing always */
export function pickShots(all: Shot[], usual: string | undefined): Shot[] {
  const size = all.filter((s) => !s.oversized || s.key === usual);
  const paper = size.filter((s) => !s.digital || s.key === usual);
  const pool = paper.some((s) => !s.digital) ? paper : size;
  return [...new Map(pool.map((s) => [s.key, s])).values()].sort((a, b) => b.released.localeCompare(a.released) || a.key.localeCompare(b.key, 'en', { numeric: true }));
}

export function writePrintings(byCard: Map<string, Shot[]>, updated: string): void {
  const sets = new Map<string, string>();
  const body: string[] = [];
  for (const id of [...byCard.keys()].sort()) {
    const shots = byCard.get(id)!;
    if (!shots.length) continue;
    const paintings = new Map<string, number>();
    body.push(`=${id}`);
    for (const s of shots) {
      sets.set(s.key.slice(0, s.key.indexOf('/')), s.setName);
      if (!paintings.has(s.painting)) paintings.set(s.painting, paintings.size);
      body.push(s.line(paintings.get(s.painting)!));
    }
  }
  const head = [`# Every printing of each card, from Scryfall's card file of ${updated}. Written by src/fetchPictures.ts; format: src/printings.ts.`, ...[...sets].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, n]) => `@${k}\t${n}`)];
  writeFileSync(PRINTINGS_FILE, [...head, ...body, ''].join('\n'));
}

/** set/number of every crossover printing */
export function loadCrossovers(): Set<string> {
  if (!existsSync(PRINTINGS_FILE)) return new Set();
  const { cards } = parsePrintings(readFileSync(PRINTINGS_FILE, 'utf8'));
  return new Set([...cards.values()].flatMap((rows) => rows.filter((r) => r[3].includes('c')).map((r) => artPrinting(r[0]))));
}

export function parsePrintings(text: string): { sets: Map<string, string>; cards: Map<string, ArtRow[]> } {
  const sets = new Map<string, string>();
  const cards = new Map<string, ArtRow[]>();
  let rows: ArtRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line || line[0] === '#') continue;
    if (line[0] === '@') {
      const [k, n] = line.slice(1).split('\t') as [string, string];
      sets.set(k, n);
    } else if (line[0] === '=') cards.set(line.slice(1), (rows = []));
    else {
      const [key, pic, marks, year, painting, looks, lang, as, artist] = line.split('\t') as [string, string, string, string, string, string, string, string, string];
      const row: ArtRow = [`${key}|${pic}|${marks}|${artist}`, Number(year), Number(painting), looks];
      if (lang || as) row.push(lang);
      if (as) row.push(as);
      rows.push(row);
    }
  }
  return { sets, cards };
}

/** One small file per group of cards */
export function writeArtFiles(outDir: string, known: ReadonlySet<string>): { cards: number; printings: number } {
  const dir = join(outDir, 'art');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const { sets, cards } = parsePrintings(existsSync(PRINTINGS_FILE) ? readFileSync(PRINTINGS_FILE, 'utf8') : '');
  const files = new Map<string, ArtFile>();
  for (let i = 0; i < 256; i++) files.set(i.toString(16).padStart(2, '0'), { sets: {}, cards: {} });
  let printings = 0;
  let n = 0;
  for (const [id, rows] of cards) {
    if (!known.has(id)) continue;
    const f = files.get(artFileOf(id))!;
    f.cards[id] = rows;
    n++;
    printings += rows.length;
    for (const r of rows) {
      const s = r[0].slice(0, r[0].indexOf('/'));
      f.sets[s] = sets.get(s) ?? s.toUpperCase();
    }
  }
  for (const [name, f] of files) writeFileSync(join(dir, `${name}.json`), JSON.stringify(f));
  return { cards: n, printings };
}
