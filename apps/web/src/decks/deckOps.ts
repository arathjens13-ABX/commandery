// Pure deck manipulation helpers (unit-tested).
import { commandZoneSize, FORMATS, normalizeName, type ClientCard, type DeckList, type FormatId } from '@commandery/shared';
import { autoCategory } from './analysis';

export interface SavedDeck extends DeckList {
  id: string;
  updatedAt: number;
  /** normalized card name -> category (from import tags / headers). Web-only, additive. */
  categories?: Record<string, string>;
  /** simple folder / tag for the library */
  folder?: string;
  /** where the deck was imported from, for "re-import" */
  source?: { site: 'archidekt' | 'moxfield'; id: string; url?: string };
  /** last known validation result, so the library can show a badge without resolving every deck */
  check?: { ok: boolean; errors: number; at: number };
  /** cards from an import that were not found in the card DB (shown in the deck panel with a one-click fix) */
  skipped?: { name: string; count: number }[];
  /** companion: its own slot, never counted in the 100 and never sent to the server (web-only, additive) */
  companion?: string;
}

export type ImportedDeck = DeckList & { categories?: Record<string, string>; source?: SavedDeck['source']; check?: SavedDeck['check']; folder?: string; skipped?: SavedDeck['skipped']; companion?: string };

/** A deck from outside this page (backup file, account), or null when it is not one. Unknown fields are dropped. */
export function readDeck(raw: unknown, id: string): SavedDeck | null {
  const r = raw as Partial<SavedDeck> | null;
  if (!r || typeof r !== 'object' || typeof r.name !== 'string' || !Array.isArray(r.commanders) || !Array.isArray(r.cards)) return null;
  const lines = (v: unknown[]) =>
    (v as { name: string; count: number }[]).filter((c) => c && typeof c.name === 'string' && Number.isFinite(c.count) && c.count > 0).map((c) => ({ name: c.name.slice(0, 200), count: Math.max(1, Math.min(999, Math.trunc(c.count))) }));
  const src = r.source;
  const format: FormatId = typeof r.format === 'string' && Object.hasOwn(FORMATS, r.format) ? r.format : 'commander';
  return {
    id,
    name: r.name.slice(0, 200),
    format,
    commanders: r.commanders.filter((c): c is string => typeof c === 'string').slice(0, commandZoneSize(format)),
    cards: lines(r.cards),
    updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : Date.now(),
    ...(r.categories && typeof r.categories === 'object' ? { categories: r.categories } : {}),
    ...(typeof r.folder === 'string' ? { folder: r.folder } : {}),
    ...(src && (src.site === 'archidekt' || src.site === 'moxfield') && typeof src.id === 'string' ? { source: { site: src.site, id: src.id, ...(typeof src.url === 'string' ? { url: src.url } : {}) } } : {}),
    ...(r.check && typeof r.check.ok === 'boolean' && typeof r.check.errors === 'number' ? { check: { ok: r.check.ok, errors: r.check.errors, at: Number(r.check.at) || 0 } } : {}),
    ...(Array.isArray(r.skipped) && r.skipped.length ? { skipped: lines(r.skipped) } : {}),
    ...(typeof r.companion === 'string' && r.companion ? { companion: r.companion.slice(0, 200) } : {}),
  };
}

export function toDeckList(d: SavedDeck): DeckList {
  return { name: d.name, format: d.format, commanders: [...d.commanders], cards: d.cards.map((c) => ({ ...c })) };
}

export function deckSize(d: DeckList): number {
  return d.commanders.length + d.cards.reduce((n, c) => n + c.count, 0);
}

/** The same cards and commanders, whatever the order or the deck's name. */
export function sameDeck(a: DeckList, b: DeckList): boolean {
  // two-faced cards may be stored by their front name or by both
  const key = (n: string) => normalizeName(n.split('//')[0]!);
  const list = (d: DeckList) => {
    const counts = new Map<string, number>();
    for (const c of d.cards) counts.set(key(c.name), (counts.get(key(c.name)) ?? 0) + c.count);
    return JSON.stringify([d.commanders.map(key).sort(), [...counts].sort(([x], [y]) => (x < y ? -1 : 1))]);
  };
  return a.format === b.format && list(a) === list(b);
}

export function countOf(d: DeckList, name: string): number {
  const k = name.toLowerCase();
  return d.cards.find((c) => c.name.toLowerCase() === k)?.count ?? 0;
}

/** Add `count` copies, capped at `maxCopies` (999 = unlimited). Returns the same deck if unchanged. */
export function addCard<T extends DeckList>(d: T, name: string, count = 1, maxCopies = 1): T {
  const k = name.toLowerCase();
  const idx = d.cards.findIndex((c) => c.name.toLowerCase() === k);
  if (idx >= 0) {
    const cur = d.cards[idx]!;
    const next = Math.min(maxCopies, cur.count + count);
    if (next === cur.count) return d;
    const cards = d.cards.slice();
    cards[idx] = { ...cur, count: next };
    return { ...d, cards };
  }
  return { ...d, cards: [...d.cards, { name, count: Math.min(maxCopies, count) }] };
}

