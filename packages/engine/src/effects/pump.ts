import { registerEffect } from '../registry.js';
import { addEffect, durationFromForge } from '../effectsUtil.js';
import { subjects, num } from './util.js';
import { matchesFilter, filterCtxFor } from '../filters.js';
import type { Mods } from '../state.js';

function modsFrom(ctx: Parameters<typeof num>[0], ab: Parameters<typeof num>[1]): Mods {
  const m: Mods = {};
  const p = ab.params;
  if (p.NumAtt !== undefined) m.addPower = num(ctx, ab, 'NumAtt', 0);
  if (p.NumDef !== undefined) m.addToughness = num(ctx, ab, 'NumDef', 0);
  if (p.KW) m.addKeywords = p.KW.split(/\s*&\s*/).map((s) => s.trim()).filter(Boolean);
  return m;
}

const PUMP_PARAMS = ['NumAtt', 'NumDef', 'KW', 'Defined', 'ValidTgts', 'Duration', 'IsCurse', 'RememberObjects'];

registerEffect('Pump', {
  handledParams: PUMP_PARAMS,
  aiKind: 'pump',
  *resolve(ctx, ab) {
    const objs = subjects(ctx, ab, 'Self').objects.filter((o) => ctx.g.obj(o.id));
    if (!objs.length) return;
    const mods = modsFrom(ctx, ab);
    addEffect(ctx.g, { controller: ctx.controller, source: ctx.source?.id, duration: durationFromForge(ab.params.Duration), objs: objs.map((o) => o.id), mods, untilPlayer: ctx.controller });
  },
});

registerEffect('PumpAll', {
  handledParams: ['NumAtt', 'NumDef', 'KW', 'ValidCards', 'Duration', 'IsCurse', 'ValidDescription'],
  aiKind: 'pump',
  *resolve(ctx, ab) {
    const fc = filterCtxFor(ctx.g, ctx.controller, ctx.source, ctx.svars);
    fc.remembered = ctx.remembered;
    const objs = ctx.g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.ValidCards ?? 'Creature', o));
    if (!objs.length) return;
    addEffect(ctx.g, { controller: ctx.controller, source: ctx.source?.id, duration: durationFromForge(ab.params.Duration), objs: objs.map((o) => o.id), mods: modsFrom(ctx, ab), untilPlayer: ctx.controller });
  },
});
