import { onlyTargetedPlayers } from './util.js';
import { registerEffect } from '../registry.js';
import { tapObject } from '../ops.js';
import { pickAsk } from '../pickAsk.js';
import { matchesFilter, filterCtxFor, filterCtxOf } from '../filters.js';

import { resolveDefined } from '../defined.js';
for (const [api, tapped] of [['TapAll', true], ['UntapAll', false]] as const) {
  registerEffect(api, {
    handledParams: ['ValidCards', 'ValidDescription', 'RememberTapped', 'RememberUntapped', 'TapperController', 'Defined', 'ControllerUntaps'],
    *resolve(ctx, ab) {
      const fc = filterCtxOf(ctx);
      fc.x = ctx.x; fc.scratch = ctx.scratch;
      if (!fc.targets) fc.targets = ctx.targets;
      fc.imprinted ??= ctx.imprinted;
      if (!fc.remembered) fc.remembered = ctx.remembered;
      const remember = ab.params.RememberTapped === 'True' || ab.params.RememberUntapped === 'True';
      // "tap all lands with mana abilities that player controls" (Power Sink): Defined$ names the player
      const theirs = ab.params.Defined !== undefined ? new Set<string>(resolveDefined(ctx, ab.params.Defined).players) : undefined;
      for (const o of onlyTargetedPlayers(ctx, ab, ctx.g.inZone('battlefield').filter((x) => (!theirs?.size || theirs.has(x.controller)) && matchesFilter(fc, ab.params.ValidCards ?? 'Permanent', x)))) {
        const changed = o.tapped !== tapped;
        tapObject(ctx.g, o, tapped);
        if (remember && changed && !ctx.remembered.includes(o.id)) ctx.remembered.push(o.id);
      }
    },
  });
}

// "Tap or untap all artifacts, creatures, or lands target player controls" (Turnabout)
for (const api of ['TapOrUntapAll', 'TaporUntapAll']) registerEffect(api, {
  handledParams: ['ValidCards', 'ValidTgts', 'ValidMessage', 'Defined', 'TgtPrompt'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const fc = filterCtxOf(ctx);
    const who = ctx.targets.find((t) => t.kind === 'player')?.id;
    const objs = g.inZone('battlefield').filter((o) => (!who || o.controller === who) && matchesFilter(fc, (ab.params.ValidCards ?? 'Permanent').replace(/^TriggeredCard\.sharesCreatureTypeWith$/, 'Creature.sharesCreatureTypeWith TriggeredCard'), o));
    if (!objs.length) return;
    const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: tap or untap them?`, options: [{ id: 'tap', label: 'Tap' }, { id: 'untap', label: 'Untap' }], min: 1, max: 1, cancellable: false, aux: pickAsk(ctx, ab, 'tapUntap') };
    const tap = resp.kind !== 'options' || resp.ids[0] !== 'untap';
    for (const o of objs) tapObject(g, o, tap);
  },
});
