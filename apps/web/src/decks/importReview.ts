// Pure model for the import review step: resolve a parsed list against the card DB, canonicalise names, decide commanders.
import {
  applyCommanders,
  canBeSignature,
  canLead,
  checkPartnerPair,
  FORMATS,
  inferCommanders,
  normalizeName,
  resolveCardName,
  validateDeck,
  type BracketData,
  type ClientCard,
  type DeckList,
  type DeckValidation,
  type FormatId,
  type IgnoredLine,
  type ParseResult,
} from '@commandery/shared';

export type Lookup = (name: string) => ClientCard | undefined;

export interface UnknownLine {
  /** the name as typed */
  name: string;
  count: number;
  /** "did you mean" candidates, best first */
  suggestions: string[];
  /** the user picked a replacement (canonical name) */
  replacedWith?: string;
}

export interface ReviewOptions {
  /** user-chosen commanders (canonical or typed names); null/undefined = auto-detect */
  commanders?: string[] | null;
  /** typed name -> replacement name picked from the suggestions */
  fixes?: Record<string, string>;
  suggestions?: Record<string, string[]>;
  brackets?: BracketData | null;
}

export interface ReviewModel {
  deck: DeckList;
  /** cards (incl. commanders) that were found in the card DB and will be imported */
  matched: number;
  /** total cards the list asked for in the deck (matched + not found), incl. commanders */
  requested: number;
  unknown: UnknownLine[];
  unknownCount: number;
  ignored: IgnoredLine[];
  ignoredCount: number;
  unreadable: string[];
  commanders: string[];
  commanderSource: 'explicit' | 'first-block' | 'sideboard' | 'chosen' | 'none';
  /** matched cards (deck + ignored lines) that could be a commander, for the picker */
  candidates: string[];
  /** Oathbreaker: matched cards that could be a signature spell */
  spells: string[];
  categories: Record<string, string>;
  validation: DeckValidation | null;
  /** names of replaced / skipped unknown cards, for the deck panel's "needs attention" list */
  skipped: { name: string; count: number }[];
  /** a companion found in the list (kept in its own slot, not counted in the 100) */
  companion?: string;
}

const keyOf = normalizeName;

export function buildReview(parsed: ParseResult, lookup: Lookup, opts: ReviewOptions = {}): ReviewModel {
  const fixes = opts.fixes ?? {};
  const sugg = opts.suggestions ?? {};
  const canon = (n: string): string | undefined => resolveCardName(lookup, n)?.name;

  // 1. commanders: user choice > parser/inference
  const inf = inferCommanders(parsed, lookup);
  let wanted: string[];
  let source: ReviewModel['commanderSource'];
  if (opts.commanders) {
    wanted = opts.commanders;
    source = 'chosen';
  } else {
    wanted = inf.commanders;
    source = inf.source;
  }

  // 2. full card pool = the 99 + any parsed commanders (so changing the commander can move them back into the 99)
  const pool = new Map<string, { name: string; count: number }>();
  const add = (n: string, c: number) => {
    const k = keyOf(n);
    const cur = pool.get(k);
    if (cur) cur.count += c;
    else pool.set(k, { name: n, count: c });
  };
  for (const c of parsed.deck.cards) add(c.name, c.count);
  for (const c of parsed.deck.commanders) add(c, 1);
  const withAll: DeckList = { ...parsed.deck, commanders: [], cards: [...pool.values()] };
  // sideboard-sourced commanders are not in the pool; applyCommanders just doesn't remove anything for them
  const raw = applyCommanders(withAll, wanted);

  // 3. resolve + canonicalise (merging names that resolve to the same card)
  const cards = new Map<string, { name: string; count: number }>();
  const unknown: UnknownLine[] = [];
  const skipped: { name: string; count: number }[] = [];
  let unknownCount = 0;
  let matched = 0;
  const put = (name: string, count: number) => {
    const k = keyOf(name);
    const cur = cards.get(k);
    if (cur) cur.count += count;
    else cards.set(k, { name, count });
  };
  for (const e of raw.cards) {
    const hit = canon(e.name);
    if (hit) {
      put(hit, e.count);
      matched += e.count;
      continue;
    }
    const fix = fixes[e.name];
    const fixed = fix ? canon(fix) : undefined;
    if (fixed) {
      put(fixed, e.count);
      matched += e.count;
      unknown.push({ name: e.name, count: e.count, suggestions: sugg[e.name] ?? [], replacedWith: fixed });
      continue;
    }
    unknownCount += e.count;
    unknown.push({ name: e.name, count: e.count, suggestions: sugg[e.name] ?? [] });
    skipped.push({ name: e.name, count: e.count });
  }
  const commanders: string[] = [];
  for (const n of raw.commanders) {
    const hit = canon(n) ?? (fixes[n] ? canon(fixes[n]!) : undefined);
    if (hit) {
      commanders.push(hit);
      matched += 1;
    } else {
      unknownCount += 1;
      unknown.push({ name: n, count: 1, suggestions: sugg[n] ?? [] });
      skipped.push({ name: n, count: 1 });
    }
  }
  const deck: DeckList = { name: parsed.deck.name, format: parsed.deck.format, commanders, cards: [...cards.values()] };

  // categories re-keyed by canonical name
  const categories: Record<string, string> = {};
  for (const e of deck.cards) {
    const orig = [...pool.values()].find((p) => canon(p.name) === e.name);
    const cat = (orig && parsed.categories[keyOf(orig.name)]) ?? parsed.categories[keyOf(e.name)];
    if (cat) categories[keyOf(e.name)] = cat;
  }

  // 4. candidates for the commander picker
  const cand = new Map<string, string>();
  const spellCand = new Map<string, string>();
  const { format } = parsed.deck;
  const consider = (n: string) => {
    const c = resolveCardName(lookup, n);
    if (c && canLead(c, format)) cand.set(c.id, c.name);
    else if (c && format === 'oathbreaker' && canBeSignature(c)) spellCand.set(c.id, c.name);
  };
  for (const e of raw.cards) consider(e.name);
  for (const n of raw.commanders) consider(n);
  for (const ig of parsed.ignored) if (ig.name && (ig.section === 'sideboard' || ig.section === 'companion' || ig.section === 'maybeboard')) consider(ig.name);
  const sorted = (m: Map<string, string>) => [...m.values()].sort((a, b) => a.localeCompare(b));
  const candidates = sorted(cand);

  const validation = opts.brackets !== undefined && opts.brackets !== null && deck.cards.length + deck.commanders.length > 0 ? safeValidate(deck, lookup, opts.brackets) : null;

  const companionLine = parsed.ignored.find((i) => i.section === 'companion' && i.name && canon(i.name));
  const companion = companionLine ? canon(companionLine.name!) : undefined;
  const ignored = companionLine ? parsed.ignored.filter((i) => i !== companionLine) : parsed.ignored;
  const ignoredCount = ignored.reduce((n, i) => n + (i.count ?? 1), 0);
  return {
    deck,
    matched,
    requested: matched + unknownCount,
    unknown,
    unknownCount,
    ignored,
    ignoredCount,
    unreadable: parsed.unknownLines,
    commanders,
    commanderSource: commanders.length ? source : 'none',
    candidates,
    spells: sorted(spellCand),
    categories,
    validation,
    skipped,
    ...(companion ? { companion } : {}),
  };
}

