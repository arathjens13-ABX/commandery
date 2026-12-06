import { registerEffect } from '../registry.js';
import { loseLife } from '../ops.js';
import { playersOf, num } from './util.js';

registerEffect('LoseLife', {
  handledParams: ['LifeAmount', 'Defined', 'ValidTgts', 'RememberLost'],
  aiKind: 'drain',
  *resolve(ctx, ab) {
    const n = num(ctx, ab, 'LifeAmount', 1);
    for (const p of playersOf(ctx, ab, 'You')) {
      const got = loseLife(ctx.g, p, n, ctx.source);
      if (got) ctx.g.log(`${ctx.g.pn(p)} loses ${got} life.`);
    }
  },
});
