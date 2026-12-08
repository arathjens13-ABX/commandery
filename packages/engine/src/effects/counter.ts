import { registerEffect } from '../registry.js';
import { moveObject } from '../ops.js';
import { chars } from '../characteristics.js';
import { applyReplacements } from '../replace.js';
import type { ZoneName } from '@commandery/shared';

registerEffect('Counter', {
  handledParams: ['TargetType', 'Destination', 'ValidTgts', 'RememberCountered', 'UnlessCost', 'UnlessPayer', 'SubAbility', 'ForgetCounter', 'RememberCounteredCMC'],
  aiKind: 'counter',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const dest = (ab.params.Destination ?? 'Graveyard').toLowerCase() as ZoneName;
    for (const t of ctx.targets) {
      if (t.kind !== 'object') continue;
      const o = g.obj(t.id);
      if (!o || o.zone !== 'stack') continue;
      const item = g.s.stack.find((i) => i.id === o.id);
      // CR 614: "can't be countered" (R:Event$ Counter | Layer$ CantHappen) — the counter event simply doesn't happen
      const rep = yield* applyReplacements(g, { type: 'Counter', card: o.id, player: o.controller } as never);
      if (rep.prevented) { g.log(`${g.r(o)} can't be countered.`); continue; }
      if (item?.isCopy) { yield* moveObject(g, o.id, 'graveyard', { raw: true }); continue; }
      const moved = yield* moveObject(g, o.id, dest, {});
      g.log(`${g.r(moved ?? o)} is countered.`);
      if (moved && ab.params.RememberCountered === 'True') ctx.remembered.push(moved.id);
      if (ab.params.RememberCounteredCMC === 'True') ctx.scratch.rememberedNumber = (Number(ctx.scratch.rememberedNumber) || 0) + chars(g, moved ?? o).cmc;
    }
  },
});
