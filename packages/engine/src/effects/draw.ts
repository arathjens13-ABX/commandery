import { registerEffect } from '../registry.js';
import { drawCards } from '../ops.js';
import { playersOf, num } from './util.js';

registerEffect('Draw', {
  handledParams: ['NumCards', 'Defined', 'Optional', 'RememberDrawn', 'Reveal', 'ValidTgts'],
  aiKind: 'draw',
  *resolve(ctx, ab) {
    const n = num(ctx, ab, 'NumCards', 1);
    for (const p of playersOf(ctx, ab, 'You')) {
      const got = yield* drawCards(ctx.g, p, n);
      if (got.length) ctx.g.log(`${ctx.g.pn(p)} draws ${got.length} card${got.length > 1 ? 's' : ''}.`);
      if (ab.params.RememberDrawn === 'True') ctx.remembered.push(...got.map((o) => o.id));
    }
  },
});
