import { onlyTargetedPlayers } from './util.js';
import { registerEffect } from '../registry.js';
import { dealDamage } from '../ops.js';
import { num, markExileIfDies } from './util.js';
import { matchesFilter, filterCtxFor } from '../filters.js';
import { resolveDefined } from '../defined.js';

registerEffect('DamageAll', {
  handledParams: ['XColor', 'NumDmg', 'ValidCards', 'ValidPlayers', 'ValidDescription', 'RememberDamaged', 'ReplaceDyingDefined', 'NoPrevention', 'DamageSource'],
  aiKind: 'damage',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const n = num(ctx, ab, 'NumDmg', 1);
    const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
    fc.x = ctx.x; fc.scratch = ctx.scratch;
    if (!fc.targets) fc.targets = ctx.targets;
    fc.imprinted ??= ctx.imprinted;
    if (!fc.remembered) fc.remembered = ctx.remembered;
    // DamageSource$: "each creature deals damage equal to ..." from another object (e.g. the targeted creature)
    const src = ab.params.DamageSource ? resolveDefined(ctx, ab.params.DamageSource).objects[0] ?? null : ctx.source ? g.obj(ctx.source.id) ?? null : null;
    const objs = ab.params.ValidCards ? onlyTargetedPlayers(ctx, ab, g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.ValidCards, o))) : [];
    const words = ab.params.ValidPlayers;
    // words that name players by the trigger are Defined$ words, not filters
    const named = words && /^(OppNon|TargetedController$)/.test(words) ? resolveDefined(ctx, words).players : undefined;
    const players = words ? g.alivePlayers().filter((p) => (named ? named.includes(p.id) : matchesFilter(fc, words, p.id))) : [];
    for (const o of objs) {
      const dealt = yield* dealDamage(g, src, { kind: 'object', id: o.id }, n, { sourceLki: ctx.sourceLki, noPrevention: ab.params.NoPrevention === 'True' });
      if (dealt > 0 && ab.params.RememberDamaged === 'True' && !ctx.remembered.includes(o.id)) ctx.remembered.push(o.id);
    }
    markExileIfDies(ctx, ab.params.ReplaceDyingDefined);
    for (const p of players) yield* dealDamage(g, src, { kind: 'player', id: p.id }, n, { sourceLki: ctx.sourceLki, noPrevention: ab.params.NoPrevention === 'True' });
  },
});
