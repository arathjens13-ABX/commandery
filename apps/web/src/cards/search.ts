// Pure card search index (runs inside a Web Worker in the browser, in-process in tests/fallback).
import { bannedAsCommander, canBeSignature, canLead, legalityIn, normalizeName, type ClientCard, type Color, type FormatId, type SupportLevel } from '@commandery/shared';

export type ColorMode = 'within' | 'includes' | 'exact';
export type SortKey = 'relevance' | 'name' | 'cmc' | 'newest';

export interface SearchQuery {
  text: string;
  colors: Color[];
  colorMode: ColorMode;
  types: string[];
  subtype: string;
  cmcMin: number | null;
  cmcMax: number | null;
  rarity: string[];
  /** Whose banlist `legalOnly`, `commanderOnly`, is:legal and is:commander go by. */
  format: FormatId;
  legalOnly: boolean;
  /** Only cards that can lead a deck of the format. */
  commanderOnly: boolean;
  /** Only cards that can be a signature spell. */
  signatureOnly?: boolean;
  gameChanger: boolean;
  support: SupportLevel | '';
  sort: SortKey;
  desc: boolean;
  offset: number;
  limit: number;
}

export const EMPTY_QUERY: SearchQuery = {
  text: '',
  colors: [],
  colorMode: 'within',
  types: [],
  subtype: '',
  cmcMin: null,
  cmcMax: null,
  rarity: [],
  format: 'commander',
  legalOnly: true,
  commanderOnly: false,
  gameChanger: false,
  support: '',
  sort: 'relevance',
  desc: false,
  offset: 0,
  limit: 60,
};

export interface SearchResult {
  total: number;
  cards: ClientCard[];
  offset: number;
  /** Visible notes about the query, e.g. 'Unknown filter "x:", ignored'. */
  hints?: string[];
  /** "Did you mean" card names when a plain name search found nothing. */
  suggestions?: string[];
}

const COLOR_BIT: Record<string, number> = { W: 1, U: 2, B: 4, R: 8, G: 16 };
export function colorMask(colors: readonly string[]): number {
  let m = 0;
  for (const c of colors) m |= COLOR_BIT[c] ?? 0;
  return m;
}

export interface Entry {
  card: ClientCard;
  name: string;
  oracle: string;
  type: string;
  idMask: number;
  colorMask: number;
  subtypes: string;
  pow: number;
  tou: number;
}

/** Folding used for every search haystack and needle: accents, curly quotes, Æ -> ae, "A / B" -> "a // b", lowercase. */
export const fold = normalizeName;

// ----------------------------------------------------------------- syntax ----
//
// A Scryfall-style subset:
//   plain words / "quoted phrases"   name (also oracle and type) substring
//   n:/name:  o:/oracle:  t:/type:   substring (o: and n: also accept /regex/)
//   c:/color:  id:/identity:/ci:     colors; letters wubrgc, words (white..), guilds/shards/wedges (azorius, esper, ...), m = multicolor
//                                    operators : = >= <= > < != ; for c: ":" means ">=" (contains), for id: ":" means "<=" (fits in)
//   mv/cmc/manavalue                 numeric: = : < > <= >= !=
//   pow/power, tou/toughness         numeric on the front face ("*" never matches)
//   r:/rarity:                       common uncommon rare mythic (also r>=rare)
//   is:                              commander, gamechanger, legendary, legal, partner, partnerwith, background, choosebackground, friendsforever, doctor,
//                                    doctorscompanion, full, partial, manual
//   set:/s:/e:                       the card's primary printing set code
//   !"Sol Ring"                      exact name
//   -x, -(...)                       negation;  a OR b, (a b) OR c   grouping (AND is implicit; OR binds looser)
// Unknown filters produce a visible hint and are ignored.

type Cmp = ':' | '=' | '<' | '>' | '<=' | '>=' | '!=';
type TextField = 'any' | 'name' | 'oracle' | 'type';

export type Atom =
  | { k: 'text'; field: TextField; value: string; re?: RegExp; exact?: boolean }
  | { k: 'color'; id: boolean; op: Cmp; mask: number; special?: 'colorless' | 'multi' }
  | { k: 'num'; stat: 'mv' | 'pow' | 'tou'; op: Cmp; value: number }
  | { k: 'rarity'; op: Cmp; value: number }
  | { k: 'is'; what: string }
  | { k: 'set'; value: string }
  | { k: 'noop' };

