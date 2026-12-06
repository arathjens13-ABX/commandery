import { registerTrigger } from '../registry.js';
import { validCard, validPlayer } from './common.js';
import { matchesFilter } from '../filters.js';
import { trigFc } from './common.js';

registerTrigger('Attacks', {
  handledParams: ['ValidCard', 'Attacked', 'AttackedTarget', 'Alone', 'ValidAttackedBy', 'NotFirstCombat', 'ValidDefender'],
  events: ['Attacks'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (!validCard(tc, ev)) return false;
    if (p.Alone === 'True' && (ev.attackers?.length ?? 0) !== 1) return false;
    const spec = p.Attacked ?? p.AttackedTarget ?? p.ValidDefender;
    if (spec && ev.defender) {
      const fc = trigFc(tc, ev);
      const cand = ev.defender.kind === 'player' ? ev.defender.id : tc.g.obj(ev.defender.id);
      if (!cand || !matchesFilter(fc, spec, cand)) return false;
    }
    return true;
  },
});

registerTrigger('AttackersDeclared', {
  handledParams: ['AttackingPlayer', 'AttackedTarget', 'ValidAttackers', 'AttackedPlayer'],
  events: ['AttackersDeclared'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (!validPlayer(tc, ev, 'AttackingPlayer', ev.player)) return false;
    if (p.ValidAttackers) {
      const fc = trigFc(tc, ev);
      if (!(ev.attackers ?? []).some((id) => { const o = tc.g.obj(id); return o && matchesFilter(fc, p.ValidAttackers, o); })) return false;
    }
    return true;
  },
});

registerTrigger('Blocks', {
  handledParams: ['ValidCard', 'ValidBlocked'],
  events: ['Blocks'],
  matches(tc, ev) { return validCard(tc, ev); },
});
registerTrigger('AttackerBlocked', {
  handledParams: ['ValidCard', 'ValidBlocker'],
  events: ['AttackerBlocked'],
  matches(tc, ev) {
    if (!validCard(tc, ev)) return false;
    const spec = tc.trig.params.ValidBlocker;
    if (spec) { const fc = trigFc(tc, ev); if (!(ev.blockers ?? []).some((id) => { const o = tc.g.obj(id); return o && matchesFilter(fc, spec, o); })) return false; }
    return true;
  },
});
registerTrigger('AttackerUnblocked', { handledParams: ['ValidCard'], events: ['AttackerUnblocked'], matches(tc, ev) { return validCard(tc, ev); } });
