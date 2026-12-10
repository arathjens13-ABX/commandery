// Replacement `Event$ GainLife` that changes the amount (Boon Reflection, Rhox Faithmender, Alhammarret's Archive: "twice that much")
// or prevents the gain. ops.gainLife is synchronous, so these are applied there (no choices are involved), one per source.
import type { PlayerId, ScriptAbility } from '@commandery/shared';
import type { G } from '../core.js';
import type { GameObject } from '../state.js';
import { registerReplacement, registerValue } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { chars } from '../characteristics.js';
import { evalNum, ctxForSource, conditionOk } from '../values.js';

registerValue('ReplaceCount$LifeGained', (ctx) => ctx.event?.amount ?? 0);
registerValue('ReplaceCount$Number', (ctx) => ctx.event?.amount ?? 0);

/** `ReplaceWith$ X` = `DB$ ReplaceEffect | VarName$ LifeGained | VarValue$ Y` with nothing after it. */
export function lifeGainReplacer(svars: Record<string, string>, name: string | undefined, varName = 'LifeGained'): ScriptAbility | undefined {
  const sub = svarAbility(svars, name);
  return sub && sub.api === 'ReplaceEffect' && sub.params.VarName === varName && !sub.params.SubAbility ? sub : undefined;
}
/** `Event$ Mill` with `VarName$ Number` (Bruvac the Grandiloquent, The Water Crystal). */
export function millReplacer(svars: Record<string, string>, name: string | undefined): ScriptAbility | undefined {
  return lifeGainReplacer(svars, name, 'Number');
}

const LIFE_PARAMS = ['ActiveZones', 'ValidPlayer', 'ReplaceWith', 'Prevent', 'Description', 'EffectZone', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'];
registerReplacement('Mill', {
  handledParams: LIFE_PARAMS,
  // applied by applyAmountReplacements from ops.millCards
  applies() { return false; },
  *apply(_rc, ev) { return { ev }; },
});
registerReplacement('GainLife', {
  handledParams: LIFE_PARAMS,
  // applied by applyLifeGainReplacements (gainLife is not a generator)
  applies() { return false; },
  *apply(_rc, ev) { return { ev }; },
});

function playerOk(g: G, spec: string | undefined, you: PlayerId, who: PlayerId, remembered: string[] = []): boolean {
  if (!spec) return true;
  return spec.split(',').map((s) => s.replace(/^Player\.(You|Opponent)$/, '$1')).some((s) => (s === 'You' ? who === you : s === 'Opponent' ? g.opponents(you).includes(who) : s === 'Player' ? true : s === 'Player.IsRemembered' ? remembered.includes(who) || remembered.includes('p:' + who) : false));
}

/** The amount `player` actually gains after "twice that much" / "can't gain life" replacements. */
export function applyLifeGainReplacements(g: G, player: PlayerId, n: number): number {
  return applyAmountReplacements(g, 'GainLife', 'LifeGained', player, n);
}

/** Synchronous "that many instead" replacements keyed on a player and an amount. */
export function applyAmountReplacements(g: G, api: string, varName: string, player: PlayerId, n: number): number {
  let amount = n;
  const apply = (src: GameObject, ctrl: PlayerId, line: ScriptAbility, svars: Record<string, string>, remembered?: string[]): boolean => {
    const p = line.params;
    if (!playerOk(g, p.ValidPlayer, ctrl, player, remembered)) return false;
    if (p.Prevent === 'True') { amount = 0; return true; }
    const sub = lifeGainReplacer(svars, p.ReplaceWith, varName);
    if (!sub) return false;
    const ctx = ctxForSource(g, src, svars);
    ctx.controller = ctrl;
    if (!conditionOk(ctx, p)) return false;
    ctx.event = { type: api, player, amount } as typeof ctx.event;
    amount = Math.max(0, evalNum(ctx, sub.params.VarValue ?? 'X'));
    return true;
  };
  const objs = [...g.s.battlefield, ...g.s.seatOrder.flatMap((p) => g.s.lists[p].command)].map((id) => g.obj(id)).filter((o): o is GameObject => !!o);
  for (const o of objs.sort((a, b) => a.ts - b.ts)) {
    const c = chars(g, o);
    for (const r of c.replacements) {
      if (r.api !== api || amount <= 0) continue;
      const zone = (r.params.ActiveZones ?? 'Battlefield').toLowerCase().split(',');
      if (!zone.includes(o.zone)) continue;
      apply(o, o.controller, r, c.svars);
    }
  }
  for (const e of g.s.effects) {
    if (!e.repl || e.repl.line.api !== api || amount <= 0) continue;
    const src = e.source ? g.obj(e.source) ?? g.s.lki[e.source]?.obj : undefined;
    if (src) apply(src, e.controller, e.repl.line, e.repl.svars, e.repl.remembered);
  }
  return amount;
}
