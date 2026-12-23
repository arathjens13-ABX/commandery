// Mana cost parsing and mana pool helpers.
import type { ManaPool, ManaSymbol, Color } from '@commandery/shared';

export const MANA_SYMBOLS: ManaSymbol[] = ['W', 'U', 'B', 'R', 'G', 'C'];

export function emptyPool(): ManaPool {
  return { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
}
export function poolTotal(p: ManaPool): number {
  return p.W + p.U + p.B + p.R + p.G + p.C;
}

/** One requirement "slot" of a mana cost. */
export type CostSlot =
  | { t: 'generic'; n: number }
  | { t: 'color'; c: Color }
  | { t: 'colorless' } // {C}: needs colorless mana
  | { t: 'snow' } // {S}: any mana from a snow source (approximated: any mana)
  | { t: 'hybrid'; opts: Color[] | ('C' | Color)[] } // {W/U}, {C/W}
  | { t: 'twobrid'; c: Color } // {2/W}
  | { t: 'phyrexian'; opts: Color[] } // {G/P}, {G/W/P}
  | { t: 'x' };

export interface ParsedCost {
  slots: CostSlot[];
  cmc: number; // with X = 0
  hasX: boolean;
}

const SYM_RE = /\{([^}]+)\}/g;

/** Parse "{2}{G}{W/U}{G/P}{X}" style costs (as normalised by the card database). */
export function parseManaCost(cost: string | null | undefined): ParsedCost {
  const slots: CostSlot[] = [];
  let cmc = 0;
  let hasX = false;
  if (!cost) return { slots, cmc, hasX };
  let generic = 0;
  for (const m of cost.matchAll(SYM_RE)) {
    const s = m[1].toUpperCase();
    if (/^\d+$/.test(s)) {
      generic += parseInt(s, 10);
      cmc += parseInt(s, 10);
    } else if (s === 'X' || s === 'Y' || s === 'Z') {
      slots.push({ t: 'x' });
      hasX = true;
    } else if ('WUBRG'.includes(s) && s.length === 1) {
      slots.push({ t: 'color', c: s as Color });
      cmc += 1;
    } else if (s === 'C') {
      slots.push({ t: 'colorless' });
      cmc += 1;
    } else if (s === 'S') {
      slots.push({ t: 'snow' });
      cmc += 1;
    } else if (/^2\/[WUBRG]$/.test(s)) {
      slots.push({ t: 'twobrid', c: s[2] as Color });
      cmc += 2;
    } else if (/^[WUBRG](\/[WUBRG])?\/P$/.test(s)) {
      slots.push({ t: 'phyrexian', opts: s.split('/').filter((x) => x !== 'P') as Color[] });
      cmc += 1;
    } else if (/^[WUBRGC]\/[WUBRGC]$/.test(s)) {
      slots.push({ t: 'hybrid', opts: s.split('/') as Color[] });
      cmc += 1;
    } else {
      // unknown symbol (e.g. {H/P} etc.) treat as generic 1 so nothing silently becomes free
      generic += 1;
      cmc += 1;
    }
  }
  if (generic > 0) slots.unshift({ t: 'generic', n: generic });
  return { slots, cmc, hasX };
}

/** Forge `ManaCost:` / `Cost$` style ("2 G", "X R", "1 W/U") to Scryfall style "{2}{G}". */
export function forgeManaToBraces(s: string): string {
  return s
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => `{${t}}`)
    .join('');
}

export function slotsToText(slots: CostSlot[], x = 0): string {
  let out = '';
  for (const s of slots) {
    switch (s.t) {
      case 'generic':
        out += `{${s.n}}`;
        break;
      case 'color':
        out += `{${s.c}}`;
        break;
      case 'colorless':
        out += '{C}';
        break;
      case 'snow':
        out += '{S}';
        break;
      case 'hybrid':
        out += `{${s.opts.join('/')}}`;
        break;
      case 'twobrid':
        out += `{2/${s.c}}`;
        break;
      case 'phyrexian':
        out += `{${s.opts.join('/')}/P}`;
        break;
      case 'x':
        out += x > 0 ? `{${x}}` : '{X}';
        break;
    }
  }
  return out;
}

/** Replace X slots by generic. */
/** "Spend only black mana on X" (XColor$ Black / R): the colour X has to be paid with. */
export function xColor(name: string | undefined): Color | undefined {
  if (!name) return undefined;
  return ({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', w: 'W', u: 'U', b: 'B', r: 'R', g: 'G' } as const)[name.toLowerCase()];
}

export function resolveX(slots: CostSlot[], x: number, color?: Color): CostSlot[] {
  const out: CostSlot[] = [];
  let gen = 0;
  for (const s of slots) {
    if (s.t === 'x') { if (color) for (let i = 0; i < x; i++) out.push({ t: 'color', c: color }); else gen += x; }
    else if (s.t === 'generic') gen += s.n;
    else out.push(s);
  }
  if (gen > 0) out.unshift({ t: 'generic', n: gen });
  return out;
}

export function addGeneric(slots: CostSlot[], n: number): CostSlot[] {
  if (n === 0) return slots;
  const out = slots.map((s) => ({ ...s }));
  const g = out.find((s) => s.t === 'generic') as { t: 'generic'; n: number } | undefined;
  if (g) g.n = Math.max(0, g.n + n);
  else if (n > 0) out.unshift({ t: 'generic', n });
  return out.filter((s) => !(s.t === 'generic' && s.n <= 0));
}
