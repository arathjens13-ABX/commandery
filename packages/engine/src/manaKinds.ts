// "Mana from a Treasure / snow source / Cave / Desert / this card": the pool only counts colours, so the units that came
// from those sources are tallied beside it and spent first (that is what the player wants from them).
import type { ManaSymbol, PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';
import { chars } from './characteristics.js';

export type ManaKindTally = Record<string, Partial<Record<ManaSymbol, number>>>;

/** The kinds of source `o` is, as far as any card cares. Read before activating: a Treasure is gone afterwards. */
export function manaKindsOf(g: G, o: GameObject): string[] {
  const c = chars(g, o);
  const out: string[] = [];
  for (const t of ['Treasure', 'Cave', 'Desert']) if (c.subtypes.includes(t)) out.push(t);
  if (c.supertypes.some((s) => s.toLowerCase() === 'snow')) out.push('Snow');
  if (c.types.includes('creature')) out.push('Creature');
  // "if mana from CARDNAME was spent to cast it"
  if (c.triggers.some((t) => t.raw.includes('ManaFromCard'))) out.push(`card:${o.id}`);
  return out;
}

export function tagMana(g: G, player: PlayerId, kinds: string[], before: Record<ManaSymbol, number>): void {
  const p = g.player(player);
  for (const sy of Object.keys(before) as ManaSymbol[]) {
    const d = p.mana[sy] - before[sy];
    if (d <= 0) continue;
    for (const k of kinds) { const t = ((p.manaKinds ??= {})[k] ??= {}); t[sy] = (t[sy] ?? 0) + d; }
  }
}

/** Take the spent units off the tallies. Call with the pool as it was just before paying. */
export function spendKinds(g: G, player: PlayerId, pool: Record<ManaSymbol, number>, used: Record<ManaSymbol, number>): Record<string, number> | undefined {
  const p = g.player(player);
  if (!p.manaKinds) return undefined;
  const out: Record<string, number> = {};
  for (const [k, t] of Object.entries(p.manaKinds)) {
    for (const sy of Object.keys(used) as ManaSymbol[]) {
      const have = Math.min(t[sy] ?? 0, pool[sy]);
      const n = Math.min(have, used[sy]);
      if (n > 0) out[k] = (out[k] ?? 0) + n;
      if (t[sy] !== undefined) t[sy] = have - n;
    }
  }
  return Object.keys(out).length ? out : undefined;
}
