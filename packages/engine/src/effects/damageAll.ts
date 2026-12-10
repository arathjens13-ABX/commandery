import { registerEffect } from '../registry.js';
import { dealDamage } from '../ops.js';
import { num, markExileIfDies } from './util.js';
import { matchesFilter, filterCtxFor } from '../filters.js';

registerEffect('DamageAll', {
  handledParams: ['NumDmg', 'ValidCards', 'ValidPlayers', 'ValidDescription', 'RememberDamaged', 'ReplaceDyingDefined', 'NoPrevention'],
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
    for (const o of objs) {
      const dealt = yield* dealDamage(g, src, { kind: 'object', id: o.id }, n, { sourceLki: ctx.sourceLki, noPrevention: ab.params.NoPrevention === 'True' });
      if (dealt > 0 && ab.params.RememberDamaged === 'True' && !ctx.remembered.includes(o.id)) ctx.remembered.push(o.id);
    }
    markExileIfDies(ctx, ab.params.ReplaceDyingDefined);
    for (const p of players) yield* dealDamage(g, src, { kind: 'player', id: p.id }, n, { sourceLki: ctx.sourceLki, noPrevention: ab.params.NoPrevention === 'True' });
  },
});
