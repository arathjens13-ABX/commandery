import { suggestManaSplit, validManaPick, type GameView, type ManaPick, type ManaSymbol, type PlayerId } from '@commandery/shared';

export type ManaCounts = Partial<Record<ManaSymbol, number>>;

export const countOf = (c: ManaCounts, sy: ManaSymbol): number => c[sy] ?? 0;
export const countTotal = (c: ManaCounts): number => Object.values(c).reduce((a, n) => a + (n ?? 0), 0);

/** One click picks the answer */
export const pickIsInstant = (pk: ManaPick): boolean => !!pk.oneColor || pk.amount === 1;

export function toCounts(mana: readonly ManaSymbol[]): ManaCounts {
  const out: ManaCounts = {};
  for (const sy of mana) out[sy] = (out[sy] ?? 0) + 1;
  return out;
}

export function toMana(pk: ManaPick, c: ManaCounts): ManaSymbol[] {
  const out: ManaSymbol[] = [];
  for (const sy of pk.colors) for (let i = 0; i < countOf(c, sy); i++) out.push(sy);
  return out;
}

export function pickReady(pk: ManaPick, c: ManaCounts): boolean {
  return validManaPick(pk, toMana(pk, c)) && countTotal(c) === pk.amount;
}

export function stepCount(pk: ManaPick, c: ManaCounts, sy: ManaSymbol, delta: 1 | -1): ManaCounts {
  if (!pk.colors.includes(sy)) return c;
  if (pk.oneColor) return delta > 0 ? { [sy]: pk.amount } : countOf(c, sy) ? {} : c;
  if (delta < 0) {
    if (!countOf(c, sy)) return c;
    return { ...c, [sy]: countOf(c, sy) - 1 };
  }
  if (pk.different && countOf(c, sy) >= 1) return c;
  if (countTotal(c) < pk.amount) return { ...c, [sy]: countOf(c, sy) + 1 };
  let from: ManaSymbol | null = null;
  for (const o of pk.colors) if (o !== sy && countOf(c, o) > 0 && (!from || countOf(c, o) > countOf(c, from))) from = o;
  if (!from) return c;
  return { ...c, [from]: countOf(c, from) - 1, [sy]: countOf(c, sy) + 1 };
}

/** Type a number for one colour */
export function setCount(pk: ManaPick, c: ManaCounts, sy: ManaSymbol, n: number): ManaCounts {
  if (!pk.colors.includes(sy)) return c;
  const others = countTotal(c) - countOf(c, sy);
  const v = Math.max(0, Math.min(pk.amount - others, pk.different ? 1 : pk.amount, Math.trunc(Number.isFinite(n) ? n : 0)));
  if (pk.oneColor) return v > 0 ? { [sy]: pk.amount } : {};
  return { ...c, [sy]: v };
}

/** Everything in one colour. */
export const allOf = (pk: ManaPick, sy: ManaSymbol): ManaCounts => ({ [sy]: pk.amount });

export function evenSplit(pk: ManaPick, colors: readonly ManaSymbol[] = pk.colors): ManaCounts {
  const cols = colors.filter((x) => pk.colors.includes(x));
  if (!cols.length) return {};
  const out: ManaCounts = {};
  if (pk.different) return Object.fromEntries(cols.slice(0, pk.amount).map((sy) => [sy, 1]));
  const base = Math.floor(pk.amount / cols.length);
  let rest = pk.amount - base * cols.length;
  for (const sy of cols) {
    out[sy] = base + (rest > 0 ? 1 : 0);
    if (rest > 0) rest--;
  }
  return out;
}

export function handDemand(view: GameView, player: PlayerId | null | undefined): ManaCounts {
  const out: ManaCounts = {};
  if (!player) return out;
  const z = view.zones[player];
  const ids = [...(z?.hand ?? []), ...(z?.command ?? [])];
  for (const id of ids) {
    const cost = view.objects[id]?.manaCost;
    if (!cost) continue;
    for (const m of cost.matchAll(/\{([^}]+)\}/g)) {
      const parts = m[1]!.split('/').filter((p) => /^[WUBRG]$/.test(p));
      if (!parts.length) continue;
      const w = m[1]!.includes('/') ? 0.5 : 1;
      for (const p of parts) out[p as ManaSymbol] = (out[p as ManaSymbol] ?? 0) + w;
    }
  }
  return out;
}

export function suggestFromHand(pk: ManaPick, demand: ManaCounts): ManaCounts | null {
  if (!pk.colors.some((sy) => countOf(demand, sy) > 0)) return null;
  return toCounts(suggestManaSplit(pk, demand));
}

export function costDemand(cost: string, have: ManaCounts): ManaCounts {
  const need: ManaCounts = {};
  for (const m of cost.matchAll(/\{([^}]+)\}/g)) {
    const sym = m[1]!;
    if (/^[WUBRGC]$/.test(sym)) need[sym as ManaSymbol] = (need[sym as ManaSymbol] ?? 0) + 1;
  }
  for (const [sy, n] of Object.entries(have)) need[sy as ManaSymbol] = Math.max(0, (need[sy as ManaSymbol] ?? 0) - (n ?? 0));
  return need;
}

export const MANA_KEYS: Record<string, ManaSymbol> = { w: 'W', u: 'U', b: 'B', r: 'R', g: 'G', c: 'C' };
export const COLOR_NAME: Record<ManaSymbol, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' };
