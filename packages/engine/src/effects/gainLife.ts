import { registerEffect } from '../registry.js';
import { gainLifeOrInstead } from '../ops.js';
import { playersOf, num } from './util.js';

registerEffect('GainLife', {
  handledParams: ['LifeAmount', 'Defined', 'ValidTgts', 'RememberGained'],
  aiKind: 'life',
  *resolve(ctx, ab) {
    const n = num(ctx, ab, 'LifeAmount', 1);
    for (const p of playersOf(ctx, ab, 'You')) {
      const got = yield* gainLifeOrInstead(ctx.g, p, n, ctx.source);
      if (got) ctx.g.log(`${ctx.g.pn(p)} gains ${got} life.`);
    }
  },
});
