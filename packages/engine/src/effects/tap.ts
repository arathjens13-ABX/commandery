import { registerEffect } from '../registry.js';
import { tapObject } from '../ops.js';
import { subjects } from './util.js';

registerEffect('Tap', {
  handledParams: ['Defined', 'ValidTgts', 'RememberTapped', 'ETB'],
  *resolve(ctx, ab) {
    for (const o of subjects(ctx, ab, 'Self').objects) { const c = ctx.g.obj(o.id); if (c && c.zone === 'battlefield') tapObject(ctx.g, c, true); }
  },
});
registerEffect('Untap', {
  handledParams: ['Defined', 'ValidTgts', 'Amount', 'UntapExactly', 'UntapType'],
  *resolve(ctx, ab) {
    for (const o of subjects(ctx, ab, 'Self').objects) { const c = ctx.g.obj(o.id); if (c && c.zone === 'battlefield') tapObject(ctx.g, c, false); }
  },
});
