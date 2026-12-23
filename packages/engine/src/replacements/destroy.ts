// Replacement `Event$ Destroy`: "if CARDNAME would be destroyed, regenerate it" (the Holy Nimbus), "... instead sacrifice this Aura and
// that land gains indestructible" (the Emergences), Dr. McCoy's counters. Asked by ops.destroyObject before any shield is used.
import { registerReplacement, registerEffect } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { ctxFor, runChain } from '../resolve.js';
import { matchesFilter, filterCtxFor } from '../filters.js';
import { queryStatic } from '../statics.js';
import { subjects } from '../effects/util.js';
import { regenerate } from '../ops.js';

registerReplacement('Destroy', {
  handledParams: ['ActiveZones', 'ValidCard', 'ReplaceWith', 'Regeneration', 'Description'],
  applies(rc, ev) {
    const p = rc.repl.params;
    if (!p.ReplaceWith || !ev.card || !svarAbility(rc.svars, p.ReplaceWith)) return false;
    const o = rc.g.obj(ev.card);
    if (!o) return false;
    if (p.Regeneration === 'True' && (ev.extra?.noRegen || queryStatic(rc.g, 'CantRegenerate', o))) return false;
    return !p.ValidCard || matchesFilter(filterCtxFor(rc.g, rc.controller, rc.source, rc.svars), p.ValidCard, o);
  },
  *apply(rc, ev) {
    const sub = svarAbility(rc.svars, rc.repl.params.ReplaceWith)!;
    const ctx = ctxFor(rc.g, { controller: rc.controller, source: rc.source, svars: rc.svars, event: ev });
    ctx.scratch.replacedCard = rc.g.obj(ev.card!);
    yield* runChain(ctx, sub, rc.repl.params.ReplaceWith!);
    return { ev, prevented: true };
  },
});

registerEffect('Regeneration', {
  handledParams: ['Defined'],
  *resolve(ctx, ab) {
    for (const o of subjects(ctx, ab, 'Self').objects) { const c = ctx.g.obj(o.id); if (c) regenerate(ctx.g, c); }
  },
});

// "remove all damage marked on it" (Dr. McCoy, Pyramids)
registerEffect('HealDamage', {
  handledParams: ['Defined'],
  *resolve(ctx, ab) {
    for (const o of subjects(ctx, ab, 'Self').objects) { const c = ctx.g.obj(o.id); if (c) { c.damage = 0; c.deathtouched = false; } }
    ctx.g.touch();
  },
});
