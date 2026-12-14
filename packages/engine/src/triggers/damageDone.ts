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

for (const m of ['DamageDone', 'DamageDoneOnce', 'DamageDealtOnce']) {
  registerTrigger(m, {
    handledParams: ['ValidSource', 'ValidTarget', 'CombatDamage', 'NoPrevention', 'ValidSourceController', 'IsPresent', 'DamageAmount'],
    events: ['DamageDone'],
    matches: check,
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
    const key = `dmgall:${tc.source.id}:${tc.trig.raw.length}:${ev.target.id}:${g.s.step}`;
    const t = (g.s.turnInfo.tally ??= {});
    if (t[key]) return false;
    t[key] = 1;
    return true;
  },
});