export type Node = { t: 'and' | 'or'; kids: Node[] } | { t: 'not'; kid: Node } | { t: 'atom'; atom: Atom };

const RARITY_ORDER = ['common', 'uncommon', 'rare', 'mythic', 'special'];
const WORD_COLORS: Record<string, string> = {
  white: 'w', blue: 'u', black: 'b', red: 'r', green: 'g',
  azorius: 'wu', dimir: 'ub', rakdos: 'br', gruul: 'rg', selesnya: 'gw', orzhov: 'wb', izzet: 'ur', golgari: 'bg', boros: 'rw', simic: 'gu',
  bant: 'gwu', esper: 'wub', grixis: 'ubr', jund: 'brg', naya: 'rgw', abzan: 'wbg', jeskai: 'urw', sultai: 'bgu', mardu: 'rwb', temur: 'gur',
  chaos: 'ubrg', aggression: 'wbrg', altruism: 'wurg', growth: 'wubg', artifice: 'wubr',
};
const IS_KEYS = new Set(['commander', 'gamechanger', 'gc', 'legendary', 'legal', 'partner', 'partnerwith', 'background', 'choosebackground', 'friendsforever', 'doctor', 'doctorscompanion', 'full', 'partial', 'manual']);
const KEYS: Record<string, string> = {
  n: 'name', name: 'name', o: 'oracle', oracle: 'oracle', t: 'type', type: 'type',
  c: 'color', color: 'color', colour: 'color', id: 'identity', identity: 'identity', ci: 'identity', commander: 'identity',
  mv: 'mv', cmc: 'mv', manavalue: 'mv', pow: 'pow', power: 'pow', tou: 'tou', toughness: 'tou',
  r: 'rarity', rarity: 'rarity', is: 'is', set: 'set', s: 'set', e: 'set',
};

export const SYNTAX_HELP =
  'c:wu  id:esper  t:creature  o:"draw a card"  mv<=2  pow>=5  r:mythic  is:commander  is:gamechanger  set:cmm  -t:land  (t:elf or t:druid)  !"Sol Ring"';

function parseColorValue(v: string): { mask: number; special?: 'colorless' | 'multi' } | null {
  let s = v.toLowerCase();
  if (s === 'c' || s === 'colorless') return { mask: 0, special: 'colorless' };
  if (s === 'm' || s === 'multicolor' || s === 'multicolour') return { mask: 0, special: 'multi' };
  if (WORD_COLORS[s]) s = WORD_COLORS[s]!;
  if (!/^[wubrgc]+$/.test(s)) return null;
  return { mask: colorMask(s.toUpperCase().replace(/C/g, '').split('')) };
}

