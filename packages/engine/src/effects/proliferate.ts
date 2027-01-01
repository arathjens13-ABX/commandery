import { emit } from '../events.js';
import { registerEffect } from '../registry.js';
import { putCountersOn } from './putCounter.js';
import { num } from './util.js';
import { applyVarReplacements } from '../replacements/lifeGain.js';
import type { Gen } from '../util.js';

registerEffect('Proliferate', {
  handledParams: ['Amount', 'RememberPut'],
  *resolve(ctx, ab) {
    // Expand the Sphere
    const times = applyVarReplacements(ctx.g, 'Proliferate', ctx.controller, { Num: Math.max(0, num(ctx, ab, 'Amount', 1)) }).Num;
    for (let t = 0; t < times; t++) {
      yield* proliferateOnce(ctx, ab.params.RememberPut === 'True');
      emit(ctx.g, { type: 'Proliferated', player: ctx.controller });
    }
  },
});

function* proliferateOnce(ctx: Parameters<typeof num>[0], note: boolean): Gen<void> {
  {
    const g = ctx.g;
    const withCounters = g.inZone('battlefield').filter((o) => Object.values(o.counters).some((n) => n > 0));
    const players = g.alivePlayers().filter((p) => p.poison > 0 || Object.values(p.counters).some((n) => n > 0));
    if (!withCounters.length && !players.length) return;
    const resp = yield { kind: 'chooseCards', purpose: 'other', player: ctx.controller, prompt: 'Proliferate: choose permanents with counters', pick: { does: 'give another counter of each kind it has' }, sourceId: ctx.source?.id, from: withCounters.map((o) => o.id), min: 0, max: withCounters.length, cancellable: false };
    const chosen = resp.kind === 'cards' ? resp.cards : [];
    for (const id of chosen) {
      const o = g.obj(id);
      if (!o) continue;
      if (note && !ctx.remembered.includes(id)) ctx.remembered.push(id);
      for (const [k, v] of Object.entries(o.counters)) if (v > 0) yield* putCountersOn(ctx, { kind: 'object', id }, k, 1);
    }
    if (players.length) {
      const r2 = yield { kind: 'chooseOption', purpose: 'player', player: ctx.controller, prompt: 'Proliferate: choose players with counters', sourceId: ctx.source?.id, options: players.map((p) => ({ id: p.id, label: p.name })), min: 0, max: players.length, cancellable: false };
      const ps = r2.kind === 'options' ? r2.ids : [];
      for (const pid of ps) {
        const p = g.player(pid);
        if (p.poison > 0) yield* putCountersOn(ctx, { kind: 'player', id: pid }, 'POISON', 1);
        for (const [k, v] of Object.entries(p.counters)) if (v > 0) yield* putCountersOn(ctx, { kind: 'player', id: pid }, k, 1);
      }
    }
  }
}
