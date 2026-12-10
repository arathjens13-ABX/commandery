import { registerEffect } from '../registry.js';
import { tapObject } from '../ops.js';
import { subjects, playersOf, chooseCards, num } from './util.js';
import { filterCtxFor, matchesFilter } from '../filters.js';

registerEffect('Tap', {
  handledParams: ['Defined', 'ValidTgts', 'RememberTapped', 'ETB'],
  *resolve(ctx, ab) {
    for (const o of subjects(ctx, ab, 'Self').objects) { const c = ctx.g.obj(o.id); if (c && c.zone === 'battlefield') { const was = c.tapped; tapObject(ctx.g, c, true); if (!was && ab.params.RememberTapped === 'True' && !ctx.remembered.includes(c.id)) ctx.remembered.push(c.id); } }
  },
});
registerEffect('Untap', {
  handledParams: ['Defined', 'ValidTgts', 'Amount', 'UntapExactly', 'UntapType', 'UntapUpTo'],
  *resolve(ctx, ab) {
    // "Untap up to N lands" (Frantic Search, Snap) / "untap N creatures you control": the Defined player chooses among tapped permanents
    if (ab.params.UntapType) {
      const g = ctx.g;
      const n = num(ctx, ab, 'Amount', 1);
      for (const who of playersOf(ctx, ab, 'You')) {
        const fc = filterCtxFor(g, who, ctx.source, ctx.svars);
        fc.remembered = ctx.remembered; fc.targets = ctx.targets; fc.event = ctx.event;
        const pool = g.inZone('battlefield').filter((o) => o.tapped && matchesFilter(fc, ab.params.UntapType!, o));
        const k = Math.min(n, pool.length);
        const picked = k === pool.length && ab.params.UntapUpTo !== 'True' ? pool : yield* chooseCards(ctx, who, pool, ab.params.UntapUpTo === 'True' ? 0 : k, k, `${ctx.sourceName}: untap ${ab.params.UntapUpTo === 'True' ? 'up to ' : ''}${n}`);
        for (const o of picked) tapObject(g, o, false);
        if (picked.length) g.log(`${g.pn(who)} untaps ${picked.map((o) => g.r(o)).join(', ')}.`);
      }
      return;
    }
    for (const o of subjects(ctx, ab, 'Self').objects) { const c = ctx.g.obj(o.id); if (c && c.zone === 'battlefield') tapObject(ctx.g, c, false); }
  },
});
