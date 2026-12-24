import { registerReplacement, registerValue } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { filterCtxFor, matchesFilter, withRemembered, cmp } from '../filters.js';
import { evalNum, ctxForSource } from '../values.js';
import { runChain } from '../resolve.js';
import { queryStatic } from '../statics.js';
import { registerEffect } from '../registry.js';
import { resolveDefined } from '../defined.js';
import { dealDamage } from '../ops.js';
import type { ReplacementCtx } from '../registry.js';
import type { GameEvent } from '../state.js';
import type { TargetRef } from '@commandery/shared';

/** `DB$ ReplaceDamage | Amount$ N` inside a damage prevention replacement (Rock Hydra): prevent only N of the damage. */
registerEffect('ReplaceDamage', {
  handledParams: ['Amount'],
  *resolve(ctx, ab) {
    const n = Math.max(0, evalNum(ctx, ab.params.Amount ?? '0'));
    ctx.scratch.preventedDamage = Math.min(n, ctx.event?.amount ?? n);
  },
});
/** A damage prevention replacement that does something else instead (Protean Hydra: remove that many counters). */
function preventionChain(svars: Record<string, string>, p: Record<string, string>) {
  if (p.PreventionEffect !== 'True' || !p.ReplaceWith) return undefined;
  const sub = svarAbility(svars, p.ReplaceWith);
  return sub && sub.api !== 'ReplaceEffect' ? sub : undefined;
}

/** "Instead ..." with no damage dealt at all (Undead Alchemist, Soul-Scar Mage, Phytohydra, Crumbling Sanctuary): the whole chain is run
 *  in place of the damage, which wasn't prevented. A chain that ends by changing the amount (Goblin Bowling Team) still deals it. */
function insteadChain(svars: Record<string, string>, p: Record<string, string>) {
  if (p.PreventionEffect || p.Prevent || !p.ReplaceWith) return undefined;
  const sub = svarAbility(svars, p.ReplaceWith);
  return sub && !['ReplaceEffect', 'ReplaceSplitDamage', 'ReplaceDamage'].includes(sub.api) ? sub : undefined;
}
/** The amount step at the end of a longer replacement chain. */
registerEffect('ReplaceEffect', {
  handledParams: ['VarName', 'VarValue', 'VarType'],
  *resolve(ctx, ab) {
    if (ab.params.VarName === 'DamageAmount') ctx.scratch.newDamage = Math.max(0, evalNum(ctx, ab.params.VarValue ?? 'X'));
  },
});

registerValue('ReplaceCount$DamageAmount', (ctx) => ctx.event?.amount ?? 0);

/** The effect is over after one use (`DB$ ChangeZone | Defined$ Self | Origin$ Command`): replace.ts drops it. */
function leaves(svars: Record<string, string>, name: string): boolean {
  const s = svarAbility(svars, name);
  return s?.api === 'ChangeZone' && s.params.Origin === 'Command' && !s.params.SubAbility;
}
/** `ReplaceWith$ X` where X is `DB$ ReplaceEffect | VarName$ DamageAmount | VarValue$ Y` (Torbran, Fiery Emancipation, Furnace of Rath ...). */
export function damageAmountReplacer(svars: Record<string, string>, name: string | undefined) {
  const sub = svarAbility(svars, name);
  return sub && sub.api === 'ReplaceEffect' && sub.params.VarName === 'DamageAmount' && (!sub.params.SubAbility || leaves(svars, sub.params.SubAbility)) ? sub : undefined;
}

/** `ReplaceWith$ X` where X is `DB$ ReplaceEffect | VarName$ Affected | VarValue$ Self` (Pariah, Palisade Giant, Kjeldoran Royal
 *  Guard): the damage is dealt to something else instead. `DamageTarget$` on the replacement names the new recipient. */
export function redirectReplacer(svars: Record<string, string>, name: string | undefined) {
  const sub = svarAbility(svars, name);
  if (sub?.api === 'ReplaceSplitDamage') return sub;
  return sub && sub.api === 'ReplaceEffect' && sub.params.VarName === 'Affected' ? sub : undefined;
}

