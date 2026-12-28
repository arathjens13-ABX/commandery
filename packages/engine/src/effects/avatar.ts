// Avatar mechanics. Airbend: "Exile it. While it's exiled, its owner may cast it for {2} rather than its mana cost."
import { bent } from '../bend.js';
import { registerEffect } from '../registry.js';
import { moveObject } from '../ops.js';
import { resolveDefined } from '../defined.js';
import type { GameObject } from '../state.js';

registerEffect('Airbend', {
  handledParams: ['ValidTgts', 'Defined', 'TgtPrompt', 'TargetMin', 'TargetMax', 'TargetsWithDifferentControllers'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const objs: GameObject[] = ab.params.Defined !== undefined
      ? resolveDefined(ctx, ab.params.Defined).objects
      : ctx.targets.map((t) => (t.kind === 'object' ? g.obj(t.id) : undefined)).filter((o): o is GameObject => !!o);
    for (const o of objs) {
      const cur = g.obj(o.id);
      if (!cur || cur.zone !== 'battlefield') continue;
      const owner = cur.owner;
      const moved = yield* moveObject(g, cur.id, 'exile');
      if (!moved || moved.zone !== 'exile') continue;
      (g.s.playGrants ??= []).push({
        id: ++g.s.nextMisc, player: owner, objs: [moved.id], free: false, altCost: '2', until: 'forever',
        turn: g.s.turn, taken: g.s.turnsTaken[owner] ?? 0, source: ctx.source?.id, sourceName: ctx.sourceName,
      });
      g.log(`${g.r(moved)} is airbended: ${g.pn(owner)} may cast it for {2} while it is exiled.`);
    }
    bent(g, ctx.controller, 'air');
    g.touch();
  },
});
