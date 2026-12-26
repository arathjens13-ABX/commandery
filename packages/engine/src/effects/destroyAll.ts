import { onlyTargetedPlayers } from './util.js';
import { registerEffect } from '../registry.js';
import { destroyObject, simultaneous } from '../ops.js';
import { chars, hasKeyword } from '../characteristics.js';
import { matchesFilter, filterCtxFor } from '../filters.js';

registerEffect('DestroyAll', {
  handledParams: ['ValidCards', 'NoRegen', 'RememberDestroyed', 'ValidDescription', 'NoRegenValid', 'RememberAllObjects'],
  aiKind: 'wrath',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
    fc.x = ctx.x; fc.scratch = ctx.scratch;
    if (!fc.targets) fc.targets = ctx.targets;
    fc.imprinted ??= ctx.imprinted;
    if (!fc.remembered) fc.remembered = ctx.remembered;
    fc.remembered = ctx.remembered;
    const victims = onlyTargetedPlayers(ctx, ab, g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.ValidCards ?? 'Permanent', o)));
    // everything is destroyed at the same time: which permanents are indestructible is decided before any of them leaves (Nevinyrral's Disk vs Eldrazi Monument)
    const indestructible = new Set(victims.filter((o) => hasKeyword(chars(g, o), 'Indestructible')).map((o) => o.id));
    if (ab.params.RememberAllObjects === 'True') ctx.remembered.push(...victims.map((o) => o.id));
    let gone = 0;
    yield* simultaneous(g, function* () {
      for (const o of victims) {
        const cur = g.obj(o.id);
        if (!cur || cur.zone !== 'battlefield') continue;
        const moved = yield* destroyObject(g, cur, { noRegen: ab.params.NoRegen === 'True' || (!!ab.params.NoRegenValid && matchesFilter(fc, ab.params.NoRegenValid, cur)), causer: ctx.controller, indestructible: indestructible.has(o.id) });
        if (moved || !g.obj(cur.id)) gone++;
        if (ab.params.RememberDestroyed === 'True' && (moved || !g.obj(cur.id))) ctx.remembered.push(moved?.id ?? cur.id); // a destroyed token still counts
      }
    });
    g.log(`${ctx.sourceName} destroys ${gone} permanent${gone === 1 ? '' : 's'}.`);
  },
});
