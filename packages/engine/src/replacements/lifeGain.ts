// Replacement `Event$ GainLife` that changes the amount (Boon Reflection, Rhox Faithmender, Alhammarret's Archive: "twice that much")
// or prevents the gain. ops.gainLife is synchronous, so these are applied there (no choices are involved), one per source.
import type { PlayerId, ScriptAbility } from '@commandery/shared';
import type { G } from '../core.js';
import type { GameObject } from '../state.js';
import { registerReplacement, registerValue } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { chars } from '../characteristics.js';
import { loseLife } from '../ops.js';
import { runChain } from '../resolve.js';
import { exilesItself } from '../replace.js';
import { removeEffects } from '../effectsUtil.js';
import type { Gen } from '../util.js';
import { evalNum, ctxForSource, conditionOk } from '../values.js';

registerValue('ReplaceCount$LifeGained', (ctx) => ctx.event?.amount ?? 0);
registerValue('ReplaceCount$Number', (ctx) => ctx.event?.amount ?? 0);
registerValue('ReplaceCount$Amount', (ctx) => ctx.event?.amount ?? 0);
registerValue('ReplaceCount$Num', (ctx) => ctx.event?.amount ?? 0);
registerValue('ReplaceCount$Ignore', (ctx) => ctx.event?.amount ?? 0);

/** `ReplaceWith$ X` = `DB$ ReplaceEffect | VarName$ LifeGained | VarValue$ Y` with nothing after it. */
export function lifeGainReplacer(svars: Record<string, string>, name: string | undefined, varName = 'LifeGained'): ScriptAbility | undefined {
  const sub = svarAbility(svars, name);
  return sub && sub.api === 'ReplaceEffect' && sub.params.VarName === varName && !sub.params.SubAbility ? sub : undefined;
}
/** `Event$ Mill` with `VarName$ Number` (Bruvac the Grandiloquent, The Water Crystal). */
export function millReplacer(svars: Record<string, string>, name: string | undefined): ScriptAbility | undefined {
  return lifeGainReplacer(svars, name, 'Number');
}

