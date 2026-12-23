import { onlyTargetedPlayers } from './util.js';
import { registerEffect } from '../registry.js';
import { tapObject } from '../ops.js';
import { matchesFilter, filterCtxFor, filterCtxOf } from '../filters.js';

for (const [api, tapped] of [['TapAll', true], ['UntapAll', false]] as const) {
  registerEffect(api, {
    handledParams: ['ValidCards', 'ValidDescription', 'RememberTapped', 'RememberUntapped'],
    *resolve(ctx, ab) {
      const fc = filterCtxOf(ctx);
      fc.x = ctx.x;
      if (!fc.targets) fc.targets = ctx.targets;
      if (!fc.remembered) fc.remembered = ctx.remembered;
      const remember = ab.params.RememberTapped === 'True' || ab.params.RememberUntapped === 'True';
      for (const o of onlyTargetedPlayers(ctx, ab, ctx.g.inZone('battlefield').filter((x) => matchesFilter(fc, ab.params.ValidCards ?? 'Permanent', x)))) {
        const changed = o.tapped !== tapped;
        tapObject(ctx.g, o, tapped);
        if (remember && changed && !ctx.remembered.includes(o.id)) ctx.remembered.push(o.id);
      }
    },
  });
}

// "Tap or untap all artifacts, creatures, or lands target player controls" (Turnabout)
registerEffect('TapOrUntapAll', {
  handledParams: ['ValidCards', 'ValidTgts', 'ValidMessage', 'Defined', 'TgtPrompt'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const fc = filterCtxOf(ctx);
    const who = ctx.targets.find((t) => t.kind === 'player')?.id;
    const objs = g.inZone('battlefield').filter((o) => (!who || o.controller === who) && matchesFilter(fc, ab.params.ValidCards ?? 'Permanent', o));
    if (!objs.length) return;
    const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: tap or untap them?`, options: [{ id: 'tap', label: 'Tap' }, { id: 'untap', label: 'Untap' }], min: 1, max: 1, cancellable: false };
    const tap = resp.kind !== 'options' || resp.ids[0] !== 'untap';
    for (const o of objs) tapObject(g, o, tap);
  },
});