/** Parse a query string to an expression tree plus hints. Never throws. */
export function parseQuery(text: string): { node: Node; hints: string[] } {
  const hints: string[] = [];
  type Tok = { t: '(' | ')' | 'or' } | { t: 'atom'; neg: boolean; atom: Atom } | { t: 'neg(' };
  const toks: Tok[] = [];
  let i = 0;
  const n = text.length;
  const readValue = (): { v: string; quoted: boolean; regex: boolean } => {
    if (text[i] === '"') {
      const end = text.indexOf('"', i + 1);
      const v = text.slice(i + 1, end < 0 ? n : end);
      i = end < 0 ? n : end + 1;
      return { v, quoted: true, regex: false };
    }
    if (text[i] === '/') {
      const end = text.indexOf('/', i + 1);
      if (end > 0) {
        const v = text.slice(i + 1, end);
        i = end + 1;
        return { v, quoted: false, regex: true };
      }
    }
    let j = i;
    while (j < n && !/[\s()]/.test(text[j]!)) j++;
    const v = text.slice(i, j);
    i = j;
    return { v, quoted: false, regex: false };
  };
  while (i < n) {
    const ch = text[i]!;
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '(') { toks.push({ t: '(' }); i++; continue; }
    if (ch === ')') { toks.push({ t: ')' }); i++; continue; }
    let neg = false;
    if (ch === '-' && i + 1 < n && !/\s/.test(text[i + 1]!)) {
      neg = true;
      i++;
      if (text[i] === '(') { toks.push({ t: 'neg(' }); i++; continue; }
    }
    if (text[i] === '!' ) {
      i++;
      const { v } = readValue();
      const fv = fold(v);
      if (fv) toks.push({ t: 'atom', neg, atom: { k: 'text', field: 'name', value: fv, exact: true } });
      continue;
    }
    const km = /^([A-Za-z]+)(<=|>=|!=|:|=|<|>)/.exec(text.slice(i));
    if (km) {
      const key = km[1]!.toLowerCase();
      const op = km[2] as Cmp;
      i += km[0].length;
      const { v, regex } = readValue();
      const kind = KEYS[key];
      const bad = (msg: string) => { hints.push(msg); toks.push({ t: 'atom', neg: false, atom: { k: 'noop' } }); };
      if (!kind) {
        bad(`Unknown filter "${km[1]}${op}", ignored. Supported: c: id: t: o: n: mv: pow: tou: r: is: set:`);
        continue;
      }
      if (v === '') { bad(`"${km[1]}${op}" needs a value, ignored`); continue; }
      let atom: Atom | null = null;
      if (kind === 'name' || kind === 'oracle' || kind === 'type') {
        const field = kind as TextField;
        if (regex) {
          try {
            atom = { k: 'text', field, value: v, re: new RegExp(v, 'i') };
          } catch {
            bad(`Invalid regular expression /${v}/, ignored`);
            continue;
          }
        } else if (fold(v)) atom = { k: 'text', field, value: fold(v) };
      } else if (kind === 'color' || kind === 'identity') {
        const cv = parseColorValue(v);
        if (!cv) { bad(`Unknown color "${v}" in ${km[1]}${op}, ignored`); continue; }
        atom = { k: 'color', id: kind === 'identity', op, ...cv };
      } else if (kind === 'mv' || kind === 'pow' || kind === 'tou') {
        const num = Number(v);
        if (!Number.isFinite(num)) { bad(`"${km[1]}${op}${v}" needs a number, ignored`); continue; }
        atom = { k: 'num', stat: kind, op, value: num };
      } else if (kind === 'rarity') {
        const idx = RARITY_ORDER.indexOf(v.toLowerCase() === 'm' ? 'mythic' : v.toLowerCase() === 'r' ? 'rare' : v.toLowerCase() === 'u' ? 'uncommon' : v.toLowerCase() === 'c' ? 'common' : v.toLowerCase());
        if (idx < 0) { bad(`Unknown rarity "${v}", ignored`); continue; }
        atom = { k: 'rarity', op, value: idx };
      } else if (kind === 'is') {
        const w = v.toLowerCase().replace(/[^a-z]/g, '');
        if (!IS_KEYS.has(w)) { bad(`Unknown "is:${v}", ignored. Supported: ${[...IS_KEYS].join(' ')}`); continue; }
        atom = { k: 'is', what: w === 'gc' ? 'gamechanger' : w };
      } else if (kind === 'set') atom = { k: 'set', value: v.toLowerCase() };
      if (atom) toks.push({ t: 'atom', neg, atom });
      continue;
    }
    // plain word or phrase
    if (text[i] === '"') {
      const { v } = readValue();
      const fv = fold(v);
      if (fv) toks.push({ t: 'atom', neg, atom: { k: 'text', field: 'any', value: fv } });
      continue;
    }
    const { v } = readValue();
    if (!v) { i++; continue; }
    if (!neg && /^or$/i.test(v)) { toks.push({ t: 'or' }); continue; }
    if (!neg && /^and$/i.test(v)) continue;
    const fv = fold(v);
    if (fv) toks.push({ t: 'atom', neg, atom: { k: 'text', field: 'any', value: fv } });
  }
  // recursive descent: or > and > unary
  let p = 0;
  const parseOr = (): Node => {
    const kids: Node[] = [parseAnd()];
    while (toks[p]?.t === 'or') { p++; kids.push(parseAnd()); }
    return kids.length === 1 ? kids[0]! : { t: 'or', kids };
  };
  const parseAnd = (): Node => {
    const kids: Node[] = [];
    for (;;) {
      const tk = toks[p];
      if (!tk || tk.t === ')' || tk.t === 'or') break;
      if (tk.t === '(' || tk.t === 'neg(') {
        p++;
        const inner = parseOr();
        if (toks[p]?.t === ')') p++;
        kids.push(tk.t === 'neg(' ? { t: 'not', kid: inner } : inner);
      } else if (tk.t === 'atom') {
        p++;
        const a: Node = { t: 'atom', atom: tk.atom };
        kids.push(tk.neg ? { t: 'not', kid: a } : a);
      } else p++;
    }
    return kids.length === 1 ? kids[0]! : { t: 'and', kids };
  };
  let node = parseOr();
  while (p < toks.length) { p++; node = { t: 'and', kids: [node, parseOr()] }; } // stray ")"
  return { node, hints };
}

