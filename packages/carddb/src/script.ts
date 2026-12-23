// Parsing of Forge card script files into the Commandery CardDef contract.
import { addImplicitTargets } from '@commandery/shared';
import type { CardFace, CardTypes, Color, Layout, ScriptAbility } from '@commandery/shared';

export type Warn = (msg: string) => void;

const WUBRG: Color[] = ['W', 'U', 'B', 'R', 'G'];

export function wubrgSort(cs: Iterable<Color>): Color[] {
  const set = new Set(cs);
  return WUBRG.filter((c) => set.has(c));
}

// ---------------------------------------------------------------------------
// Mana cost
// ---------------------------------------------------------------------------

/** Convert one Forge mana-cost token ("2", "G", "WU", "2R", "BP", "RWP", "X") to a Scryfall symbol like "{W/U}". */
export function forgeTokenToSymbol(tok: string): string | null {
  const t = tok.trim().replace(/\//g, '');
  if (!t) return null;
  if (/^\d+$/.test(t)) return `{${t}}`;
  if (t === 'X' || t === 'Y' || t === 'Z') return `{${t}}`;
  if (/^[WUBRGCS]$/.test(t)) return `{${t}}`;
  if (/^2[WUBRG]$/.test(t)) return `{2/${t[1]}}`;
  if (/^[WUBRGC]+P?$/.test(t) || /^P[WUBRGC]+$/.test(t)) {
    const phy = t.includes('P');
    const letters = t.replace('P', '').split('');
    return `{${letters.join('/')}${phy ? '/P' : ''}}`;
  }
  return null;
}

/** "2 G G" -> "{2}{G}{G}"; "no cost"/empty -> null. Unknown tokens are reported via warn and dropped. */
export function normalizeManaCost(raw: string | undefined, warn?: Warn): string | null {
  if (raw === undefined) return null;
  const s = raw.trim();
  if (!s || s.toLowerCase() === 'no cost') return null;
  let out = '';
  for (const tok of s.split(/\s+/)) {
    const sym = forgeTokenToSymbol(tok);
    if (sym) out += sym;
    else warn?.(`unknown mana token "${tok}" in "${raw}"`);
  }
  return out || null;
}

export function symbolsOf(cost: string | null): string[] {
  if (!cost) return [];
  return cost.match(/\{[^}]+\}/g) ?? [];
}

/** Mana value contribution of one symbol: X=0, {2/W}=2, phyrexian=1, hybrid=1, generic=n. */
export function symbolCmc(sym: string): number {
  const inner = sym.slice(1, -1);
  if (/^\d+$/.test(inner)) return parseInt(inner, 10);
  if (inner === 'X' || inner === 'Y' || inner === 'Z') return 0;
  const parts = inner.split('/');
  const nums = parts.filter((p) => /^\d+$/.test(p)).map((p) => parseInt(p, 10));
  if (nums.length) return Math.max(...nums);
  return 1;
}

export function costCmc(cost: string | null): number {
  return symbolsOf(cost).reduce((a, s) => a + symbolCmc(s), 0);
}

/** Colors implied by one symbol (hybrid: both; phyrexian: its colour; {2/W}: W; {C} {S} {X} {n}: none). */
export function symbolColors(sym: string): Color[] {
  const inner = sym.slice(1, -1);
  const out: Color[] = [];
  for (const p of inner.split('/')) if ((WUBRG as string[]).includes(p)) out.push(p as Color);
  return out;
}

