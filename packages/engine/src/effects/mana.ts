import type { ManaSymbol, ScriptAbility } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import type { Ctx } from '../registry.js';
import { evalNum } from '../values.js';
import { chars } from '../characteristics.js';
import { MANA_SYMBOLS } from '../mana.js';

const COLORS: ManaSymbol[] = ['W', 'U', 'B', 'R', 'G'];
const NAME: Record<string, ManaSymbol> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', colorless: 'C' };

function commanderIdentity(ctx: Ctx): ManaSymbol[] {
  const g = ctx.g;
  const s = new Set<ManaSymbol>();
  for (const key of g.player(ctx.controller).commanderKeys) {
    const d = g.db.byId.get(key.slice(key.indexOf(':') + 1));
    if (d) for (const c of d.colorIdentity) s.add(c);
  }
  return COLORS.filter((c) => s.has(c));
}

function options(ctx: Ctx, ab: ScriptAbility): ManaSymbol[][] | null {
  const p = ab.params;
  const prod = (p.Produced ?? '').trim();
  const amount = p.Amount !== undefined ? Math.max(0, evalNum(ctx, p.Amount)) : 1;
  const repeat = (sy: ManaSymbol[]): ManaSymbol[][] => sy.map((x) => Array(amount).fill(x) as ManaSymbol[]);
  if (!prod) return null;
  if (prod === 'Any') return repeat(COLORS);
  if (prod.startsWith('Combo')) {
    const rest = prod.slice(5).trim();
    let colors: ManaSymbol[];
    if (rest === 'Any') colors = COLORS;
    else if (rest === 'ColorIdentity') {
      colors = commanderIdentity(ctx);
      if (colors.length === 0) colors = ['C'];
    } else colors = rest.split(/\s+/).map((x) => x.toUpperCase() as ManaSymbol).filter((x) => MANA_SYMBOLS.includes(x));
    if (!colors.length) return null;
    if (amount <= 1) return repeat(colors);
    // multisets of size `amount`
    const out: ManaSymbol[][] = [];
    const rec = (start: number, cur: ManaSymbol[]) => {
      if (cur.length === amount) { out.push([...cur]); return; }
      for (let i = start; i < colors.length; i++) { cur.push(colors[i]); rec(i, cur); cur.pop(); }
    };
    rec(0, []);
    return out.slice(0, 30);
  }
  if (prod === 'Chosen') {
    const c = ctx.source?.chosen.color;
    return c ? [Array(amount).fill(c) as ManaSymbol[]] : null;
  }
  // fixed output(s): "G", "C", "G G", "W U"
  const syms = prod.split(/\s+/).map((x) => (NAME[x.toLowerCase()] ?? x.toUpperCase()) as ManaSymbol);
  if (!syms.every((x) => MANA_SYMBOLS.includes(x))) return null;
  const out: ManaSymbol[] = [];
  for (let i = 0; i < amount; i++) out.push(...syms);
  return [out];
}

registerEffect('Mana', {
  handledParams: ['Produced', 'Intrinsic', 'Amount', 'RestrictValid', 'ExtraManaRestriction', 'Defined', 'ValidTgts', 'AILogic'],
  aiKind: 'ramp',
  manaOptions: options,
  *resolve(ctx, ab) {
    const opts = options(ctx, ab);
    if (!opts || !opts.length) return;
    const choice = Math.min(ctx.manaChoice ?? 0, opts.length - 1);
    const pool = ctx.g.player(ctx.controller).mana;
    for (const sy of opts[choice]) pool[sy]++;
    ctx.g.touch();
  },
});
void chars;