export function removeCard<T extends DeckList>(d: T, name: string, count = 1): T {
  const k = name.toLowerCase();
  const idx = d.cards.findIndex((c) => c.name.toLowerCase() === k);
  if (idx < 0) return d;
  const cur = d.cards[idx]!;
  const cards = d.cards.slice();
  if (cur.count - count <= 0) cards.splice(idx, 1);
  else cards[idx] = { ...cur, count: cur.count - count };
  return { ...d, cards };
}

export function setCardCount<T extends DeckList>(d: T, name: string, count: number): T {
  const k = name.toLowerCase();
  const cards = d.cards.filter((c) => c.name.toLowerCase() !== k);
  if (count > 0) cards.push({ name, count });
  return { ...d, cards };
}

export interface CommanderPlan {
  action: 'noop' | 'set' | 'pair' | 'replace';
  /** what the command zone holds then */
  commanders: string[];
  /** cards that would be removed from it (only for 'replace') */
  replaced: string[];
}

const no = () => false;

/**
 * What putting a card in the command zone would do, so the UI can say so or offer Undo before it replaces something.
 * `canPair(a, b)`: two commanders may lead a deck together. `isSpell`: this card can only be an Oathbreaker's signature spell; there is
 * one for each Oathbreaker, and they are listed after them.
 * - an empty place: the card takes it ('pair' beside a first commander)
 * - otherwise it replaces what is there: commanders replace commanders, signature spells replace signature spells
 */
export function planSetCommander(d: DeckList, name: string, canPair: (existing: string, next: string) => boolean, isSpell: (name: string) => boolean = no): CommanderPlan {
  const k = name.toLowerCase();
  if (d.commanders.some((c) => c.toLowerCase() === k)) return { action: 'noop', commanders: d.commanders, replaced: [] };
  const leaders = d.commanders.filter((c) => !isSpell(c));
  const spells = d.commanders.filter(isSpell);
  const places = (n: string[]) => Math.max(1, n.length);
  if (isSpell(name)) {
    const kept = spells.slice(0, places(leaders) - 1);
    const replaced = spells.slice(kept.length);
    return { action: replaced.length ? 'replace' : 'set', commanders: [...leaders, ...kept, name], replaced };
  }
  if (leaders.length === 1 && canPair(leaders[0]!, name)) return { action: 'pair', commanders: [leaders[0]!, name, ...spells], replaced: [] };
  const kept = spells.slice(0, 1);
  return { action: leaders.length ? 'replace' : 'set', commanders: [name, ...kept], replaced: [...leaders, ...spells.slice(1)] };
}

/** Put a card in the command zone as `planSetCommander` says. Any copy of it in the rest of the deck is removed. */
export function setCommander<T extends DeckList>(d: T, name: string, canPair: (existing: string, next: string) => boolean, isSpell?: (name: string) => boolean): T {
  const plan = planSetCommander(d, name, canPair, isSpell);
  if (plan.action === 'noop') return d;
  const k = name.toLowerCase();
  return { ...d, commanders: plan.commanders, cards: d.cards.filter((c) => c.name.toLowerCase() !== k) };
}

export function removeCommander<T extends DeckList>(d: T, name: string): T {
  const k = name.toLowerCase();
  return { ...d, commanders: d.commanders.filter((c) => c.toLowerCase() !== k) };
}

export const TYPE_ORDER = ['Commander', 'Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land', 'Other'] as const;
export type TypeGroup = (typeof TYPE_ORDER)[number];

export function primaryType(card: ClientCard | undefined): TypeGroup {
  if (!card) return 'Other';
  const t = card.types;
  if (t.includes('land')) return 'Land'; // MDFC land/spell and artifact lands go with lands
  for (const g of ['creature', 'planeswalker', 'battle', 'instant', 'sorcery', 'artifact', 'enchantment'] as const) {
    if (t.includes(g)) return (g[0]!.toUpperCase() + g.slice(1)) as TypeGroup;
  }
  return 'Other';
}

export interface DeckGroup {
  /** group label (a card type, a mana value, or a category) */
  type: string;
  count: number;
  rows: { name: string; count: number; card?: ClientCard }[];
}

export type GroupMode = 'type' | 'mv' | 'category';

