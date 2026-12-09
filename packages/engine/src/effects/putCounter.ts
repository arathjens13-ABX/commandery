import { registerEffect } from '../registry.js';
import { addCounters, removeCounters } from '../ops.js';
import { subjects, num, rememberNumber } from './util.js';
import { counterKey, evalNum } from '../values.js';
import { emit } from '../events.js';
import { registerFilterProp } from '../registry.js';
registerFilterProp('IsMonstrous', (_fc, c) => typeof c !== 'string' && !!c.special?.monstrous);
import { matchesFilter, filterCtxFor } from '../filters.js';
import { applyReplacements } from '../replace.js';
import type { Ctx } from '../registry.js';
import type { Gen } from '../util.js';
import type { TargetRef } from '@commandery/shared';

export function* putCountersOn(ctx: Ctx, ref: TargetRef, type: string, n: number): Gen<number> {
  const rep = yield* applyReplacements(ctx.g, { type: 'AddCounter', target: ref, amount: n, extra: { counter: type } });
  if (rep.prevented) return 0;
  const k = rep.ev.amount ?? n;
  return addCounters(ctx.g, ref, type, k);
}

registerEffect('PutCounter', {
  handledParams: ['CounterType', 'CounterNum', 'Defined', 'ValidTgts', 'Placer', 'ETB', 'SpellDescription', 'RememberAmount', 'CounterTypePerDefined', 'Monstrosity'],
  aiKind: 'counters',
  *resolve(ctx, ab) {
    // Monstrosity N (701.37): "if this creature isn't monstrous, put N +1/+1 counters on it and it becomes monstrous"
    if (ab.params.Monstrosity !== undefined) {
      const g = ctx.g;
      const me = ctx.source && g.obj(ctx.source.id);
      if (!me || me.zone !== 'battlefield' || me.special?.monstrous) return;
      const n = Math.max(0, evalNum(ctx, ab.params.Monstrosity));
      const k = yield* putCountersOn(ctx, { kind: 'object', id: me.id }, counterKey('P1P1'), n);
      if (k) g.log(`${ctx.sourceName} puts ${k} +1/+1 counter${k > 1 ? 's' : ''} on ${g.r(me.id)}.`);
      (me.special ??= {}).monstrous = true;
      g.log(`${g.r(me.id)} becomes monstrous.`);
      emit(g, { type: 'BecomeMonstrous', card: me.id, player: me.controller });
      return;
    }
    const raw = ab.params.CounterType ?? 'P1P1';
    const choices = raw.split(',').map((x) => x.trim()).filter(Boolean);
    let type = counterKey(choices[0]);
    const n = num(ctx, ab, 'CounterNum', 1);
    const sub = subjects(ctx, ab, 'Self');
    // "put your choice of a vigilance, reach or trample counter on it" (CounterType$ A,B,C: chosen for each object)
    const pick = function* (label: string): Gen<string> {
      if (choices.length < 2) return type;
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a counter to put on ${label}`, options: choices.map((c) => ({ id: c, label: `${c} counter` })), min: 1, max: 1, cancellable: false };
      return counterKey(resp.kind === 'options' && choices.includes(resp.ids[0]) ? resp.ids[0] : choices[0]);
    };
    for (const o of sub.objects) if (ctx.g.obj(o.id)) { type = yield* pick(ctx.g.nameOf(o)); const k = yield* putCountersOn(ctx, { kind: 'object', id: o.id }, type, n); rememberNumber(ctx, ab, k); if (k) ctx.g.log(`${ctx.sourceName} puts ${k} ${type} counter${k > 1 ? 's' : ''} on ${ctx.g.r(o.id)}.`); }
    for (const p of sub.players) rememberNumber(ctx, ab, yield* putCountersOn(ctx, { kind: 'player', id: p }, type, n));
  },
});

registerEffect('PutCounterAll', {
  handledParams: ['CounterType', 'CounterNum', 'ValidCards', 'ValidDescription', 'RememberAmount'],
  aiKind: 'counters',
  *resolve(ctx, ab) {
    const type = counterKey(ab.params.CounterType ?? 'P1P1');
    const n = num(ctx, ab, 'CounterNum', 1);
    const fc = filterCtxFor(ctx.g, ctx.controller, ctx.source, ctx.svars);
    fc.x = ctx.x;
    if (!fc.targets) fc.targets = ctx.targets;
    if (!fc.remembered) fc.remembered = ctx.remembered;
    for (const o of ctx.g.inZone('battlefield')) if (matchesFilter(fc, ab.params.ValidCards ?? 'Creature', o)) rememberNumber(ctx, ab, yield* putCountersOn(ctx, { kind: 'object', id: o.id }, type, n));
  },
});

registerEffect('RemoveCounter', {
  handledParams: ['CounterType', 'CounterNum', 'Defined', 'ValidTgts', 'RememberAmount'],
  *resolve(ctx, ab) {
    const type = counterKey(ab.params.CounterType ?? 'P1P1');
    // "remove all +1/+1 counters from it" (CounterNum$ All)
    const n = ab.params.CounterNum === 'All' ? 1e9 : num(ctx, ab, 'CounterNum', 1);
    const sub = subjects(ctx, ab, 'Self');
    for (const o of sub.objects) rememberNumber(ctx, ab, removeCounters(ctx.g, { kind: 'object', id: o.id }, type, n));
    for (const p of sub.players) rememberNumber(ctx, ab, removeCounters(ctx.g, { kind: 'player', id: p }, type, n));
  },
});

// Rad counters (Fallout): "each opponent gets N rad counters" (radiation.ts mills them away at the precombat main phase)
registerEffect('Radiation', {
  handledParams: ['Defined', 'Num', 'ValidTgts'],
  *resolve(ctx, ab) {
    const n = num(ctx, ab, 'Num', 1);
    if (n <= 0) return;
    for (const p of subjects(ctx, ab, 'You').players) {
      const k = yield* putCountersOn(ctx, { kind: 'player', id: p }, 'RAD', n);
      if (k) ctx.g.log(`${ctx.g.pn(p)} gets ${k} rad counter${k === 1 ? '' : 's'}.`);
    }
  },
});
