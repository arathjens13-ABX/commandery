import { registerEffect } from '../registry.js';
import { millCards } from '../ops.js';
import { playersOf, num } from './util.js';
import { imprintMoved } from './changeZone.js';

registerEffect('Mill', {
  handledParams: ['NumCards', 'Defined', 'ValidTgts', 'Destination', 'RememberMilled', 'Imprint'],
  *resolve(ctx, ab) {
    const n = num(ctx, ab, 'NumCards', 1);
    for (const p of playersOf(ctx, ab, 'You')) {
      const got = yield* millCards(ctx.g, p, n);
      if (got.length) ctx.g.log(`${ctx.g.pn(p)} mills ${got.map((o) => ctx.g.r(o)).join(', ')}.`);
      if (ab.params.RememberMilled === 'True') ctx.remembered.push(...got.map((o) => o.id));
      for (const o of got) imprintMoved(ctx, ab, o);
    }
  },
});
