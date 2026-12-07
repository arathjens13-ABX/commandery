// CreateToken / AddCounter doublers (Parallel Lives, Doubling Season, Hardened Scales ...)
import { registerReplacement, registerValue } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { filterCtxFor, matchesFilter, withRemembered } from '../filters.js';
import { evalNum, ctxForSource } from '../values.js';

registerValue('ReplaceCount$CounterNum', (ctx) => ctx.event?.amount ?? 0);
registerValue('ReplaceCount$TokenNum', (ctx) => ctx.event?.amount ?? 0);

registerReplacement('CreateToken', {
  handledParams: ['ActiveZones', 'ValidToken', 'ReplaceWith', 'EffectOnly', 'Description'],
  applies(rc, ev) {
    const spec = rc.repl.params.ValidToken ?? '';
    if (/YouCtrl/.test(spec) && ev.player !== rc.controller) return false;
    const sub = svarAbility(rc.svars, rc.repl.params.ReplaceWith);
    return sub?.api === 'ReplaceToken';
  },
  *apply(_rc, ev) {
    return { ev: { ...ev, amount: (ev.amount ?? 1) * 2 } };
  },
});

registerReplacement('AddCounter', {
  handledParams: ['ActiveZones', 'ValidCard', 'ValidCounterType', 'ReplaceWith', 'EffectOnly', 'Description', 'ValidPlayer'],
  applies(rc, ev) {
    const p = rc.repl.params;
    if (ev.target?.kind !== 'object') return false;
    const t = rc.g.obj(ev.target.id);
    if (!t) return false;
    if (p.ValidCard) {
      const fc = withRemembered(filterCtxFor(rc.g, rc.controller, rc.source, rc.svars), rc.remembered);
      if (!matchesFilter(fc, p.ValidCard.replace(/\+inZoneBattlefield/g, ''), t)) return false;
    }
    if (p.ValidCounterType && (ev.extra?.counter as string | undefined) !== p.ValidCounterType) return false;
    const sub = svarAbility(rc.svars, p.ReplaceWith);
    return sub?.api === 'ReplaceCounter';
  },
  *apply(rc, ev) {
    const sub = svarAbility(rc.svars, rc.repl.params.ReplaceWith)!;
    const ctx = ctxForSource(rc.g, rc.source, rc.svars);
    ctx.event = ev;
    const n = evalNum(ctx, sub.params.Amount ?? 'X');
    return { ev: { ...ev, amount: n } };
  },
});
