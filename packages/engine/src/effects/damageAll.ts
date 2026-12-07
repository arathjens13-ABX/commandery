import { registerEffect } from '../registry.js';
import { dealDamage } from '../ops.js';
import { num } from './util.js';
import { matchesFilter, filterCtxFor } from '../filters.js';

registerEffect('DamageAll', {
  handledParams: ['NumDmg', 'ValidCards', 'ValidPlayers', 'ValidDescription', 'RememberDamaged'],
  aiKind: 'damage',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const n = num(ctx, ab, 'NumDmg', 1);
    const fc = filterCtxFor(g, ctx.controller, ctx.source, ctx.svars);
    fc.x = ctx.x;
    if (!fc.targets) fc.targets = ctx.targets;
    if (!fc.remembered) fc.remembered = ctx.remembered;
    const src = ctx.source ? g.obj(ctx.source.id) ?? null : null;
    const objs = ab.params.ValidCards ? g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.ValidCards, o)) : [];
    const players = ab.params.ValidPlayers ? g.alivePlayers().filter((p) => matchesFilter(fc, ab.params.ValidPlayers, p.id)) : [];
    for (const o of objs) yield* dealDamage(g, src, { kind: 'object', id: o.id }, n, { sourceLki: ctx.sourceLki });
    for (const p of players) yield* dealDamage(g, src, { kind: 'player', id: p.id }, n, { sourceLki: ctx.sourceLki });
  },
});
