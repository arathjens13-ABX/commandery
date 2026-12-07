import { registerReplacement } from '../registry.js';
import { filterCtxFor, matchesFilter, withRemembered } from '../filters.js';

registerReplacement('DamageDone', {
  handledParams: ['ValidSource', 'ValidTarget', 'IsCombat', 'Prevent', 'ReplaceWith', 'ActiveZones', 'Description', 'PreventionEffect', 'ValidCard', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(rc, ev) {
    const p = rc.repl.params;
    if (p.Prevent !== 'True') return false;
    const fc = withRemembered(filterCtxFor(rc.g, rc.controller, rc.source, rc.svars), rc.remembered);
    if (p.IsCombat === 'True' && !ev.isCombat) return false;
    if (p.IsCombat === 'False' && ev.isCombat) return false;
    if (p.ValidSource) {
      const s = ev.source ? rc.g.obj(ev.source) : undefined;
      if (!s || !matchesFilter(fc, p.ValidSource, s)) return false;
    }
    if (p.ValidTarget) {
      const t = ev.target;
      const cand = t ? (t.kind === 'player' ? t.id : rc.g.obj(t.id)) : undefined;
      if (!cand || !matchesFilter(fc, p.ValidTarget, cand)) return false;
    }
    return true;
  },
  *apply(_rc, ev) {
    return { ev, prevented: true };
  },
});