export function groupDeck(d: DeckList, lookup: (name: string) => ClientCard | undefined, mode: GroupMode = 'type', categories?: Record<string, string>): DeckGroup[] {
  const map = new Map<string, DeckGroup>();
  for (const c of d.cards) {
    const card = lookup(c.name);
    let key: string;
    if (mode === 'mv') key = !card ? 'Unknown' : card.types.includes('land') ? 'Lands' : card.cmc >= 7 ? '7+' : String(Math.floor(card.cmc));
    else if (mode === 'category') key = categories?.[normalizeName(c.name)] ?? autoCategory(card);
    else key = primaryType(card);
    const g = map.get(key) ?? { type: key, count: 0, rows: [] };
    g.count += c.count;
    g.rows.push({ name: c.name, count: c.count, card });
    map.set(key, g);
  }
  let keys = [...map.keys()];
  if (mode === 'type') keys = (TYPE_ORDER as readonly string[]).filter((t) => map.has(t));
  else if (mode === 'mv') keys.sort((a, b) => rank(a) - rank(b));
  else keys.sort((a, b) => (a === 'Lands' ? 1 : 0) - (b === 'Lands' ? 1 : 0) || a.localeCompare(b));
  const out = keys.map((k) => map.get(k)!);
  for (const g of out) g.rows.sort((a, b) => (a.card?.cmc ?? 0) - (b.card?.cmc ?? 0) || a.name.localeCompare(b.name));
  return out;
}
function rank(k: string): number {
  return k === 'Lands' ? 98 : k === 'Unknown' ? 99 : k === '7+' ? 7 : Number(k);
}

/** Mana curve of nonland cards: index 0..7 (7 = 7+). */
export function manaCurve(d: DeckList, lookup: (name: string) => ClientCard | undefined): number[] {
  const curve = new Array(8).fill(0) as number[];
  for (const c of d.cards) {
    const card = lookup(c.name);
    if (!card || card.types.includes('land')) continue;
    curve[Math.min(7, Math.floor(card.cmc))]! += c.count;
  }
  return curve;
}

export function sanitizeDeckName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled deck';
}

/** Goldfish helper: deterministic shuffle (mulberry32) so tests are stable; seed random in the UI. */
export function seededShuffle<T>(arr: readonly T[], seed: number): T[] {
  const a = arr.slice();
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Expand a deck into a flat list of names (no commanders) for goldfishing. */
export function expandDeck(d: DeckList): string[] {
  const out: string[] = [];
  for (const c of d.cards) for (let i = 0; i < c.count; i++) out.push(c.name);
  return out;
}

/** "Name", "Name (2)", "Name (3)"... — case-insensitive unique among `existing`. */
/**
 * A deck still carrying its default name ("New deck", "New deck (2)") or the name we gave it from its previous commander(s)
 * is renamed after its new commander(s); a name the user typed is never touched.
 */
export function autoNameAfterCommander<T extends { name: string; commanders: string[] }>(before: T, after: T, otherNames: string[]): string {
  if (after.commanders.length === 0) return after.name;
  const generic = /^new deck(?: \(\d+\))?$/i.test(before.name.trim());
  const prevAuto = before.commanders.length > 0 && before.name.trim() === before.commanders.join(' + ') || /^(.*) \(\d+\)$/.test(before.name.trim()) && before.commanders.length > 0 && before.name.trim().startsWith(before.commanders.join(' + ') + ' (');
  if (!generic && !prevAuto) return after.name;
  const want = after.commanders.join(' + ');
  if (want === before.name.trim()) return after.name;
  return uniqueDeckName(otherNames, want);
}

export function uniqueDeckName(existing: string[], base: string): string {
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  const b = sanitizeDeckName(base);
  if (!taken.has(b.toLowerCase())) return b;
  for (let i = 2; i < 1000; i++) {
    const n = `${b} (${i})`;
    if (!taken.has(n.toLowerCase())) return n;
  }
  return b;
}

const GENERIC_NAMES = new Set(['', 'imported deck', 'new deck', 'untitled deck', 'deck']);
/** Default name for an imported list: its own name, else the commander(s), else "Imported deck". */
export function defaultDeckName(list: DeckList): string {
  const n = (list.name ?? '').trim();
  if (!GENERIC_NAMES.has(n.toLowerCase())) return n;
  if (list.commanders.length) return list.commanders.join(' + ');
  return 'Imported deck';
}

export function timeAgo(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(ts).toLocaleDateString();
}

/** Search query (in our syntax) that lists cards the given commander can be paired with, or null if it has no pairing ability. */
export function partnerQuery(card: ClientCard | undefined): { query: string; label: string } | null {
  const p = card?.partner;
  if (!p) return null;
  switch (p.kind) {
    case 'partner': return { query: 'is:partner', label: 'Partner' };
    case 'partnerWith': return { query: `!"${p.name}"`, label: `Partner with ${p.name}` };
    case 'friendsForever': return { query: 'is:friendsforever', label: 'Friends forever' };
    case 'chooseBackground': return { query: 'is:background', label: 'Background' };
    case 'background': return { query: 'is:choosebackground', label: 'commander with Choose a Background' };
    case 'doctor': return { query: 'is:doctorscompanion', label: "Doctor's companion" };
    case 'doctorsCompanion': return { query: 'is:doctor', label: 'Doctor' };
    case 'other': return { query: `o:"${p.text.replace(/"/g, '')}"`, label: p.text };
  }
}
