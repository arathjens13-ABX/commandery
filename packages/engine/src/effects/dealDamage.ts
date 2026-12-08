import type { TargetRef } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import { dealDamage } from '../ops.js';
import { subjects, num } from './util.js';
import { resolveDefined } from '../defined.js';
import { evalNum } from '../values.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import type { GameObject } from '../state.js';

registerEffect('DealDamage', {
  handledParams: ['NumDmg', 'Defined', 'ValidTgts', 'DamageSource', 'DividedAsYouChoose'],
  aiKind: 'damage',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const n = num(ctx, ab, 'NumDmg', 1);
    let src = ctx.source ?? null;
    if (ab.params.DamageSource) {
      const r = resolveDefined(ctx, ab.params.DamageSource);
      src = r.objects[0] ?? src;
    }
    const sub = subjects(ctx, ab, 'You');
    const refs: TargetRef[] = [...sub.players.map((id) => ({ kind: 'player', id }) as TargetRef), ...sub.objects.map((o) => ({ kind: 'object', id: o.id }) as TargetRef)];
    for (const ref of refs) {
      const dealt = yield* dealDamage(g, src && g.obj(src.id) ? g.obj(src.id)! : null, ref, n, { sourceLki: ctx.sourceLki });
      if (dealt > 0) g.log(`${src && src !== ctx.source ? g.r(src.id) : ctx.sourceName} deals ${dealt} damage to ${ref.kind === 'player' ? g.pn(ref.id) : g.r(ref.id)}.`);
    }
  },
});

// "DamageMap$ True ... DB$ DamageResolve": Forge batches damage and deals it at once. Damage here is dealt as each
// DealDamage resolves (the batching only matters for simultaneity triggers), so there is nothing left to do.
registerEffect('DamageResolve', {
  handledParams: [],
  *resolve() { /* damage already dealt */ },
});

// "Each creature you control deals damage equal to its power to target creature" / "each creature deals damage to itself
// equal to its power": every damager is the source of its own damage, and NumDmg is evaluated with it as the source.
registerEffect('EachDamage', {
  handledParams: ['NumDmg', 'Defined', 'ValidTgts', 'TgtPrompt', 'DefinedDamagers', 'ValidCards', 'EachToItself', 'ValidDescription', 'TargetUnique', 'DamageMap'],
  aiKind: 'damage',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    let damagers: GameObject[];
    const valid = p.DefinedDamagers?.startsWith('Valid ') ? p.DefinedDamagers.slice(6) : p.DefinedDamagers ? undefined : p.ValidCards ?? 'Creature';
    if (valid === undefined) damagers = resolveDefined(ctx, p.DefinedDamagers).objects;
    else {
      // "Valid Creature.Wolf+YouCtrl,Creature.Werewolf+YouCtrl": the comma is a filter alternative, not a Defined list
      const fc = filterCtxOf(ctx);
      damagers = g.inZone('battlefield').filter((o) => matchesFilter(fc, valid, o));
    }
    damagers = damagers.map((o) => g.obj(o.id)).filter((o): o is GameObject => !!o && o.zone === 'battlefield');
    const sub = p.EachToItself === 'True' ? undefined : subjects(ctx, ab, 'Targeted');
    const refs: TargetRef[] = sub ? [...sub.players.map((id) => ({ kind: 'player', id }) as TargetRef), ...sub.objects.map((o) => ({ kind: 'object', id: o.id }) as TargetRef)] : [];
    for (const d of damagers) {
      if (!g.obj(d.id) || g.obj(d.id)!.zone !== 'battlefield') continue;
      const n = Math.max(0, evalNum({ ...ctx, source: d }, p.NumDmg ?? '1'));
      if (n <= 0) continue;
      for (const ref of p.EachToItself === 'True' ? [{ kind: 'object', id: d.id } as TargetRef] : refs) {
        const dealt = yield* dealDamage(g, d, ref, n);
        if (dealt > 0) g.log(`${g.r(d.id)} deals ${dealt} damage to ${ref.kind === 'player' ? g.pn(ref.id) : g.r(ref.id)}.`);
      }
    }
  },
});
