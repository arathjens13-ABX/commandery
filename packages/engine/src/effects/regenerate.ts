import { registerEffect } from '../registry.js';
import { subjects } from './util.js';

registerEffect('Regenerate', {
  handledParams: ['Defined', 'ValidTgts'],
  *resolve(ctx, ab) {
    for (const o of subjects(ctx, ab, 'Self').objects) {
      const c = ctx.g.obj(o.id);
      if (c) c.flags['regenShield'] = ((c.flags['regenShield'] as number | undefined) ?? 0) + 1;
    }
    ctx.g.touch();
  },
});
