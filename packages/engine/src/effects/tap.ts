import { registerEffect } from '../registry.js';
import { tapObject } from '../ops.js';
import { subjects, playersOf, chooseCards, num } from './util.js';
import { filterCtxFor, matchesFilter } from '../filters.js';

registerEffect('Tap', {
  handledParams: ['Defined', 'ValidTgts', 'RememberTapped', 'ETB', 'CardChoices', 'AnyNumber', 'ChoiceAmount', 'ChoicePrompt', 'Tapper'],
  *resolve(ctx, ab) {
    // CardChoices$
    if (ab.params.CardChoices) {
      const g = ctx.g;
      const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
      fc.remembered = ctx.remembered; fc.imprinted ??= ctx.imprinted; fc.targets = ctx.targets; fc.event = ctx.event;
      const pool = g.inZone('battlefield').filter((o) => !o.tapped && matchesFilter(fc, ab.params.CardChoices!, o));
      const max = Math.min(pool.length, ab.params.ChoiceAmount !== undefined ? num(ctx, ab, 'ChoiceAmount', 1) : 1);
      const picked = yield* chooseCards(ctx, ctx.controller, pool, ab.params.AnyNumber === 'True' ? 0 : max, max, ab.params.ChoicePrompt ?? `${ctx.sourceName}: choose what to tap`, 'other', undefined, false, { does: 'tap' });
      for (const o of picked) { tapObject(g, o, true); if (ab.params.RememberTapped === 'True') ctx.remembered.push(o.id); }
      return;
    }
    for (const o of subjects(ctx, ab, 'Self').objects) { const c = ctx.g.obj(o.id); if (c && c.zone === 'battlefield') { const was = c.tapped; tapObject(ctx.g, c, true); if (!was && ab.params.RememberTapped === 'True' && !ctx.remembered.includes(c.id)) ctx.remembered.push(c.id); } }
  },
});
registerEffect('Untap', {
  handledParams: ['Defined', 'ValidTgts', 'Amount', 'UntapExactly', 'UntapType', 'UntapUpTo', 'ETB', 'ShowCurrentCard'],
  *resolve(ctx, ab) {
    // Frantic Search, Snap
    if (ab.params.UntapType) {
      const g = ctx.g;
      const n = num(ctx, ab, 'Amount', 1);
      for (const who of playersOf(ctx, ab, 'You')) {
        const fc = filterCtxFor(g, who, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
        fc.remembered = ctx.remembered; fc.imprinted ??= ctx.imprinted; fc.targets = ctx.targets; fc.event = ctx.event;
        const pool = g.inZone('battlefield').filter((o) => o.tapped && matchesFilter(fc, ab.params.UntapType!, o));
        const k = Math.min(n, pool.length);
        const picked = k === pool.length && ab.params.UntapUpTo !== 'True' ? pool : yield* chooseCards(ctx, who, pool, ab.params.UntapUpTo === 'True' ? 0 : k, k, `${ctx.sourceName}: untap ${ab.params.UntapUpTo === 'True' ? 'up to ' : ''}${n}`, 'other', undefined, false, { does: 'untap' });
        for (const o of picked) tapObject(g, o, false);
        if (picked.length) g.log(`${g.pn(who)} untaps ${picked.map((o) => g.r(o)).join(', ')}.`);
      }
      return;
    }
    for (const o of subjects(ctx, ab, 'Self').objects) { const c = ctx.g.obj(o.id); if (c && c.zone === 'battlefield') tapObject(ctx.g, c, false); }
  },
});
