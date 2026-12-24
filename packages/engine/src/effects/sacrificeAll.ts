import { queryStatic } from '../statics.js';
import { registerEffect } from '../registry.js';
import { moveObject, simultaneous } from '../ops.js';
import { emit } from '../events.js';
import { filterCtxFor, matchesFilter } from '../filters.js';
import { resolveDefined } from '../defined.js';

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
      if (!fc.remembered) fc.remembered = ctx.remembered;
      victims = victims.filter((o) => matchesFilter(fc, ab.params.ValidCards, o));
    } else if (ab.params.Defined || ab.params.ValidTgts) {
      const ids = ab.params.ValidTgts !== undefined ? ctx.targets.filter((t) => t.kind === 'object').map((t) => t.id) : resolveDefined(ctx, ab.params.Defined).objects.map((o) => o.id);
      victims = victims.filter((o) => ids.includes(o.id));
    }
    // Controller$ You: "sacrifice it" only if you still control it
    if (ab.params.Controller === 'You') victims = victims.filter((o) => o.controller === ctx.controller);
    yield* simultaneous(g, function* () {
      for (const o of victims) {
        if (!g.obj(o.id) || o.zone !== 'battlefield') continue;
        if (queryStatic(g, 'CantSacrifice', o, { causeController: ctx.controller, triggered: !!ctx.trigger })) continue;
        const who = o.controller;
        const moved = yield* moveObject(g, o.id, 'graveyard', { cause: 'sacrifice' });
        emit(g, { type: 'Sacrificed', card: moved?.id, oldId: o.id, player: who, cardLki: g.s.lki[o.id] });
        if (ab.params.RememberSacrificed === 'True') ctx.remembered.push(moved?.id ?? o.id);
      }
    });
  },
});
