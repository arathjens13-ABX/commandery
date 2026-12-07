import { registerEffect } from '../registry.js';
import { addEffect, durationFromForge } from '../effectsUtil.js';
import { subjects, num } from './util.js';
import { CARD_TYPES, COLOR_NAME } from '../characteristics.js';
import type { Mods } from '../state.js';
import type { Color } from '@commandery/shared';
import { matchesFilter, filterCtxFor } from '../filters.js';

function build(ctx: Parameters<typeof num>[0], ab: Parameters<typeof num>[1]): Mods {
  const p = ab.params;
  const m: Mods = {};
  if (p.Power !== undefined) m.setPower = num(ctx, ab, 'Power', 0);
  if (p.Toughness !== undefined) m.setToughness = num(ctx, ab, 'Toughness', 0);
  if (p.Types) {
    const items = p.Types.split(',').map((x) => x.trim());
    m.addTypes = items.filter((t) => CARD_TYPES.has(t.toLowerCase())).map((t) => t.toLowerCase());
    m.addSubtypes = items.filter((t) => !CARD_TYPES.has(t.toLowerCase()));
  }
  if (p.RemoveTypes) m.removeTypes = p.RemoveTypes.split(',').map((x) => x.trim().toLowerCase());
  if (p.RemoveCreatureTypes === 'True') m.removeCreatureTypes = true;
  if (p.Colors) {
    const cols = p.Colors.split(',').map((x) => COLOR_NAME[x.trim().toLowerCase()]).filter((x): x is Color => !!x);
    if (p.OverwriteColors === 'True') m.setColors = cols; else m.addColors = cols;
  }
  if (p.Keywords) m.addKeywords = p.Keywords.split(/\s*&\s*/).map((x) => x.trim());
  if (p.RemoveKeywords) m.removeKeywords = p.RemoveKeywords.split(/\s*&\s*/).map((x) => x.trim());
  return m;
}
const PARAMS = ['Power', 'Toughness', 'Types', 'RemoveTypes', 'RemoveCreatureTypes', 'Colors', 'OverwriteColors', 'Keywords', 'RemoveKeywords', 'Duration', 'Defined', 'ValidTgts', 'RememberAnimated', 'Permanent'];

registerEffect('Animate', {
  handledParams: PARAMS,
  *resolve(ctx, ab) {
    const objs = subjects(ctx, ab, 'Self').objects.filter((o) => ctx.g.obj(o.id));
    if (!objs.length) return;
    const dur = ab.params.Permanent === 'True' ? 'forever' : durationFromForge(ab.params.Duration);
    addEffect(ctx.g, { controller: ctx.controller, source: ctx.source?.id, duration: dur, objs: objs.map((o) => o.id), mods: build(ctx, ab), untilPlayer: ctx.controller });
  },
});
registerEffect('AnimateAll', {
  handledParams: [...PARAMS, 'ValidCards'],
  *resolve(ctx, ab) {
    const fc = filterCtxFor(ctx.g, ctx.controller, ctx.source, ctx.svars);
    fc.x = ctx.x;
    if (!fc.targets) fc.targets = ctx.targets;
    if (!fc.remembered) fc.remembered = ctx.remembered;
    const objs = ctx.g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.ValidCards ?? 'Creature', o));
    if (!objs.length) return;
    addEffect(ctx.g, { controller: ctx.controller, source: ctx.source?.id, duration: durationFromForge(ab.params.Duration), objs: objs.map((o) => o.id), mods: build(ctx, ab), untilPlayer: ctx.controller });
  },
});