export function colorsFromSymbols(syms: string[]): Color[] {
  const set = new Set<Color>();
  for (const s of syms) for (const c of symbolColors(s)) set.add(c);
  return wubrgSort(set);
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const SUPERTYPES = new Set(['Basic', 'Legendary', 'Snow', 'World', 'Ongoing', 'Elite', 'Host']);
export const CARD_TYPES = new Set([
  'Artifact',
  'Battle',
  'Creature',
  'Enchantment',
  'Instant',
  'Kindred',
  'Land',
  'Planeswalker',
  'Sorcery',
  'Tribal',
  // non-traditional (kept so subtypes are classified correctly)
  'Plane',
  'Phenomenon',
  'Scheme',
  'Vanguard',
  'Conspiracy',
  'Dungeon',
  'Attraction',
  'Sticker',
  'Contraption',
  'Emblem',
  'Token',
]);
/** Card types that can never be in a Commander deck. */
export const NON_TRADITIONAL = new Set([
  'Plane',
  'Phenomenon',
  'Scheme',
  'Vanguard',
  'Conspiracy',
  'Dungeon',
  'Attraction',
  'Sticker',
  'Contraption',
  'Emblem',
]);
const MULTIWORD_SUBTYPES = ['Time Lord'];

export function classifyTypes(typesLine: string): CardTypes {
  const toks = typesLine.trim().split(/\s+/).filter(Boolean);
  const supertypes: string[] = [];
  const cardTypes: string[] = [];
  const subtypes: string[] = [];
  let i = 0;
  while (i < toks.length && SUPERTYPES.has(toks[i])) supertypes.push(toks[i++]);
  while (i < toks.length && CARD_TYPES.has(toks[i])) cardTypes.push(toks[i++]);
  const rest = toks.slice(i);
  // anything remaining that is a super/card type appearing late (odd ordering) is still classified by name
  for (let j = 0; j < rest.length; j++) {
    const two = rest[j] + ' ' + (rest[j + 1] ?? '');
    if (MULTIWORD_SUBTYPES.includes(two)) {
      subtypes.push(two);
      j++;
    } else subtypes.push(rest[j]);
  }
  return { supertypes, cardTypes, subtypes };
}

export function buildTypeLine(t: CardTypes): string {
  const left = [...t.supertypes, ...t.cardTypes].join(' ');
  return t.subtypes.length ? `${left} — ${t.subtypes.join(' ')}` : left;
}

// ---------------------------------------------------------------------------
// Script lines
// ---------------------------------------------------------------------------

/** Split "A$ x | B$ y" into pairs. A part without `Key$` is appended to the previous value. */
export function parseParams(body: string): { head?: { key: string; value: string }; params: Record<string, string> } {
  // a few scripts drop a space beside the bar ("Card.Self |Execute$")
  const parts = body.split(/ \| |\s?\|\s?(?=[A-Za-z0-9_]+\$ )/);
  const params: Record<string, string> = {};
  let head: { key: string; value: string } | undefined;
  let lastKey: string | null = null;
  parts.forEach((part, idx) => {
    const m = /^([A-Za-z0-9_]+)\$ ?([\s\S]*)$/.exec(part.trim());
    if (m) {
      const [, key, value] = m;
      if (idx === 0) head = { key, value: value.trim() };
      else {
        params[key] = value.trim();
        lastKey = key;
      }
    } else if (lastKey) {
      params[lastKey] = (params[lastKey] + ' | ' + part).trim();
    }
  });
  return { head, params };
}

/** Parse the text after `A:`/`T:`/`S:`/`R:`. */
export function parseScriptLine(line: string, prefix: 'A' | 'T' | 'S' | 'R', warn?: Warn): ScriptAbility | null {
  const { head, params } = parseParams(line);
  if (!head) {
    warn?.(`unparseable ${prefix}: line: ${line.slice(0, 80)}`);
    return null;
  }
  const raw = `${prefix}:${line}`;
  if (prefix === 'A') {
    if (head.key === 'SP' || head.key === 'AB' || head.key === 'DB') {
      return addImplicitTargets({ kind: head.key, api: head.value, params, raw });
    }
    warn?.(`A: line with unexpected head ${head.key}$: ${line.slice(0, 80)}`);
    return null;
  }
  if (prefix === 'R') {
    // Event$ is the first key; keep it in params as well
    const api = head.key === 'Event' ? head.value : (params.Event ?? '');
    return { kind: 'R', api, params: { [head.key]: head.value, ...params }, raw };
  }
  // T / S: Mode$ is the first key
  const api = head.key === 'Mode' ? head.value : (params.Mode ?? '');
  if (!api) warn?.(`${prefix}: line without Mode$: ${line.slice(0, 80)}`);
  return { kind: prefix, api, params: { [head.key]: head.value, ...params }, raw };
}

// ---------------------------------------------------------------------------
// Card file
// ---------------------------------------------------------------------------

export interface RawFace {
  name: string;
  manaCost?: string;
  types: string;
  pt?: string;
  loyalty?: string;
  defense?: string;
  colors?: string;
  keywords: string[];
  a: string[];
  t: string[];
  s: string[];
  r: string[];
  svars: Record<string, string>;
  oracle: string;
  text?: string;
  copyFaceFrom?: string;
  alternateMode?: string;
  meldPair?: string;
  hasAnyLine: boolean;
}

export interface RawCard {
  file: string;
  blocks: RawFace[];
  alternateMode?: string;
  rebalanced: boolean;
  upcoming: boolean;
}

export function splitBlocks(text: string): string[][] {
  const blocks: string[][] = [[]];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+$/, '');
    if (line === 'ALTERNATE' || /^SPECIALIZE:[A-Z]+$/.test(line)) {
      blocks.push([]);
      continue;
    }
    blocks[blocks.length - 1].push(line);
  }
  return blocks;
}

