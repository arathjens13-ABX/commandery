import { registerEffect } from '../registry.js';
import { subjects } from './util.js';

import { svarAbility } from '../abilities.js';
import { rememberRefs } from './flow.js';

registerEffect('Regenerate', {
  handledParams: ['Defined', 'ValidTgts', 'RegenerationAbility', 'RememberObjects'],
  *resolve(ctx, ab) {
    for (const o of subjects(ctx, ab, 'Self').objects) {
      const c = ctx.g.obj(o.id);
      if (!c) continue;
      const exec = svarAbility(ctx.svars, ab.params.RegenerationAbility);
      // one entry per shield, used in the order made; cleared with the other flags each turn
      const list = [...(c.regenThen ?? [])];
      list.push(exec ? { ability: exec, svars: ctx.svars, controller: ctx.controller, source: ctx.source?.id ?? ctx.sourceLki?.obj.id, remembered: ab.params.RememberObjects ? rememberRefs(ctx, ab.params.RememberObjects) : [] } : null);
      c.regenThen = list;
      c.flags['regenShield'] = ((c.flags['regenShield'] as number | undefined) ?? 0) + 1;
    }
    ctx.g.touch();
  },
});
