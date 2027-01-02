import { artPrinting, normalizeName, zoneHeader, type ArtCode, type ClientCard, type DeckList } from '@commandery/shared';
import { autoCategory } from './analysis';

export type ExportStyle = 'plain' | 'moxfield' | 'archidekt';
export const EXPORT_STYLES: { id: ExportStyle; label: string; help: string }[] = [
  { id: 'plain', label: 'Plain text', help: 'Commander / Deck sections, names only. Works everywhere.' },
  { id: 'moxfield', label: 'Moxfield', help: '"1 Sol Ring (CMM) 400" with a Commander section; paste into Moxfield import.' },
  { id: 'archidekt', label: 'Archidekt', help: '"1x Sol Ring (cmm) 400 [Ramp]" with categories; paste into Archidekt import.' },
];

export interface ExportOptions {
  style: ExportStyle;
  setCodes?: boolean;
  categories?: boolean;
  categoryMap?: Record<string, string>;
  companion?: string;
}

type Lookup = (name: string) => ClientCard | undefined;

/** " (CMM) 703" */
export const artSuffix = (art: ArtCode | undefined): string => {
  const [set, num] = art ? artPrinting(art).split('/') : [];
  return set && num ? ` (${set.toUpperCase()}) ${num}` : '';
};

function printing(card: ClientCard | undefined, art?: ArtCode): { set: string; num: string } | null {
  const [set, num] = art ? artPrinting(art).split('/') : [];
  if (set && num) return { set, num };
  const i = card?.image;
  return i?.scryfallSet && i.collectorNumber && !i.borrowed ? { set: i.scryfallSet, num: i.collectorNumber } : null;
}

export function categoryOf(name: string, card: ClientCard | undefined, map?: Record<string, string>): string {
  return map?.[normalizeName(name)] ?? autoCategory(card);
}

export function exportDeck(deck: DeckList, lookup: Lookup, opts: ExportOptions): string {
  const { style } = opts;
  const withSet = style !== 'plain' && opts.setCodes !== false;
  const cat = !!opts.categories;
  const line = (name: string, count: number, tag?: string): string => {
    const card = lookup(name);
    const p = withSet ? printing(card, deck.art?.[card?.id ?? '']) : null;
    if (style === 'archidekt') {
      const base = `${count}x ${name}${p ? ` (${p.set.toLowerCase()}) ${p.num}` : ''}`;
      return tag ? `${base} [${tag}]` : base;
    }
    return `${count} ${name}${p ? ` (${p.set.toUpperCase()}) ${p.num}` : ''}`;
  };
  const out: string[] = [];
  if (deck.commanders.length) {
    out.push(style === 'plain' ? zoneHeader(deck.format) : 'Commander');
    for (const c of deck.commanders) out.push(line(c, 1));
    out.push('');
  }
  const sorted = [...deck.cards].sort((a, b) => a.name.localeCompare(b.name));
  if (style === 'archidekt' || !cat) {
    out.push('Deck');
    for (const c of sorted) out.push(line(c.name, c.count, style === 'archidekt' && cat ? categoryOf(c.name, lookup(c.name), opts.categoryMap) : undefined));
  } else {
    const groups = new Map<string, DeckList['cards']>();
    for (const c of sorted) {
      const k = categoryOf(c.name, lookup(c.name), opts.categoryMap);
      groups.set(k, [...(groups.get(k) ?? []), c]);
    }
    const keys = [...groups.keys()].sort((a, b) => (a === 'Lands' ? 1 : 0) - (b === 'Lands' ? 1 : 0) || a.localeCompare(b));
    keys.forEach((k, i) => {
      if (i) out.push('');
      out.push(`// ${k} (${groups.get(k)!.reduce((n, c) => n + c.count, 0)})`);
      for (const c of groups.get(k)!) out.push(line(c.name, c.count));
    });
  }
  if (opts.companion) {
    out.push('', 'Companion', line(opts.companion, 1));
  }
  return out.join('\n') + '\n';
}