interface Term {
  field: TextField;
  value: string;
  neg: boolean;
}

/** Flat view of the top-level text terms (kept for callers/tests that only need simple "t:x -o:y word" queries). */
export function parseTerms(text: string): Term[] {
  const { node } = parseQuery(text);
  const kids = node.t === 'and' ? node.kids : [node];
  const out: Term[] = [];
  for (const k of kids) {
    const neg = k.t === 'not';
    const a = k.t === 'not' ? k.kid : k;
    if (a.t === 'atom' && a.atom.k === 'text') out.push({ field: a.atom.field, value: a.atom.re ? a.atom.re.source : a.atom.value, neg });
  }
  return out;
}

function cmpNum(a: number, op: Cmp, b: number): boolean {
  if (Number.isNaN(a)) return false;
  switch (op) {
    case ':': case '=': return a === b;
    case '<': return a < b;
    case '>': return a > b;
    case '<=': return a <= b;
    case '>=': return a >= b;
    case '!=': return a !== b;
  }
}
const popcount = (m: number) => ((m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1) + ((m >> 4) & 1));

function cmpMask(c: number, op: Cmp, q: number, identity: boolean): boolean {
  const eff = op === ':' ? (identity ? '<=' : '>=') : op;
  const sup = (c & q) === q;
  const sub = (c & ~q) === 0;
  switch (eff) {
    case '>=': return sup;
    case '<=': return sub;
    case '=': return c === q;
    case '>': return sup && c !== q;
    case '<': return sub && c !== q;
    case '!=': return c !== q;
    default: return false;
  }
}

function atomMatches(e: Entry, a: Atom, format: FormatId): boolean {
  const c = e.card;
  switch (a.k) {
    case 'noop':
      return true;
    case 'text': {
      const test = (hay: string) => (a.re ? a.re.test(hay) : a.exact ? hay === a.value : hay.includes(a.value));
      if (a.exact) return fold(c.name) === a.value || c.faces.some((f) => fold(f.name) === a.value);
      switch (a.field) {
        case 'name': return test(e.name);
        case 'oracle': return test(e.oracle);
        case 'type': return test(e.type);
        default: return test(e.name) || test(e.oracle) || test(e.type);
      }
    }
    case 'color': {
      const m = a.id ? e.idMask : e.colorMask;
      if (a.special === 'colorless') return a.op === '!=' ? m !== 0 : m === 0;
      if (a.special === 'multi') return a.op === '!=' ? popcount(m) < 2 : popcount(m) >= 2;
      return cmpMask(m, a.op, a.mask, a.id);
    }
    case 'num':
      return cmpNum(a.stat === 'mv' ? c.cmc : a.stat === 'pow' ? e.pow : e.tou, a.op, a.value);
    case 'rarity':
      return c.rarity ? cmpNum(RARITY_ORDER.indexOf(c.rarity), a.op, a.value) : false;
    case 'set':
      return (c.image?.scryfallSet ?? '').toLowerCase() === a.value;
    case 'is':
      switch (a.what) {
        case 'commander': return canLead(c, format) && !bannedAsCommander(c, format);
        case 'gamechanger': return c.gameChanger;
        case 'legendary': return c.legendary;
        case 'legal': return legalityIn(c, format) === 'legal';
        case 'full': case 'partial': case 'manual': return c.support === a.what;
        case 'partner': return c.partner?.kind === 'partner';
        case 'partnerwith': return c.partner?.kind === 'partnerWith';
        case 'background': return c.partner?.kind === 'background';
        case 'choosebackground': return c.partner?.kind === 'chooseBackground';
        case 'friendsforever': return c.partner?.kind === 'friendsForever';
        case 'doctor': return c.partner?.kind === 'doctor';
        case 'doctorscompanion': return c.partner?.kind === 'doctorsCompanion';
        default: return true;
      }
  }
}

