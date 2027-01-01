import type { ManaSymbol, PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';
import { chars } from './characteristics.js';

export type ManaKindTally = Record<string, Partial<Record<ManaSymbol, number>>>;

export function manaKindsOf(g: G, o: GameObject): string[] {
  const c = chars(g, o);
  const out: string[] = [];
  for (const t of ['Treasure', 'Cave', 'Desert']) if (c.subtypes.includes(t)) out.push(t);
  if (c.supertypes.some((s) => s.toLowerCase() === 'snow')) out.push('Snow');
  if (c.types.includes('creature')) out.push('Creature');
  // Shadow the Hedgehog
  if (c.types.includes('artifact')) out.push('Artifact');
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
