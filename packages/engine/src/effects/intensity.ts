// Intensity (Alchemy): "Starting intensity:N" on the card, raised by Intensify, kept by the card wherever it goes.
import { registerEffect, registerValue } from '../registry.js';
import { matchesFilter, filterCtxOf } from '../filters.js';
import { chars } from '../characteristics.js';
import { resolveDefined } from '../defined.js';
import { num } from './util.js';
import type { G } from '../core.js';
import type { GameObject } from '../state.js';

export function intensityOf(g: G, o: GameObject): number {
  if (o.intensity !== undefined) return o.intensity;
  const k = chars(g, o).keywords.find((x) => x.startsWith('Starting intensity:'));
  return k ? Number(k.slice('Starting intensity:'.length)) || 0 : 0;
}

registerValue('Count$Intensity', (ctx) => {
  const o = ctx.source ? ctx.g.obj(ctx.source.id) ?? ctx.source : undefined;
  return o ? intensityOf(ctx.g, o) : 0;
});

registerEffect('Intensify', {
  handledParams: ['AllDefined', 'Defined', 'Amount', 'DefinedDesc'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const amount = p.Amount ? num(ctx, ab, 'Amount', 1) : 1;
    const fc = filterCtxOf(ctx);
    const objs = p.AllDefined
      ? Object.values(g.s.objects).filter((o) => !o.variant && matchesFilter(fc, p.AllDefined, o))
      : resolveDefined(ctx, p.Defined ?? 'Self').objects.map((o) => g.obj(o.id)).filter((o): o is GameObject => !!o);
    for (const o of objs) o.intensity = intensityOf(g, o) + amount;
    if (objs.length) { g.log(`${ctx.sourceName}: ${objs.length === 1 ? 'a card intensifies' : `${objs.length} cards intensify`} by ${amount}.`); g.touch(); }
  },
});