export function nodeMatches(e: Entry, n: Node, format: FormatId = 'commander'): boolean {
  switch (n.t) {
    case 'atom': return atomMatches(e, n.atom, format);
    case 'not': return !nodeMatches(e, n.kid, format);
    case 'and': return n.kids.every((k) => nodeMatches(e, k, format));
    case 'or': return n.kids.some((k) => nodeMatches(e, k, format));
  }
}

export function cardMatches(e: Entry, q: SearchQuery, node: Node, qMask: number): boolean {
  const c = e.card;
  if (q.legalOnly && legalityIn(c, q.format) !== 'legal') return false;
  if (q.commanderOnly && (!canLead(c, q.format) || bannedAsCommander(c, q.format))) return false;
  if (q.signatureOnly && !canBeSignature(c)) return false;
  if (q.gameChanger && !c.gameChanger) return false;
  if (q.support && c.support !== q.support) return false;
  if (q.types.length && !q.types.some((t) => c.types.includes(t))) return false;
  if (q.rarity.length && (!c.rarity || !q.rarity.includes(c.rarity))) return false;
  if (q.cmcMin != null && c.cmc < q.cmcMin) return false;
  if (q.cmcMax != null && c.cmc > q.cmcMax) return false;
  if (q.subtype && !e.subtypes.includes(fold(q.subtype))) return false;
  if (q.colors.length || q.colorMode === 'exact') {
    if (q.colorMode === 'within') {
      if ((e.idMask & ~qMask) !== 0) return false;
    } else if (q.colorMode === 'includes') {
      if ((e.idMask & qMask) !== qMask) return false;
    } else if (e.idMask !== qMask) return false;
  }
  return nodeMatches(e, node, q.format);
}

// ------------------------------------------------------------------ fuzzy ----

