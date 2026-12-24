import { registerTrigger } from '../registry.js';
import { matchesFilter, cmp } from '../filters.js';
import { trigFc } from './common.js';
import type { TrigCtx } from '../registry.js';
import type { GameEvent } from '../state.js';

function check(tc: TrigCtx, ev: GameEvent): boolean {
  const p = tc.trig.params;
  const fc = trigFc(tc, ev);
  if (p.CombatDamage === 'True' && !ev.isCombat) return false;
  if (p.CombatDamage === 'False' && ev.isCombat) return false;
  if (p.ValidSource !== undefined) {
    const s = ev.source ? tc.g.obj(ev.source) ?? ev.sourceLki?.obj : undefined;
    if (!s || !matchesFilter(fc, p.ValidSource, s)) return false;
  }
  if (p.ValidTarget !== undefined) {
    const t = ev.target;
    if (!t) return false;
    const cand = t.kind === 'player' ? t.id : tc.g.obj(t.id);
    if (!cand || !matchesFilter(fc, p.ValidTarget, cand)) return false;
  }
  // "deals 5 or more damage to a player" (Dragonborn Champion)
  if (p.DamageAmount) { const m = /^(GE|LE|EQ|GT|LT)(\d+)$/.exec(p.DamageAmount); const n = ev.amount ?? 0; if (!m || !cmp(m[1], n, +m[2])) return false; }
  return true;
}

/** Once-per-combat-damage-step batching: "one or more creatures deal combat damage to a player" fires once per damaged player per combat
 *  damage step. The combat number is part of the key so an additional combat phase batches separately. */
function onceKey(tc: TrigCtx, ev: GameEvent, tag: string): string {
  const p = tc.trig.params;
  return `${tag}:${tc.source.id}:${p.Execute ?? ''}:${p.ValidSource ?? ''}:${ev.target?.id ?? ''}:${tc.g.s.step}:${tc.g.s.turnInfo.tally?.combats ?? 0}`;
}
for (const m of ['DamageDone', 'DamageDoneOnce', 'DamageDealtOnce']) {
  const once = m !== 'DamageDone';
  registerTrigger(m, {
    handledParams: ['ValidSource', 'ValidTarget', 'CombatDamage', 'NoPrevention', 'ValidSourceController', 'IsPresent', 'DamageAmount', 'ValidCause', 'TargetRelativeToCause'],
    events: ['DamageDone'],
    matches(tc, ev) {
      if (!check(tc, ev)) return false;
      // "a spell that targets only a single creature deals damage to that creature" (Imodane)
      if (tc.trig.params.ValidCause === 'Spell.numTargets EQ1') {
        const aimed = tc.g.resolvingTargets;
        if (aimed.length !== 1 || aimed[0] !== ev.target?.id) return false;
      }
      if (!once || !ev.isCombat || !ev.target) return true;
      // one trigger per damaged object or player ("is dealt damage"), or per damaging creature ("deals damage": DamageDealtOnce)
      const dealt = m === 'DamageDealtOnce';
      const t = (tc.g.s.turnInfo.tally ??= {});
      const key = onceKey(tc, dealt ? { ...ev, target: { kind: 'object', id: ev.source ?? '' } } : ev, 'once');
      if (t[key]) {
        // the rest of the simultaneous damage adds to "that much damage" and to "those creatures"
        const queued = tc.g.s.pending.find((x) => x.source === tc.source.id && x.trigger.raw === tc.trig.raw && (dealt ? x.event.source === ev.source : x.event.target?.id === ev.target!.id));
        if (queued) {
          const sources = [...((queued.event.extra?.sources as string[] | undefined) ?? [queued.event.source ?? '']), ev.source ?? ''];
          queued.event = { ...queued.event, amount: (queued.event.amount ?? 0) + (ev.amount ?? 0), extra: { ...queued.event.extra, sources } };
        }
        return false;
      }
      t[key] = 1;
      return true;
    },
  });
}

// "Whenever one or more <sources> deal [combat] damage to <a player>" (DamageAll: Breeches, Contaminant Grafter): once per damaged
// player per combat damage step; noncombat damage triggers per event
registerTrigger('DamageAll', {
  handledParams: ['ValidSource', 'ValidTarget', 'CombatDamage', 'OptionalDecider', 'PlayerTurn'],
  events: ['DamageDone'],
  matches(tc, ev) {
    if (!check(tc, ev)) return false;
    if (!ev.isCombat || !ev.target) return true;
    const g = tc.g;
    const key = onceKey(tc, ev, 'dmgall');
    const t = (g.s.turnInfo.tally ??= {});
    if (t[key]) {
      const queued = g.s.pending.find((x) => x.source === tc.source.id && x.trigger.raw === tc.trig.raw && x.event.target?.id === ev.target!.id);
      if (queued) queued.event = { ...queued.event, amount: (queued.event.amount ?? 0) + (ev.amount ?? 0), extra: { ...queued.event.extra, sources: [...((queued.event.extra?.sources as string[] | undefined) ?? [queued.event.source ?? '']), ev.source ?? ''] } };
      return false;
    }
    t[key] = 1;
    return true;
  },
});
