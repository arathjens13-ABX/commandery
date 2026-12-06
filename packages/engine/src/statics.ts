// Queries over non-Continuous static abilities (CantAttack, ReduceCost, ...). Handlers registered under statics/.
import type { PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';
import { chars } from './characteristics.js';
import { getStatic, type StaticCtx } from './registry.js';
import { conditionOk, ctxForSource } from './values.js';

/** All active static lines with the given Mode$ and their contexts. */
export function activeStatics(g: G, mode: string): StaticCtx[] {
  const out: StaticCtx[] = [];
  const scan = (o: GameObject) => {
    if (o.phasedOut) return;
    const c = chars(g, o);
    for (const st of c.statics) {
      // Forge allows comma lists: Mode$ CantAttack,CantBlock is parsed by WS-A as api = 'CantAttack,CantBlock'
      const modes = st.api.split(',');
      if (!modes.includes(mode)) continue;
      const zone = (st.params.EffectZone ?? 'Battlefield').toLowerCase();
      if (zone !== 'all' && !zone.split(',').includes(o.zone)) continue;
      if (!conditionOk(ctxForSource(g, o, c.svars), st.params)) continue;
      out.push({ g, source: o, controller: o.controller, st, svars: c.svars });
    }
  };
  for (const id of g.s.battlefield) { const o = g.s.objects[id]; if (o) scan(o); }
  for (const p of g.s.seatOrder) for (const id of g.s.lists[p].command) { const o = g.s.objects[id]; if (o) scan(o); }
  return out;
}

/** True if any active static of `mode` applies to `subject`. */
export function queryStatic(g: G, mode: string, subject: GameObject | PlayerId | null, extra?: Record<string, unknown>): boolean {
  for (const sc of activeStatics(g, mode)) {
    const h = getStatic(mode);
    if (h?.applies && h.applies(sc, subject, extra)) return true;
  }
  return false;
}
/** Sum of amounts of all applicable statics (ReduceCost etc). */
export function staticAmount(g: G, mode: string, subject: GameObject | PlayerId | null, extra?: Record<string, unknown>): number {
  let t = 0;
  for (const sc of activeStatics(g, mode)) {
    const h = getStatic(mode);
    if (h?.amount) t += h.amount(sc, subject, extra);
  }
  return t;
}
