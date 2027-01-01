import { registerEffect } from '../registry.js';
import { loseLife } from '../ops.js';
import { playersOf, num } from './util.js';

registerEffect('LoseLife', {
  handledParams: ['NumCards', 'LifeAmount', 'Defined', 'ValidTgts', 'RememberLost'],
  aiKind: 'drain',
  *resolve(ctx, ab) {
    const n = num(ctx, ab, 'LifeAmount', 1);
    let total = 0;
    for (const p of playersOf(ctx, ab, 'You')) {
      const got = loseLife(ctx.g, p, n, ctx.source);
      total += got;
      if (got) ctx.g.log(`${ctx.g.pn(p)} loses ${got} life.`);
    }
    ctx.scratch.AFLifeLost = total;
  },
});
