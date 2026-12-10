import { registerEffect } from '../registry.js';
import { tapObject } from '../ops.js';
import { matchesFilter, filterCtxFor } from '../filters.js';

for (const [api, tapped] of [['TapAll', true], ['UntapAll', false]] as const) {
  registerEffect(api, {
    handledParams: ['ValidCards', 'ValidDescription', 'RememberTapped', 'RememberUntapped'],
    *resolve(ctx, ab) {
      const fc = filterCtxFor(ctx.g, ctx.controller, ctx.source, ctx.svars);
      fc.x = ctx.x;
      if (!fc.targets) fc.targets = ctx.targets;
      if (!fc.remembered) fc.remembered = ctx.remembered;
      const remember = ab.params.RememberTapped === 'True' || ab.params.RememberUntapped === 'True';
      for (const o of ctx.g.inZone('battlefield')) if (matchesFilter(fc, ab.params.ValidCards ?? 'Permanent', o)) {
        const changed = o.tapped !== tapped;
        tapObject(ctx.g, o, tapped);
        if (remember && changed && !ctx.remembered.includes(o.id)) ctx.remembered.push(o.id);
      }
    },
  });
}