export function parseBlock(lines: string[]): RawFace {
  const f: RawFace = {
    name: '',
    types: '',
    keywords: [],
    a: [],
    t: [],
    s: [],
    r: [],
    svars: {},
    oracle: '',
    hasAnyLine: false,
  };
  for (const line of lines) {
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const key = line.slice(0, i);
    const val = line.slice(i + 1);
    f.hasAnyLine = true;
    switch (key) {
      case 'Name':
        f.name = val.trim();
        break;
      case 'ManaCost':
        f.manaCost = val;
        break;
      case 'Types':
        f.types = val;
        break;
      case 'PT':
        f.pt = val.trim();
        break;
      case 'Loyalty':
        f.loyalty = val.trim();
        break;
      case 'Defense':
        f.defense = val.trim();
        break;
      case 'Colors':
        f.colors = val.trim();
        break;
      case 'K':
        f.keywords.push(val.trim());
        break;
      case 'A':
        f.a.push(val);
        break;
      case 'T':
        f.t.push(val);
        break;
      case 'S':
        f.s.push(val);
        break;
      case 'R':
        f.r.push(val);
        break;
      case 'SVar': {
        const j = val.indexOf(':');
        if (j > 0) f.svars[val.slice(0, j)] = val.slice(j + 1);
        break;
      }
      case 'Oracle':
        f.oracle = val;
        break;
      case 'Text':
        f.text = val;
        break;
      case 'CopyFaceFrom':
        f.copyFaceFrom = val.trim();
        break;
      case 'AlternateMode':
        f.alternateMode = val.trim();
        break;
      case 'MeldPair':
        f.meldPair = val.trim();
        break;
      default:
        break;
    }
  }
  return f;
}

export function parseCardFile(text: string, file: string, rebalanced: boolean, upcoming: boolean): RawCard {
  const blocks = splitBlocks(text)
    .map(parseBlock)
    .filter((b) => b.hasAnyLine);
  return { file, blocks, alternateMode: blocks[0]?.alternateMode, rebalanced, upcoming };
}

export function layoutOf(mode: string | undefined, faceCount: number): Layout {
  switch (mode) {
    case undefined:
      return faceCount > 1 ? 'other' : 'normal';
    case 'DoubleFaced':
      return 'transform';
    case 'Modal':
      return 'modal_dfc';
    case 'Split':
      return 'split';
    case 'Adventure':
      return 'adventure';
    case 'Flip':
      return 'flip';
    case 'Meld':
      return 'meld';
    case 'Omen':
      return 'omen';
    case 'Prepare':
      return 'prepare';
    case 'Specialize':
      return 'specialize';
    case 'Vengeance':
      return 'vengeance';
    default:
      return 'other';
  }
}

const COLOR_WORDS: Record<string, Color> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };

