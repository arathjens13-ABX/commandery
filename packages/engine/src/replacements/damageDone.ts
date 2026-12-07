import { registerReplacement, registerValue } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { filterCtxFor, matchesFilter, withRemembered } from '../filters.js';
import { evalNum, ctxForSource } from '../values.js';

registerValue('ReplaceCount$DamageAmount', (ctx) => ctx.event?.amount ?? 0);

/** `ReplaceWith$ X` where X is `DB$ ReplaceEffect | VarName$ DamageAmount | VarValue$ Y` (Torbran, Fiery Emancipation, Furnace of Rath ...). */
export function damageAmountReplacer(svars: Record<string, string>, name: string | undefined) {
  const sub = svarAbility(svars, name);
  return sub && sub.api === 'ReplaceEffect' && sub.params.VarName === 'DamageAmount' && !sub.params.SubAbility ? sub : undefined;
}

registerReplacement('DamageDone', {
  handledParams: ['ValidSource', 'ValidTarget', 'IsCombat', 'Prevent', 'ReplaceWith', 'ActiveZones', 'Description', 'PreventionEffect', 'ValidCard', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(rc, ev) {
    const p = rc.repl.params;
    if (p.Prevent !== 'True' && !damageAmountReplacer(rc.svars, p.ReplaceWith)) return false;
    if ((ev.amount ?? 0) <= 0) return false;
    const fc = withRemembered(filterCtxFor(rc.g, rc.controller, rc.source, rc.svars), rc.remembered);
    if (p.IsCombat === 'True' && !ev.isCombat) return false;
    if (p.IsCombat === 'False' && ev.isCombat) return false;
    if (p.ValidSource) {
      const s = ev.source ? rc.g.obj(ev.source) ?? rc.g.s.lki[ev.source]?.obj : undefined;
      if (!s || !matchesFilter(fc, p.ValidSource, s)) return false;
    }
    const tgtFilter = p.ValidTarget ?? p.ValidCard;
    if (tgtFilter) {
      const t = ev.target;
      const cand = t ? (t.kind === 'player' ? t.id : rc.g.obj(t.id)) : undefined;
      if (!cand || !matchesFilter(fc, tgtFilter, cand)) return false;
    }
    return true;
  },
  *apply(rc, ev) {
    if (rc.repl.params.Prevent === 'True') return { ev, prevented: true };
    const sub = damageAmountReplacer(rc.svars, rc.repl.params.ReplaceWith)!;
    const ctx = ctxForSource(rc.g, rc.source, rc.svars);
    ctx.event = ev;
    const n = Math.max(0, evalNum(ctx, sub.params.VarValue ?? 'X'));
    if (n !== ev.amount) rc.g.log(`${rc.g.nameOf(rc.source)}: ${ev.amount} damage becomes ${n}.`);
    return n <= 0 ? { ev: { ...ev, amount: 0 }, prevented: true } : { ev: { ...ev, amount: n } };
  },
});