import { chars } from '../characteristics.js';
registerReplacement('DamageDone', {
  handledParams: ['ReplacementResult', 'ValidSource', 'ValidTarget', 'IsCombat', 'Prevent', 'ReplaceWith', 'ActiveZones', 'Description', 'PreventionEffect', 'AlwaysReplace', 'ValidCard', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'DamageTarget', 'ExecuteMode', 'DamageAmount', 'RelativeToSource', 'ValidCause', 'CauseIsSource'],
  applies(rc, ev) {
    const p = rc.repl.params;
    if (p.Prevent !== 'True' && !damageAmountReplacer(rc.svars, p.ReplaceWith) && !preventionChain(rc.svars, p) && !insteadChain(rc.svars, p) && !redirectReplacer(rc.svars, p.ReplaceWith)) return false;
    if (redirectReplacer(rc.svars, p.ReplaceWith) && !redirectTarget(rc, ev)) return false;
    if ((ev.amount ?? 0) <= 0) return false;
    // "if a source would deal 3 or less damage to CARDNAME" (Callous Giant)
    const band = /^(LE|GE|LT|GT|EQ)(\d+)$/.exec(p.DamageAmount ?? '');
    if (band && !cmp(band[1], ev.amount ?? 0, Number(band[2]))) return false;
    // "the damage can't be prevented" (Banefire with X >= 5, Skullcrack)
    if (p.Prevent === 'True' || p.PreventionEffect === 'True') {
      if (ev.extra?.noPrevention) return false;
      const s = ev.source ? rc.g.obj(ev.source) ?? rc.g.s.lki[ev.source]?.obj : undefined;
      if (s && queryStatic(rc.g, 'CantPreventDamage', s, { combat: !!ev.isCombat })) return false;
    }
    const fc = withRemembered(filterCtxFor(rc.g, rc.controller, rc.source, rc.svars), rc.remembered);
    fc.imprinted = rc.effect?.imprinted;
    if (p.IsCombat === 'True' && !ev.isCombat) return false;
    if (p.IsCombat === 'False' && ev.isCombat) return false;
    if (p.ValidSource) {
      const s = ev.source ? rc.g.obj(ev.source) ?? rc.g.s.lki[ev.source]?.obj : undefined;
      if (!s || !matchesFilter(fc, p.ValidSource, s)) return false;
    }
    // "by spells that target it" (Bronze Horse): the cause is the damage's own source
    if (p.ValidCause) {
      const s = ev.source ? rc.g.obj(ev.source) : undefined;
      if (p.CauseIsSource !== 'True' || !s || !matchesFilter(fc, p.ValidCause, s)) return false;
    }
    const tgtFilter = p.ValidTarget ?? p.ValidCard;
    if (tgtFilter) {
      const t = ev.target;
      const cand = t ? (t.kind === 'player' ? t.id : rc.g.obj(t.id)) : undefined;
      if (!cand || !matchesFilter(fc, tgtFilter, cand)) return false;
    }
    // "by another creature if they share a color" (Well-Laid Plans)
    if (p.RelativeToSource?.endsWith('.SharesColorWith')) {
      const s = ev.source ? rc.g.obj(ev.source) ?? rc.g.s.lki[ev.source]?.obj : undefined;
      const t = ev.target?.kind === 'object' ? rc.g.obj(ev.target.id) : undefined;
      if (!s || !t || s.id === t.id) return false;
      const colors = chars(rc.g, s).colors;
      if (!chars(rc.g, t).colors.some((c) => colors.includes(c))) return false;
    }
    return true;
  },
  *apply(rc, ev) {
    if (rc.repl.params.Prevent === 'True') return { ev, prevented: true };
    const redirect = redirectReplacer(rc.svars, rc.repl.params.ReplaceWith);
    if (redirect) {
      const to = redirectTarget(rc, ev)!;
      const name = to.kind === 'player' ? rc.g.pn(to.id) : rc.g.r(to.id);
      // "the next N damage ... is dealt to X instead": only that much moves, the rest still lands where it was headed
      if (redirect.api === 'ReplaceSplitDamage' && rc.effect) {
        const all = ev.amount ?? 0;
        const left = rc.effect.left ?? (redirect.params.VarName ? evalNum(ctxForSource(rc.g, rc.source, rc.svars), redirect.params.VarName) : 1);
        const n = Math.min(all, Math.max(0, left));
        rc.effect.left = left - n;
        rc.g.touch();
        if (!n) return { ev };
        rc.g.log(`${rc.g.nameOf(rc.source)}: ${n === all ? 'the' : n} damage is dealt to ${name} instead.`);
        if (n < all) {
          const src = ev.source ? rc.g.obj(ev.source) ?? null : null;
          yield* dealDamage(rc.g, src, to, n, { combat: !!ev.isCombat, sourceLki: src || !ev.source ? undefined : rc.g.s.lki[ev.source], noPrevention: !!ev.extra?.noPrevention });
          return { ev: { ...ev, amount: all - n } };
        }
        return { ev: { ...ev, target: to } };
      }
      rc.g.log(`${rc.g.nameOf(rc.source)}: the damage is dealt to ${name} instead.`);
      const next = redirect.params.SubAbility ? svarAbility(rc.svars, redirect.params.SubAbility) : undefined;
      if (next) {
        const ctx = ctxForSource(rc.g, rc.source, rc.svars);
        ctx.event = ev;
        yield* runChain(ctx, next, redirect.params.SubAbility);
      }
      return { ev: { ...ev, target: to } };
    }
    const chain = preventionChain(rc.svars, rc.repl.params);
    if (chain) {
      const ctx = ctxForSource(rc.g, rc.source, rc.svars);
      ctx.event = ev;
      const t = ev.target?.kind === 'object' ? rc.g.obj(ev.target.id) : undefined;
      if (t) ctx.scratch.replacedCard = t;
      yield* runChain(ctx, chain, rc.repl.params.ReplaceWith);
      const prevent = typeof ctx.scratch.preventedDamage === 'number' ? (ctx.scratch.preventedDamage as number) : (ev.amount ?? 0);
      const left = Math.max(0, (ev.amount ?? 0) - prevent);
      if (prevent > 0) rc.g.log(`${rc.g.nameOf(rc.source)}: ${prevent} damage is prevented.`);
      return left <= 0 ? { ev: { ...ev, amount: 0 }, prevented: true } : { ev: { ...ev, amount: left } };
    }
    const instead = insteadChain(rc.svars, rc.repl.params);
    if (instead) {
      const ctx = ctxForSource(rc.g, rc.source, rc.svars);
      ctx.controller = rc.controller;
      ctx.event = ev;
      ctx.remembered = [...(rc.remembered ?? [])];
      ctx.imprinted = [...(rc.effect?.imprinted ?? [])];
      const updated = rc.repl.params.ReplacementResult === 'Updated';
      if (!updated && !rc.effect && svarAbility(rc.svars, instead.params.SubAbility)?.api !== 'ReplaceEffect') rc.g.log(`${rc.g.nameOf(rc.source)} replaces ${ev.amount} damage.`);
      yield* runChain(ctx, instead, rc.repl.params.ReplaceWith);
      if (updated) return { ev };
      if (typeof ctx.scratch.newDamage === 'number') return { ev: { ...ev, amount: ctx.scratch.newDamage as number } };
      return { ev: { ...ev, amount: 0, extra: { ...ev.extra, replaced: true } }, prevented: true };
    }
    const sub = damageAmountReplacer(rc.svars, rc.repl.params.ReplaceWith)!;
    const ctx = ctxForSource(rc.g, rc.source, rc.svars);
    ctx.event = ev;
    const n = Math.max(0, evalNum(ctx, sub.params.VarValue ?? 'X'));
    if (n !== ev.amount) rc.g.log(`${rc.g.nameOf(rc.source)}: ${ev.amount} damage becomes ${n}.`);
    return n <= 0 ? { ev: { ...ev, amount: 0 }, prevented: true } : { ev: { ...ev, amount: n } };
  },
});

