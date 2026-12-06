// Pure helpers for the option / card pickers: filtering, sorting, type grouping.
import { parseManaCost } from '../lib/mana';

export function norm(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

/** Every whitespace-separated word of the query must occur in the label; prefix matches sort first. Stable otherwise. */
export function filterOptions<T extends { label: string }>(opts: T[], query: string): T[] {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return opts;
  const scored: { o: T; s: number; i: number }[] = [];
  opts.forEach((o, i) => {
    const l = norm(o.label);
    if (!words.every((w) => l.includes(w))) return;
    scored.push({ o, s: l.startsWith(words[0]!) ? 0 : l.split(/[\s\-]/).some((p) => p.startsWith(words[0]!)) ? 1 : 2, i });
  });
  return scored.sort((a, b) => a.s - b.s || a.i - b.i).map((x) => x.o);
}

/** Move options in `first` (matched case-insensitively against the label) to the front, keeping order otherwise. */
export function prioritize<T extends { label: string }>(opts: T[], first: Iterable<string>): { top: T[]; rest: T[] } {
  const set = new Set([...first].map(norm));
  const top: T[] = [];
  const rest: T[] = [];
  for (const o of opts) (set.has(norm(o.label)) ? top : rest).push(o);
  return { top, rest };
}

export function manaValue(cost: string | null | undefined): number {
  let n = 0;
  for (const s of parseManaCost(cost)) {
    if (s.kind === 'generic') n += s.value ?? 0;
    else if (s.kind === 'x') n += 0;
    else if (s.kind === 'twobrid') n += 2;
    else n += 1;
  }
  return n;
}

export interface PickCard {
  id: string;
  name: string;
  types: string[];
  typeLine: string;
  mv: number;
}

export type CardSort = 'default' | 'name' | 'type' | 'mv';

export const TYPE_ORDER = ['creature', 'planeswalker', 'instant', 'sorcery', 'artifact', 'enchantment', 'battle', 'land'] as const;

export function primaryType(types: string[]): string {
  const t = types.map((x) => x.toLowerCase());
  for (const k of TYPE_ORDER) if (t.includes(k)) return k;
  return 'other';
}

export function filterSortCards(cards: PickCard[], opts: { query?: string; sort?: CardSort; type?: string | null }): PickCard[] {
  let out = cards;
  const words = norm(opts.query ?? '').split(/\s+/).filter(Boolean);
  if (words.length) out = out.filter((c) => {
    const hay = norm(c.name + ' ' + c.typeLine);
    return words.every((w) => hay.includes(w));
  });
  if (opts.type) out = out.filter((c) => primaryType(c.types) === opts.type);
  const sort = opts.sort ?? 'default';
  if (sort === 'default') return out;
  const arr = [...out];
  const byName = (a: PickCard, b: PickCard) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  if (sort === 'name') arr.sort(byName);
  else if (sort === 'mv') arr.sort((a, b) => a.mv - b.mv || byName(a, b));
  else arr.sort((a, b) => TYPE_ORDER.indexOf(primaryType(a.types) as never) - TYPE_ORDER.indexOf(primaryType(b.types) as never) || byName(a, b));
  return arr;
}

export function groupByType(cards: PickCard[]): { type: string; cards: PickCard[] }[] {
  const m = new Map<string, PickCard[]>();
  for (const c of cards) {
    const k = primaryType(c.types);
    m.set(k, [...(m.get(k) ?? []), c]);
  }
  const order = [...TYPE_ORDER, 'other'] as string[];
  return [...m.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([type, cs]) => ({ type, cards: cs }));
}

/** Types present in `cards`, in canonical order, with counts (for the filter chips). */
export function typeCounts(cards: PickCard[]): { type: string; n: number }[] {
  return groupByType(cards).map((g) => ({ type: g.type, n: g.cards.length }));
}