export function parseColorsLine(s: string | undefined): Color[] | null {
  if (s === undefined) return null;
  const out: Color[] = [];
  for (const w of s.split(/[,\s]+/)) {
    const c = COLOR_WORDS[w.toLowerCase()];
    if (c) out.push(c);
  }
  return wubrgSort(out);
}

/** Oracle text: literal "\n" -> newline; planeswalker "[+1]:" -> "+1:". */
export function cleanOracle(s: string): string {
  let t = s.replace(/\\n/g, '\n');
  t = t
    .split('\n')
    .map((ln) => ln.replace(/^\[([+\-−]?(?:\d+|X))\]: ?/, (_m, n: string) => `${n.replace('-', '−')}: `))
    .join('\n');
  return t.trim();
}

export function buildFace(raw: RawFace, warn: Warn): CardFace {
  const types = classifyTypes(raw.types);
  const manaCost = normalizeManaCost(raw.manaCost, (m) => warn(`${raw.name}: ${m}`));
  const syms = symbolsOf(manaCost);
  const indicator = parseColorsLine(raw.colors);
  const devoid = raw.keywords.some((k) => k === 'Devoid');
  let colors: Color[];
  if (indicator) colors = indicator;
  else if (devoid) colors = [];
  else colors = colorsFromSymbols(syms);

  const sub = (arr: string[], p: 'A' | 'T' | 'S' | 'R') =>
    arr
      .map((l) => parseScriptLine(l, p, (m) => warn(`${raw.name}: ${m}`)))
      .filter((x): x is ScriptAbility => x !== null);

  const face: CardFace = {
    name: raw.name,
    manaCost,
    cmc: costCmc(manaCost),
    colors,
    types,
    typeLine: buildTypeLine(types),
    oracle: cleanOracle(raw.oracle),
    keywords: raw.keywords,
    // "AlternateCost$ R T" (Granite Shard: "{3}, {T} or {R}, {T}"): the same ability, offered a second time with the other cost
    abilities: sub(raw.a, 'A').flatMap((x) => (x.params.AlternateCost && x.params.Cost ? [x, { ...x, params: { ...x.params, Cost: x.params.AlternateCost } }] : [x])),
    triggers: sub(raw.t, 'T'),
    statics: sub(raw.s, 'S'),
    replacements: sub(raw.r, 'R'),
    svars: raw.svars,
  };
  if (raw.pt) {
    const k = raw.pt.indexOf('/');
    if (k > 0) {
      face.power = raw.pt.slice(0, k);
      face.toughness = raw.pt.slice(k + 1);
    } else warn(`${raw.name}: bad PT "${raw.pt}"`);
  }
  if (raw.loyalty) face.loyalty = raw.loyalty;
  if (raw.defense) face.defense = raw.defense;
  return face;
}

// ---------------------------------------------------------------------------
// Color identity
// ---------------------------------------------------------------------------

const BASIC_LAND_COLOR: Record<string, Color> = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };

/** Remove parenthesised reminder text. */
export function stripReminder(oracle: string): string {
  let prev: string;
  let t = oracle;
  do {
    prev = t;
    t = t.replace(/\([^()]*\)/g, '');
  } while (t !== prev);
  return t;
}

export function faceIdentity(face: CardFace): Color[] {
  const set = new Set<Color>();
  for (const c of colorsFromSymbols(symbolsOf(face.manaCost))) set.add(c);
  for (const c of face.colors) set.add(c); // indicator (or cost-derived; same thing)
  for (const sym of symbolsOf(stripReminder(face.oracle))) for (const c of symbolColors(sym)) set.add(c);
  if (face.types.cardTypes.includes('Land')) {
    for (const st of face.types.subtypes) {
      const c = BASIC_LAND_COLOR[st];
      if (c) set.add(c);
    }
  }
  return [...set];
}

export function cardIdentity(faces: CardFace[]): Color[] {
  const set = new Set<Color>();
  for (const f of faces) for (const c of faceIdentity(f)) set.add(c);
  return wubrgSort(set);
}
