import { artFileOf, artPrinting, normalizeName, readArt, type ArtCode, type ArtFile, type ArtRow, type ClientCard, type DeckList } from '@commandery/shared';

export interface Printing {
  code: ArtCode;
  setName: string;
  year: number;
  painting: number;
  looks: string;
  lang?: string;
  as?: string;
  artist: string;
  hard: boolean;
}

const files = new Map<string, Promise<ArtFile>>();

async function load(name: string): Promise<ArtFile> {
  const r = await fetch(`/data/art/${name}.json`, { signal: AbortSignal.timeout?.(15_000) });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as ArtFile;
}

function file(cardId: string): Promise<ArtFile> {
  const name = artFileOf(cardId);
  let f = files.get(name);
  if (!f) {
    f = load(name);
    files.set(name, f);
    f.catch(() => files.delete(name));
  }
  return f;
}

export const toPrinting = ([code, year, painting, looks, lang, as]: ArtRow, sets: Record<string, string>): Printing => {
  const a = readArt(code);
  return { code, year, painting, looks, setName: sets[code.slice(0, code.indexOf('/'))] ?? '', artist: a?.pic.artist ?? '', hard: !!a?.hard, ...(lang ? { lang } : {}), ...(as ? { as } : {}) };
};

export async function printingsOf(cardId: string): Promise<Printing[]> {
  const f = await file(cardId);
  return (f.cards[cardId] ?? []).map((r) => toPrinting(r, f.sets));
}

const LOOKS: [mark: string, label: string][] = [
  ['b', 'Borderless'],
  ['f', 'Full art'],
  ['s', 'Showcase'],
  ['x', 'Extended art'],
  ['o', 'Old frame'],
  ['u', 'Future frame'],
  ['e', 'Etched'],
  ['t', 'No rules text'],
  ['c', 'Crossover'],
];
const LANGS: Record<string, string> = {
  ja: 'Japanese', es: 'Spanish', fr: 'French', it: 'Italian', de: 'German', pt: 'Portuguese', ru: 'Russian', ko: 'Korean', zhs: 'Chinese', zht: 'Chinese', ph: 'Phyrexian', tlh: 'Klingon', qya: 'Elvish', dw: 'Dwarvish', la: 'Latin', grc: 'Greek', he: 'Hebrew', ar: 'Arabic', sa: 'Sanskrit',
};
export const looksOf = (p: Printing): string[] => [...LOOKS.filter(([m]) => p.looks.includes(m)).map(([, l]) => l), ...(p.lang ? [LANGS[p.lang] ?? 'Another language'] : [])];

/** One of each painting and look */
export function distinct(all: Printing[], keep: ReadonlySet<string>): Printing[] {
  const seen = new Set<string>();
  const key = (p: Printing) => `${p.painting}|${p.looks}|${p.lang ?? ''}|${p.as ?? ''}`;
  for (const p of all) if (keep.has(artPrinting(p.code))) seen.add(key(p));
  return all.filter((p) => {
    if (keep.has(artPrinting(p.code))) return true;
    const k = key(p);
    return !seen.has(k) && !!seen.add(k);
  });
}

const ASK = 60;

/** Art for the printings an imported list names */
export async function artFromList(printings: Record<string, string>, deck: DeckList, lookup: (name: string) => ClientCard | undefined): Promise<Record<string, ArtCode>> {
  const want: string[] = [];
  const named = new Map<string, string>();
  for (const [name, p] of Object.entries(printings)) {
    const c = lookup(name);
    if (c) named.set(c.id, p);
  }
  for (const name of new Set([...deck.commanders, ...deck.cards.map((c) => c.name)])) {
    const c = lookup(name);
    const p = c && (named.get(c.id) ?? printings[normalizeName(name)]);
    if (!c || !p) continue;
    if (c.image && !c.image.borrowed && `${c.image.scryfallSet}/${c.image.collectorNumber}`.toLowerCase() === p.toLowerCase()) continue;
    want.push(`${c.id}:${p}`);
  }
  const parts = Array.from({ length: Math.ceil(want.length / ASK) }, (_, i) => want.slice(i * ASK, (i + 1) * ASK));
  const got = await Promise.all(
    parts.map(async (part) => {
      const r = await fetch(`/api/art?want=${encodeURIComponent(part.join(','))}`, { signal: AbortSignal.timeout?.(10_000) });
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as Record<string, ArtCode>;
    }),
  );
  return Object.assign({}, ...got) as Record<string, ArtCode>;
}

