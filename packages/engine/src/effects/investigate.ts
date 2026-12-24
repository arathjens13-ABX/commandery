import { registerEffect } from '../registry.js';
import { createToken } from '../ops.js';
import { EngineUnsupported } from '../resolve.js';
import { num, playersOf } from './util.js';
import { tokenPlan } from './token.js';
import { tokenLabel } from '../sanitize.js';
import { emit } from '../events.js';

const MAP: Record<string, string> = { Investigate: 'c_a_clue_draw', Treasure: 'c_a_treasure_sac', Food: 'c_a_food_sac', Blood: 'c_a_blood_draw' };
for (const [api, script] of Object.entries(MAP)) {
  registerEffect(api, {
    handledParams: ['Num', 'Amount', 'Defined', 'TokenOwner', 'RememberInvestigatingPlayers'],
    *resolve(ctx, ab) {
      const td = ctx.g.db.tokens.get(script);
      if (!td) throw new EngineUnsupported(`missing token ${script}`);
      const n = num(ctx, ab, 'Num', num(ctx, ab, 'Amount', 1));
      for (const p of playersOf(ctx, ab, 'You')) {
        // "... for each opponent who investigated this way" (Will the Wise)
        if (ab.params.RememberInvestigatingPlayers === 'True' && !ctx.remembered.includes('p:' + p)) ctx.remembered.push('p:' + p);
        let made = 0;
        for (const { sc, n: k, ctrl, copy, like } of yield* tokenPlan(ctx.g, p, script, n)) {
          const t = copy ? { id: 'copy', face: structuredClone(copy) } : ctx.g.db.tokens.get(sc);
          if (!t) continue;
          for (let i = 0; i < k; i++) if (yield* createToken(ctx.g, t.face, t.id, ctrl ?? p, { like })) made++;
        }
        if (api === 'Investigate') for (let i = 0; i < n; i++) emit(ctx.g, { type: 'Investigated', player: p });
        if (made && api !== 'Investigate') ctx.g.log(`${ctx.g.pn(p)} creates ${made} ${tokenLabel(td.face.name)}${made > 1 ? 's' : ''}.`);
      }
    },
  });
}
