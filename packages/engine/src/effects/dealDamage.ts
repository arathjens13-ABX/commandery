import type { TargetRef } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import { dealDamage } from '../ops.js';
import { subjects, num } from './util.js';
import { resolveDefined } from '../defined.js';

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
