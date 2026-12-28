import { registerEffect } from '../registry.js';
import { moveObject } from '../ops.js';
import { matchesFilter, filterCtxOf } from '../filters.js';
import { emit } from '../events.js';
import { resolveDefined } from '../defined.js';
import { num, playersOf } from './util.js';
import type { PlayerId } from '@commandery/shared';

registerEffect('Seek', {
  handledParams: ['Type', 'Types', 'Num', 'Defined', 'RememberFound', 'ImprintFound', 'DefinedCards'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const specs = p.Types ? p.Types.split(',').map((x) => x.trim()) : Array.from({ length: p.Num ? num(ctx, ab, 'Num', 1) : 1 }, () => p.Type ?? 'Card');
    const who = p.Defined ? (playersOf(ctx, ab, 'You') as PlayerId[]) : [ctx.controller];
    const fc = filterCtxOf(ctx);
    for (const pid of who) {
      let found = 0;
      const among = p.DefinedCards ? new Set(resolveDefined(ctx, p.DefinedCards).objects.map((o) => o.id)) : undefined;
      for (const spec of specs) {
        const pool = g.inZone('library', pid).filter((o) => (!among || among.has(o.id)) && matchesFilter(fc, spec, o));
        if (!pool.length) continue;
        const moved = yield* moveObject(g, pool[g.int(pool.length)].id, 'hand', {});
        if (!moved) continue;
        found++;
        if (p.RememberFound === 'True') ctx.remembered.push(moved.id);
        if (p.ImprintFound === 'True') { ctx.imprinted.push(moved.id); if (ctx.source && ctx.imprinted !== ctx.source.imprinted) ctx.source.imprinted.push(moved.id); }
      }
      if (found) g.log(`${g.pn(pid)} seeks ${found === 1 ? 'a card' : `${found} cards`}.`);
      else g.log(`${g.pn(pid)} seeks, but finds nothing.`);
      if (found) emit(g, { type: 'Seek', player: pid });
    }
  },
});