const LIFE_PARAMS = ['ActiveZones', 'ValidSource', 'SourceController', 'ValidPlayer', 'ReplaceWith', 'Prevent', 'Description', 'EffectZone', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'];
registerReplacement('Mill', {
  handledParams: LIFE_PARAMS,
  // applied by applyAmountReplacements from ops.millCards
  applies() { return false; },
  *apply(_rc, ev) { return { ev }; },
});
registerReplacement('LifeReduced', {
  handledParams: [...LIFE_PARAMS, 'Result', 'IsDamage', 'PlayerTurn', 'Monarch', 'Layer'],
  // applied by applyLifeReduced from ops.loseLife / ops.dealDamage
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
    // "if a spell or ability would cause its controller to gain life, that player loses that much life instead" (Rain of Gore)
    if (p.ValidSource === 'SpellAbility' && p.SourceController === 'True') {
      if (g.resolvingCtrl !== player) return false;
      const lost = amount;
      amount = 0;
      loseLife(g, player, lost, src);
      return true;
    }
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

/** "If an opponent would lose life during your turn, they lose twice that much" and "damage that would reduce your life total
 * to less than 1 reduces it to 1 instead" (Bloodletter of Aclazotz, Ali from Cairo, Worship). Returns the life actually lost. */
export function applyLifeReduced(g: G, player: PlayerId, n: number, isDamage: boolean): number {
  let amount = n;
  const apply = (src: GameObject, ctrl: PlayerId, line: ScriptAbility, svars: Record<string, string>): void => {
    const p = line.params;
    const m = /^(.*?)(?:\.lifeGE(\d+))?$/.exec(p.ValidPlayer ?? '');
    const life = g.player(player).life;
    if (m?.[2] && life < parseInt(m[2], 10)) return;
    if (!playerOk(g, m?.[1] || undefined, ctrl, player)) return;
    if (p.IsDamage === 'True' && !isDamage) return;
    if (p.PlayerTurn === 'True' && g.s.activePlayer !== ctrl) return;
    const lt = /^LT(\d+)$/.exec(p.Result ?? '');
    if (lt && !(life - amount < parseInt(lt[1], 10))) return;
    // Layer$ CantHappen: "damage doesn't cause you to lose life" while you're the monarch (Archon of Coronation)
    if (p.Layer === 'CantHappen') {
      if (p.Monarch === 'True' && g.s.monarch !== ctrl) return;
      amount = 0;
      return;
    }
    const sub = lifeGainReplacer(svars, p.ReplaceWith, 'Amount');
    if (!sub) return;
    const ctx = ctxForSource(g, src, svars);
    ctx.controller = ctrl;
    if (!conditionOk(ctx, p)) return;
    ctx.event = { type: 'LifeReduced', player, amount } as typeof ctx.event;
    amount = Math.max(0, evalNum(ctx, sub.params.VarValue ?? 'X'));
  };
  const objs = [...g.s.battlefield, ...g.s.seatOrder.flatMap((p) => g.s.lists[p].command)].map((id) => g.obj(id)).filter((o): o is GameObject => !!o);
  for (const o of objs.sort((a, b) => a.ts - b.ts)) {
    const c = chars(g, o);
    for (const r of c.replacements) {
      if (r.api !== 'LifeReduced' || amount <= 0) continue;
      if (!(r.params.ActiveZones ?? 'Battlefield').toLowerCase().split(',').includes(o.zone)) continue;
      apply(o, o.controller, r, c.svars);
    }
  }
  return amount;
}

/** A `ReplaceWith$` chain made only of `DB$ ReplaceEffect` steps (Pixie Guide: Number+1 then Ignore+1). */
export function replaceChain(svars: Record<string, string>, name: string | undefined): ScriptAbility[] | undefined {
  const out: ScriptAbility[] = [];
  const seen = new Set<string>();
  let cur = name;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const sub = svarAbility(svars, cur);
    if (!sub || sub.api !== 'ReplaceEffect' || !sub.params.VarName) return undefined;
    out.push(sub);
    cur = sub.params.SubAbility;
  }
  return out.length ? out : undefined;
}

/** Multi-variable replacements ("roll that many dice plus one and ignore the lowest", "proliferate twice", "scry that many plus one",
 * "copy it that many times plus one"). `vars` holds the event's numbers; the returned object has them after every matching replacement. */
export function applyVarReplacements(g: G, api: string, player: PlayerId, vars: Record<string, number>): Record<string, number> {
  const out = { ...vars };
  const apply = (src: GameObject, ctrl: PlayerId, line: ScriptAbility, svars: Record<string, string>): void => {
    if (!playerOk(g, line.params.ValidPlayer, ctrl, player)) return;
    const chain = replaceChain(svars, line.params.ReplaceWith);
    if (!chain) return;
    const ctx = ctxForSource(g, src, svars);
    ctx.controller = ctrl;
    if (!conditionOk(ctx, line.params)) return;
    for (const step of chain) {
      const k = step.params.VarName;
      ctx.event = { type: api, player, amount: out[k] ?? 0 } as typeof ctx.event;
      out[k] = Math.max(0, evalNum(ctx, step.params.VarValue ?? 'X'));
    }
  };
  const objs = [...g.s.battlefield, ...g.s.seatOrder.flatMap((p) => g.s.lists[p].command)].map((id) => g.obj(id)).filter((o): o is GameObject => !!o);
  for (const o of objs.sort((a, b) => a.ts - b.ts)) {
    const c = chars(g, o);
    for (const r of c.replacements) {
      if (r.api !== api) continue;
      if (!(r.params.ActiveZones ?? 'Battlefield').toLowerCase().split(',').includes(o.zone)) continue;
      apply(o, o.controller, r, c.svars);
    }
  }
  return out;
}
/** "If you would gain life, draw that many cards instead" (Lich, Tainted Remedy, Eligeth): a whole other action takes the event's place.
 *  Runs it and returns true when there is one. */
export function* replaceWithAction(g: G, api: string, player: PlayerId, amount: number): Gen<boolean> {
  if (amount <= 0) return false;
  const objs = [...g.s.battlefield, ...g.s.seatOrder.flatMap((p) => g.s.lists[p].command)].map((id) => g.obj(id)).filter((o): o is GameObject => !!o);
  for (const o of objs.sort((a, b) => a.ts - b.ts)) {
    const c = chars(g, o);
    for (const r of c.replacements) {
      const p = r.params;
      if (r.api !== api || p.Prevent || p.ValidSource || !(p.ActiveZones ?? 'Battlefield').toLowerCase().split(',').includes(o.zone)) continue;
      const sub = svarAbility(c.svars, p.ReplaceWith);
      if (!sub || sub.api === 'ReplaceEffect' || !playerOk(g, p.ValidPlayer, o.controller, player)) continue;
      const ctx = ctxForSource(g, o, c.svars);
      if (!conditionOk(ctx, p)) continue;
      ctx.event = { type: api, player, amount } as typeof ctx.event;
      ctx.scratch.replacedPlayer = player;
      yield* runChain(ctx, sub, p.ReplaceWith);
      return true;
    }
  }
  // "the next time you would lose the game this turn, instead ..." (Stunning Reversal, Nira, Puresteel Angel's emblem)
  for (const e of [...g.s.effects]) {
    if (!e.repl || e.repl.line.api !== api) continue;
    const p = e.repl.line.params;
    const sub = svarAbility(e.repl.svars, p.ReplaceWith);
    const src = e.source ? g.obj(e.source) ?? g.s.lki[e.source]?.obj : undefined;
    if (p.Prevent || !src || !sub || sub.api === 'ReplaceEffect' || !playerOk(g, p.ValidPlayer, e.controller, player, e.repl.remembered)) continue;
    const ctx = ctxForSource(g, src, e.repl.svars);
    ctx.controller = e.controller;
    ctx.remembered = [...(e.repl.remembered ?? [])];
    if (!conditionOk(ctx, p)) continue;
    ctx.event = { type: api, player, amount } as typeof ctx.event;
    ctx.scratch.replacedPlayer = player;
    if (exilesItself(e.repl.svars, p.ReplaceWith)) removeEffects(g, (x) => x.id === e.id);
    yield* runChain(ctx, sub, p.ReplaceWith);
    return true;
  }
  return false;
}
/** "If you would lose the game, instead ..." (Exquisite Archangel, Lich's Mirror). */
export function* replaceGameLoss(g: G, player: PlayerId): Gen<boolean> {
  const p = g.player(player);
  if (!(yield* replaceWithAction(g, 'GameLoss', player, 1))) return false;
  p.triedDrawEmpty = false;
  return true;
}
/** "If your life total would be reduced to 0 or less, instead transform CARDNAME and your life total becomes 3" (Enduring Angel). */
export function* replaceLifeAtZero(g: G, player: PlayerId): Gen<boolean> {
  for (const id of [...g.s.battlefield]) {
    const o = g.obj(id);
    if (!o || o.controller !== player) continue;
    const c = chars(g, o);
    const r = c.replacements.find((x) => x.api === 'LifeReduced' && x.params.Result === 'LE0');
    const sub = r && svarAbility(c.svars, r.params.ReplaceWith);
    if (!r || !sub) continue;
    // the total stops at the new number: going there from below isn't gaining life
    const next = sub.params.SubAbility ? svarAbility(c.svars, sub.params.SubAbility) : undefined;
    if (next?.api === 'SetLife') g.player(player).life = parseInt(next.params.LifeAmount ?? '1', 10);
    yield* runChain(ctxForSource(g, o, c.svars), sub, r.params.ReplaceWith);
    return true;
  }
  return false;
}
/** "If you would pay life while your library has at least that many cards in it, exile that many from the top instead" (Ashiok). */
export function lifePaidByLibrary(g: G, player: PlayerId, n: number): GameObject | undefined {
  if (n <= 0 || g.s.lists[player].library.length < n) return undefined;
  return g.s.battlefield.map((id) => g.obj(id)).find((o) => !!o && o.controller === player && chars(g, o).replacements.some((r) => r.api === 'PayLife'));
}
registerReplacement('PayLife', {
  handledParams: [...LIFE_PARAMS, 'Amount'],
  // applied by ops.payLife
  applies() { return false; },
  *apply(_rc, ev) { return { ev }; },
});
for (const api of ['RollDice', 'RollPlanarDice', 'Proliferate', 'Scry', 'CopySpell']) {
  registerReplacement(api, {
    handledParams: [...LIFE_PARAMS, 'ValidSpell', 'AILogic'],
    // applied by applyVarReplacements from the effect itself
    applies() { return false; },
    *apply(_rc, ev) { return { ev }; },
  });
}
// Event$ RemoveCounter | Layer$ CantHappen: consulted by ops.removeCounters
registerReplacement('RemoveCounter', {
  handledParams: ['ActiveZones', 'ValidCard', 'ValidCounterType', 'Layer', 'Description', 'EffectZone', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies() { return false; },
  *apply(_rc, ev) { return { ev }; },
});