function redirectTarget(rc: ReplacementCtx, ev: GameEvent): TargetRef | undefined {
  const sub = redirectReplacer(rc.svars, rc.repl.params.ReplaceWith)!;
  const def = rc.repl.params.DamageTarget ?? sub.params.VarValue ?? 'Self';
  let to: TargetRef | undefined;
  if (def === 'Self' || def === 'EffectSource') to = rc.source.zone === 'battlefield' || def === 'Self' ? { kind: 'object', id: rc.source.id } : undefined;
  else if (def === 'Enchanted' || def === 'Equipped') to = rc.source.attachedTo ? { kind: 'object', id: rc.source.attachedTo } : undefined;
  else {
    const ctx = ctxForSource(rc.g, rc.source, rc.svars);
    ctx.event = ev;
    ctx.remembered = rc.remembered ?? [];
    ctx.imprinted = rc.effect?.imprinted ?? [];
    const r = resolveDefined(ctx, def);
    to = r.objects[0] ? { kind: 'object', id: r.objects[0].id } : r.players[0] ? { kind: 'player', id: r.players[0] } : undefined;
  }
  if (!to) return undefined;
  if (to.kind === 'object') {
    const o = rc.g.obj(to.id);
    if (!o || o.zone !== 'battlefield') return undefined;
  }
  // already going there: nothing to replace
  if (ev.target && ev.target.kind === to.kind && ev.target.id === to.id) return undefined;
  return to;
}
