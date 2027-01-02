import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeName, type CardDef } from '@commandery/shared';

export interface Printing {
  set: string; // lowercase scryfall code
  code: string; // Forge's own code for the edition
  setName: string;
  setType: string;
  date: string; // YYYY-MM-DD or ''
  collector: string;
  rarity: string; // C U R M S L ...
  section: string;
}

export interface TokenPrinting {
  set: string;
  setType: string;
  date: string;
  collector: string;
}

export interface EditionData {
  printings: Map<string, Printing[]>;
  tokens: Map<string, TokenPrinting[]>;
  editionCount: number;
  missingScryfallCode: string[];
}

export const NON_PAPER_TYPES = new Set(['Funny', 'Online', 'Other']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function loadEditions(dir: string, warn: (m: string) => void): EditionData {
  const printings = new Map<string, Printing[]>();
  const tokens = new Map<string, TokenPrinting[]>();
  const missing: string[] = [];
  let n = 0;
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.txt')).sort()) {
    let text: string;
    try {
      text = readFileSync(join(dir, file), 'utf8');
    } catch (e) {
      warn(`edition ${file}: ${(e as Error).message}`);
      continue;
    }
    n++;
    const meta: Record<string, string> = {};
    let section = '';
    const lines: { section: string; line: string }[] = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const h = /^\[(.+)\]$/.exec(line);
      if (h) {
        section = h[1].toLowerCase();
        continue;
      }
      if (section === 'metadata') {
        const i = line.indexOf('=');
        if (i > 0) meta[line.slice(0, i)] = line.slice(i + 1).trim();
      } else lines.push({ section, line });
    }
    const code = meta.Code;
    if (!code) {
      warn(`edition ${file}: no Code`);
      continue;
    }
    let scry = meta.ScryfallCode;
    if (!scry) {
      scry = code;
      missing.push(file);
    }
    scry = scry.toLowerCase();
    const tokenSet = (meta.TokensCode || 't' + scry).toLowerCase();
    const setType = meta.Type ?? 'Unknown';
    const date = DATE_RE.test(meta.Date ?? '') ? meta.Date : '';
    for (const { section: sec, line } of lines) {
      if (sec === 'tokens') {
        const m = /^(\S+)\s+(\S+)(?:\s+@.*)?$/.exec(line);
        if (!m) continue;
        const arr = tokens.get(m[2]) ?? [];
        arr.push({ set: tokenSet, setType, date, collector: m[1] });
        tokens.set(m[2], arr);
        continue;
      }
      if (sec === 'other') continue;
      const m = /^(\S+)\s+([A-Z])\s+(.+)$/.exec(line);
      if (!m) continue;
      let name = m[3];
      const at = name.lastIndexOf(' @');
      if (at >= 0) name = name.slice(0, at);
      name = name.trim();
      if (!name || name.includes('|')) continue;
      const key = normalizeName(name);
      const p: Printing = { set: scry, code, setName: meta.Name ?? code, setType, date, collector: m[1], rarity: m[2], section: sec };
      const arr = printings.get(key);
      if (arr) arr.push(p);
      else printings.set(key, [p]);
    }
  }
  return { printings, tokens, editionCount: n, missingScryfallCode: missing };
}

export function isPaperLegalPrinting(p: Printing): boolean {
  return !NON_PAPER_TYPES.has(p.setType) && p.section !== 'rebalanced';
}

function collectorQuality(c: string): number {
  return /^\d+[a-z★]?$/.test(c) ? 0 : 1;
}

const POOR_PICTURES: Record<string, (collector: string) => boolean> = {
  fca: (c) => c === '52',
  // Magic Online promos
  prm: () => true,
  // Captain N'ghathrod
  sld: (c) => c === '2183',
  // The Hobbit Eternal: The Reaver Cleaver, Mox Amber
  hoc: (c) => { const n = parseInt(c, 10); return n >= 93 && n <= 96; },
};

/** Every printing of a card. */
export function printingsOf(ed: EditionData, card: Pick<CardDef, 'name' | 'layout' | 'faces'>): Printing[] {
  const names = [card.name, card.faces[0]!.name, ...(card.layout === 'split' ? card.faces.map((f) => f.name) : [])];
  return [...new Set(names.map(normalizeName))].flatMap((k) => ed.printings.get(k) ?? []);
}

export type IsCrossover = (set: string, collector: string) => boolean;

/** Universes Beyond: only when Magic has no paper printing of its own */
function crossoverLast<P extends { set: string; setType: string; date: string; collector: string }>(ps: P[], isCrossover: IsCrossover, skip: (p: P) => boolean = () => false): (p: P) => number {
  const today = new Date().toISOString().slice(0, 10);
  const own = ps.some((p) => !NON_PAPER_TYPES.has(p.setType) && p.date <= today && !skip(p) && !isCrossover(p.set, p.collector));
  return (p) => (own && isCrossover(p.set, p.collector) ? 1 : 0);
}

export function rankImagePrintings(ps: Printing[], isCrossover: IsCrossover): Printing[] {
  const tier = (p: Printing): number => {
    const good = !NON_PAPER_TYPES.has(p.setType);
    if (p.section === 'cards' && good && !['Collector_Edition', 'Boxed_Set', 'Promo'].includes(p.setType)) return 0;
    if (p.section === 'cards' && good) return 1;
    if (good && p.section !== 'rebalanced') return 2;
    if (p.section === 'cards') return 3;
    return 4;
  };
  const today = new Date().toISOString().slice(0, 10);
  const future = (p: Printing) => (p.date > today ? 1 : 0);
  const usual = ps.some((p) => p.section === 'cards' && ['C', 'U', 'R', 'L'].includes(p.rarity));
  const showcase = (p: Printing) => (usual && (p.rarity === 'M' || p.rarity === 'S') ? 1 : POOR_PICTURES[p.set.toLowerCase()]?.(p.collector) ? 1 : 0);
  const crossover = crossoverLast(ps, isCrossover, (p) => p.section === 'rebalanced' || !!POOR_PICTURES[p.set.toLowerCase()]?.(p.collector));
  return [...ps].sort(
    (a, b) =>
      future(a) - future(b) ||
      crossover(a) - crossover(b) ||
      showcase(a) - showcase(b) ||
      tier(a) - tier(b) ||
      collectorQuality(a.collector) - collectorQuality(b.collector) ||
      (b.date || '').localeCompare(a.date || '') ||
      a.set.localeCompare(b.set),
  );
}

export function rankTokenImages(ps: TokenPrinting[] | undefined, isCrossover: IsCrossover): TokenPrinting[] {
  if (!ps?.length) return [];
  const today = new Date().toISOString().slice(0, 10);
  const future = (p: TokenPrinting) => (p.date > today ? 1 : 0);
  const crossover = crossoverLast(ps, isCrossover);
  const good = ps.filter((p) => !NON_PAPER_TYPES.has(p.setType));
  const pool = good.length ? good : ps;
  const by = (a: TokenPrinting, b: TokenPrinting) => future(a) - future(b) || crossover(a) - crossover(b) || (b.date || '').localeCompare(a.date || '') || a.set.localeCompare(b.set);
  return [...[...pool].sort(by), ...ps.filter((p) => !pool.includes(p)).sort(by)];
}

export function rarityOf(code: string): 'common' | 'uncommon' | 'rare' | 'mythic' | 'special' | undefined {
  switch (code) {
    case 'C':
    case 'L':
      return 'common';
    case 'U':
      return 'uncommon';
    case 'R':
      return 'rare';
    case 'M':
      return 'mythic';
    case 'S':
      return 'special';
    default:
      return undefined;
  }
}
