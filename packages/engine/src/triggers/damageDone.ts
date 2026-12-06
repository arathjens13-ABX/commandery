import { registerTrigger } from '../registry.js';
import { matchesFilter } from '../filters.js';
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
  return true;
}

for (const m of ['DamageDone', 'DamageDoneOnce', 'DamageDealtOnce']) {
  registerTrigger(m, {
    handledParams: ['ValidSource', 'ValidTarget', 'CombatDamage', 'NoPrevention', 'ValidSourceController', 'IsPresent'],
    events: ['DamageDone'],
    matches: check,
  });
}
