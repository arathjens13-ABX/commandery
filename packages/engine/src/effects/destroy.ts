import { registerEffect } from '../registry.js';
import { destroyObject } from '../ops.js';
import { indestructibleAmong, subjects } from './util.js';

registerEffect('Destroy', {
  handledParams: ['Defined', 'ValidTgts', 'NoRegen', 'RememberDestroyed', 'RememberLKI', 'Sacrifice'],
  aiKind: 'removal',
  *resolve(ctx, ab) {
    const g = ctx.g;
    for (const o of subjects(ctx, ab, 'Self').objects) {
      const cur = g.obj(o.id);
      if (!cur || cur.zone !== 'battlefield') continue;
      const safe = indestructibleAmong(g, [cur]);
      if (safe.ids.size) { safe.tell(); continue; }
      const moved = yield* destroyObject(g, cur, { noRegen: ab.params.NoRegen === 'True', causer: ctx.controller });
      if (moved) {
        g.log(`${g.r(moved)} is destroyed.`);
        if (ab.params.RememberDestroyed === 'True') ctx.remembered.push(moved.id);
      } else if (!g.obj(cur.id)) { g.log(`${g.r(cur.id)} is destroyed.`); if (ab.params.RememberDestroyed === 'True') ctx.remembered.push(cur.id); } // a token
      // "its controller draws..." reads the permanent as it last existed
      if (ab.params.RememberLKI === 'True' && g.obj(cur.id)?.zone !== 'battlefield' && g.s.lki[cur.id] && !ctx.remembered.includes(cur.id)) ctx.remembered.push(cur.id);
    }
  },
});
