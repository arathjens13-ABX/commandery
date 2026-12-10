import { registerEffect } from '../registry.js';
import { moveObject } from '../ops.js';
import { emit, emitDiscardedAll } from '../events.js';
import { playersOf, num, chooseCards } from './util.js';
import { matchesFilter, filterCtxFor } from '../filters.js';

registerEffect('Discard', {
  handledParams: ['NumCards', 'Mode', 'Defined', 'ValidTgts', 'DiscardValid', 'RememberDiscarded', 'Optional', 'AnyNumber', 'UnlessType', 'Chooser', 'DiscardValidDesc'],
  aiKind: 'discard',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const mode = ab.params.Mode ?? 'TgtChoose';
    for (const p of playersOf(ctx, ab, 'You')) {
      const fc = filterCtxFor(g, ctx.controller, ctx.source, ctx.svars);
      fc.x = ctx.x;
      if (!fc.targets) fc.targets = ctx.targets;
      if (!fc.remembered) fc.remembered = ctx.remembered;
      let hand = g.inZone('hand', p);
      if (ab.params.DiscardValid) hand = hand.filter((o) => matchesFilter(fc, ab.params.DiscardValid, o));
      let n = num(ctx, ab, 'NumCards', 1);
      let chosen;
      if (mode === 'Hand') chosen = hand;
      else if (mode === 'Random') {
        const pool = [...hand];
        chosen = [];
        for (let i = 0; i < n && pool.length; i++) chosen.push(pool.splice(g.int(pool.length), 1)[0]);
      } else {
        n = Math.min(n, hand.length);
        chosen = yield* chooseCards(ctx, p, hand, ab.params.AnyNumber === 'True' ? 0 : n, n, `Discard ${n} card${n === 1 ? '' : 's'}`);
      }
      const batch: string[] = [];
      for (const o of chosen) {
        const moved = yield* moveObject(g, o.id, 'graveyard', { cause: 'discard' });
        if (moved) {
          batch.push(moved.id);
          emit(g, { type: 'Discarded', card: moved.id, oldId: o.id, player: p, cardLki: g.s.lki[o.id] });
          if (ab.params.RememberDiscarded === 'True') ctx.remembered.push(moved.id);
        }
      }
      emitDiscardedAll(g, p, batch);
      if (chosen.length) g.log(`${g.pn(p)} discards ${chosen.map((o) => g.r(g.obj(o.id) ?? o.id)).join(', ')}.`);
    }
  },
});
