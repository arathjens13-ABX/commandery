import { registerEffect } from '../registry.js';
import { createToken } from '../ops.js';
import { EngineUnsupported } from '../resolve.js';
import { num, playersOf } from './util.js';

const MAP: Record<string, string> = { Investigate: 'c_a_clue_draw', Treasure: 'c_a_treasure_sac', Food: 'c_a_food_sac', Blood: 'c_a_blood_draw' };
for (const [api, script] of Object.entries(MAP)) {
  registerEffect(api, {
    handledParams: ['Num', 'Amount', 'Defined', 'TokenOwner'],
    *resolve(ctx, ab) {
      const td = ctx.g.db.tokens.get(script);
      if (!td) throw new EngineUnsupported(`missing token ${script}`);
      const n = num(ctx, ab, 'Num', num(ctx, ab, 'Amount', 1));
      for (const p of playersOf(ctx, ab, 'You')) for (let i = 0; i < n; i++) yield* createToken(ctx.g, td.face, td.id, p, {});
    },
  });
}