/** Levenshtein distance, giving up (returns max+1) once it must exceed `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

export class CardIndex {
  private entries: Entry[] = [];
  private byId = new Map<string, ClientCard>();
  private byName = new Map<string, ClientCard>();
  private newestOrder: number[] | null = null;

  constructor(cards: ClientCard[] = []) {
    this.load(cards);
  }

  get size(): number {
    return this.entries.length;
  }

  load(cards: ClientCard[]): void {
    this.entries = cards.map((card) => ({
      card,
      name: fold(card.name + ' ' + card.faces.map((f) => f.name).join(' ')),
      oracle: fold(card.faces.map((f) => f.oracle).join('\n')),
      type: fold(card.faces.map((f) => f.typeLine).join(' // ')),
      idMask: colorMask(card.colorIdentity),
      colorMask: colorMask(card.faces[0]?.colors ?? []),
      subtypes: fold(card.subtypes.join(' ')),
      pow: card.faces[0]?.power != null ? Number(card.faces[0].power) : NaN,
      tou: card.faces[0]?.toughness != null ? Number(card.faces[0].toughness) : NaN,
    }));
    this.byId.clear();
    this.byName.clear();
    for (const c of cards) {
      this.byId.set(c.id, c);
      this.byName.set(fold(c.name), c);
    }
    for (const c of cards) for (const f of c.faces) if (!this.byName.has(fold(f.name))) this.byName.set(fold(f.name), c);
    this.newestOrder = null;
  }

  get(id: string): ClientCard | undefined {
    return this.byId.get(id);
  }

  getByName(name: string): ClientCard | undefined {
    const k = fold(name);
    return this.byName.get(k) ?? this.byName.get(k.split(' // ')[0]!);
  }

  /** "Did you mean": up to `limit` card names closest to `text` (prefix/substring hits, then bounded edit distance). */
  suggest(text: string, limit = 3, legalOnly = true, format: FormatId = 'commander'): string[] {
    const orig = fold(text);
    const q = fold(text.replace(/\s*[\(\[{].*$/, '').replace(/\s+x\d*$/i, '') || text);
    if (q.length < 2) return [];
    const max = Math.max(2, Math.floor(q.length * 0.34));
    const scored: { name: string; d: number; len: number }[] = [];
    for (const e of this.entries) {
      if (legalOnly && legalityIn(e.card, format) !== 'legal') continue;
      const full = fold(e.card.name);
      let d = Infinity;
      if (full === orig) continue;
      if (full.startsWith(q)) d = 0.4;
      else if (full.includes(q)) d = 0.8;
      else {
        d = editDistance(q, full, max);
        const parts = full.split(' // ');
        if (parts.length > 1) for (const part of parts) d = Math.min(d, editDistance(q, part, max));
        if (d > max) {
          // multi-word: compare against the same number of leading words of the name (prefix typos)
          const w = full.split(' ').slice(0, q.split(' ').length).join(' ');
          d = Math.min(d, editDistance(q, w, max) + 0.5);
        }
      }
      if (d <= max) scored.push({ name: e.card.name, d, len: full.length });
    }
    scored.sort((a, b) => a.d - b.d || a.len - b.len || (a.name < b.name ? -1 : 1));
    return scored.slice(0, limit).map((s) => s.name);
  }

  all(): ClientCard[] {
    return this.entries.map((e) => e.card);
  }

  search(partial: Partial<SearchQuery>): SearchResult {
    const q: SearchQuery = { ...EMPTY_QUERY, ...partial };
    const { node, hints } = parseQuery(q.text);
    const kids = node.t === 'and' ? node.kids : [node];
    const flat = kids.flatMap((k) => (k.t === 'atom' && k.atom.k === 'text' && !k.atom.exact && !k.atom.re ? [k.atom] : []));
    const first = flat.find((t) => t.field === 'any' || t.field === 'name');
    const plainOnly = node.t !== 'or' && kids.every((k) => k.t === 'atom' && k.atom.k === 'text' && !k.atom.re && (k.atom.field === 'any' || k.atom.field === 'name'));
    const qMask = colorMask(q.colors);
    const hits: { e: Entry; score: number; legal: boolean }[] = [];
    for (const e of this.entries) {
      if (!cardMatches(e, q, node, qMask)) continue;
      let score = 1;
      if (first) {
        if (e.name.startsWith(first.value)) score = 3;
        else if (e.name.includes(first.value)) score = 2;
      }
      hits.push({ e, score, legal: q.legalOnly || legalityIn(e.card, q.format) !== 'not_legal' });
    }
    const sort = q.sort === 'relevance' && !first ? 'name' : q.sort;
    const dir = q.desc ? -1 : 1;
    const nameCmp = (a: Entry, b: Entry) => (a.card.name < b.card.name ? -1 : a.card.name > b.card.name ? 1 : 0);
    hits.sort((a, b) => {
      let r = 0;
      // cards you cannot play (jokes, digital only) go after the ones you can, unless another order was asked for
      if (q.sort === 'relevance') r = Number(b.legal) - Number(a.legal);
      if (r) return r;
      if (sort === 'relevance') r = b.score - a.score || a.e.card.name.length - b.e.card.name.length || nameCmp(a.e, b.e);
      else if (sort === 'name') r = nameCmp(a.e, b.e) * dir;
      else if (sort === 'cmc') r = (a.e.card.cmc - b.e.card.cmc) * dir || nameCmp(a.e, b.e);
      else if (sort === 'newest') {
        const da = a.e.card.releaseDate ?? '';
        const db = b.e.card.releaseDate ?? '';
        // default (desc=false) = newest first
        r = (da < db ? 1 : da > db ? -1 : 0) * (q.desc ? -1 : 1) || nameCmp(a.e, b.e);
      }
      return r;
    });
    const res: SearchResult = { total: hits.length, offset: q.offset, cards: hits.slice(q.offset, q.offset + q.limit).map((h) => h.e.card) };
    if (hints.length) res.hints = hints;
    if (!hits.length && plainOnly && q.text.trim().length >= 3 && q.offset === 0) {
      const sug = this.suggest(q.text, 4, q.legalOnly, q.format);
      if (sug.length) res.suggestions = sug;
    }
    return res;
  }
}
