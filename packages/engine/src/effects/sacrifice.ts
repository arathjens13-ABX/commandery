import { registerEffect } from '../registry.js';
import { moveObject } from '../ops.js';
import { emit } from '../events.js';
import { playersOf, num, chooseCards } from './util.js';
import { matchesFilter, filterCtxFor } from '../filters.js';
import { resolveDefined } from '../defined.js';
import { queryStatic } from '../statics.js';

registerEffect('Sacrifice', {
  handledParams: ['SacValid', 'Amount', 'Defined', 'ValidTgts', 'SacMessage', 'RememberSacrificed', 'Optional', 'AnyNumber'],
  aiKind: 'sacrifice',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const valid = ab.params.SacValid ?? 'Self';
    const n = num(ctx, ab, 'Amount', 1);
    const doSac = function* (id: string, who: string) {
      const o = g.obj(id);
      if (!o || o.zone !== 'battlefield') return;
      if (queryStatic(g, 'CantSacrifice', o, { causeController: ctx.controller, triggered: !!ctx.trigger })) return;
      const moved = yield* moveObject(g, id, 'graveyard', { cause: 'sacrifice' });
      emit(g, { type: 'Sacrificed', card: moved?.id, oldId: id, player: who, cardLki: g.s.lki[id] });
      g.log(`${g.pn(who)} sacrifices ${g.r(moved ?? id)}.`);
      if (moved && ab.params.RememberSacrificed === 'True') ctx.remembered.push(moved.id);
    };
    if (valid === 'Self') { if (ctx.source) yield* doSac(ctx.source.id, ctx.source.controller); return; }
    if (valid === 'DelayTriggerRememberedLKI' || valid === 'Remembered') {
      for (const id of [...ctx.remembered]) { const o = g.obj(id); if (o) yield* doSac(id, o.controller); }
      return;
    }
    if (valid === 'Targeted') { for (const r of resolveDefined(ctx, 'Targeted').objects) yield* doSac(r.id, r.controller); return; }
    for (const p of playersOf(ctx, ab, 'You')) {
      const fc = filterCtxFor(g, p, ctx.source, ctx.svars);
      fc.x = ctx.x;
      if (!fc.targets) fc.targets = ctx.targets;
      if (!fc.remembered) fc.remembered = ctx.remembered;
      const cands = g.battlefieldOf(p).filter((o) => matchesFilter(fc, valid, o) && !queryStatic(g, 'CantSacrifice', o, { causeController: ctx.controller, triggered: !!ctx.trigger }));
      const chosen = yield* chooseCards(ctx, p, cands, ab.params.AnyNumber === 'True' ? 0 : Math.min(n, cands.length), Math.min(n, cands.length), ab.params.AnyNumber === 'True' ? `${ctx.sourceName}: choose any number to sacrifice` : `Choose ${n} permanent${n > 1 ? 's' : ''} to sacrifice`);
      for (const o of chosen) yield* doSac(o.id, p);
    }
  },
});