function safeValidate(deck: DeckList, lookup: Lookup, brackets: BracketData): DeckValidation | null {
  try {
    return validateDeck(deck, lookup, brackets);
  } catch {
    return null;
  }
}

/** Can `names` (1 or 2) legally be the commanders? Used by the picker to offer only pairable partners. */
export function canPairNames(lookup: Lookup, a: string, b: string): boolean {
  const ca = resolveCardName(lookup, a);
  const cb = resolveCardName(lookup, b);
  if (!ca || !cb) return false;
  try {
    return checkPartnerPair(ca, cb) === null;
  } catch {
    return false;
  }
}

/** The commanders once the picker's place `idx` holds `name` ('' empties it). A second commander stays only if it can still pair up. */
export function pickLeader(lookup: Lookup, leaders: string[], idx: 0 | 1, name: string): string[] {
  const [first, second] = leaders;
  if (idx === 1) return first ? (name ? [first, name] : [first]) : [];
  if (!name) return [];
  return second && canPairNames(lookup, name, second) ? [name, second] : [name];
}

/** Short human summary: "97 matched, 2 not found, 3 ignored (Sideboard 1, Maybeboard 2)". */
export function summarize(m: ReviewModel): string {
  const parts = [`${m.matched} matched`];
  if (m.unknownCount) parts.push(`${m.unknownCount} not found`);
  if (m.ignoredCount) {
    const by = new Map<string, number>();
    for (const i of m.ignored) by.set(i.section, (by.get(i.section) ?? 0) + (i.count ?? 1));
    parts.push(`${m.ignoredCount} ignored (${[...by.entries()].map(([k, v]) => `${label(k)} ${v}`).join(', ')})`);
  }
  return parts.join(', ');
}

function label(section: string): string {
  return { sideboard: 'Sideboard', maybeboard: 'Maybeboard', companion: 'Companion', tokens: 'Tokens', 'extra-commander': 'Extra commanders' }[section] ?? section;
}
export const ignoredLabel = label;

export interface ValidationNote {
  tone: 'good' | 'info' | 'warn';
  text: string;
  /** tooltip: the full list of rule problems */
  title: string;
}

/** Plain-language summary of the live validation for the import review (a short deck is not an "issue" yet). */
export function describeImportValidation(v: DeckValidation, size: number, format: FormatId = 'commander'): ValidationNote {
  const { name, deckSize, leader } = FORMATS[format];
  if (v.ok) return { tone: 'good', text: `Valid ${name} deck`, title: 'Passes every deck check (size, legality, colour identity).' };
  const sizeErrs = v.errors.filter((e) => /must have exactly/.test(e));
  const other = v.errors.filter((e) => !/must have exactly/.test(e));
  const title = v.errors.join('\n');
  if (!other.length) return { tone: 'info', text: `${size}/${deckSize} cards - you can add the rest in the editor`, title: sizeErrs.join('\n') || `${name} decks have exactly ${deckSize} cards including the ${leader}.` };
  const n = other.length;
  return { tone: 'warn', text: `${n} rule problem${n === 1 ? '' : 's'} to fix${sizeErrs.length ? ` (and ${size}/${deckSize} cards)` : ''} - hover for details`, title };
}
