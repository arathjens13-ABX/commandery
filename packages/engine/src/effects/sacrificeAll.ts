import { queryStatic } from '../statics.js';
import { registerEffect } from '../registry.js';
import { moveObject, simultaneous, emitSacrificed } from '../ops.js';
import { filterCtxFor, matchesFilter } from '../filters.js';
import { resolveDefined } from '../defined.js';
import { onlyOf } from './util.js';

registerEffect('SacrificeAll', {
  handledParams: ['Controller', 'ValidCards', 'Defined', 'ValidTgts', 'RememberSacrificed', 'ImprintSacrificed'],
  aiKind: 'sacrifice',
  *resolve(ctx, ab) {
    const g = ctx.g;
    let victims = g.s.battlefield.map((id) => g.s.objects[id]).filter(Boolean);
    if (ab.params.ValidCards) {
      const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
      fc.x = ctx.x; fc.scratch = ctx.scratch;
      if (!fc.targets) fc.targets = ctx.targets;
      fc.imprinted ??= ctx.imprinted;
      if (!fc.remembered) fc.remembered = ctx.remembered;
      victims = victims.filter((o) => matchesFilter(fc, ab.params.ValidCards, o));
    } else if (ab.params.Defined || ab.params.ValidTgts) {
      const ids = ab.params.ValidTgts !== undefined ? ctx.targets.filter((t) => t.kind === 'object').map((t) => t.id) : resolveDefined(ctx, ab.params.Defined).objects.map((o) => o.id);
      victims = victims.filter((o) => ids.includes(o.id));
    }
    // Controller$ You: "sacrifice it" only if you still control it. Controller$ TriggeredPlayer: "that player sacrifices the rest" (Archfiend of Depravity)
    victims = onlyOf(ctx, ab.params.Controller, victims);
    // what the card had exiled goes on being known to the rest of its ability once it is gone
    if (ab.params.ImprintSacrificed === 'True') ctx.remembered.push(...[...(ctx.source?.linked ?? []), ...(ctx.source?.remembered ?? [])].filter((id) => !ctx.remembered.includes(id)));
    yield* simultaneous(g, function* () {
      for (const o of victims) {
        if (!g.obj(o.id) || o.zone !== 'battlefield') continue;
        if (queryStatic(g, 'CantSacrifice', o, { causeController: ctx.controller, triggered: !!ctx.trigger })) continue;
        const who = o.controller;
        const moved = yield* moveObject(g, o.id, 'graveyard', { cause: 'sacrifice' });
        emitSacrificed(g, o.id, moved?.id, who);
        if (ab.params.RememberSacrificed === 'True') ctx.remembered.push(moved?.id ?? o.id);
        // "Sacrifice it. If you do, ..." (Knowledge Vault)
        if (ab.params.ImprintSacrificed === 'True') ctx.imprinted.push(moved?.id ?? o.id);
      }
    });
  },
});
