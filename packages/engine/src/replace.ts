// Replacement effects (CR 614). Handlers are registered with registerReplacement(event, handler).
import type { G } from './core.js';
import type { ScriptAbility } from '@commandery/shared';
import type { GameEvent, GameObject } from './state.js';
import type { Gen } from './util.js';
import { chars } from './characteristics.js';
import { getReplacement } from './registry.js';
import { svarAbility } from './abilities.js';
import { removeEffects } from './effectsUtil.js';
import { ctxFor, runChain } from './resolve.js';
import { conditionOk, ctxForSource, UnsupportedValue } from './values.js';
import { UnsupportedDefined } from './defined.js';

export interface ReplOutcome {
  ev: GameEvent;
  prevented: boolean;
}

type Step = 'swap' | 'plus' | 'each' | 'times';
/** When each kind of step comes. Someone getting tokens, counters or life adds first and doubles last (Hardened Scales, then Doubling
 *  Season); someone being dealt damage has it doubled before anything is added (Torbran with Fiery Emancipation). */
const ORDERED: Partial<Record<GameEvent['type'], Record<Step, number>>> = {
  CreateToken: { plus: 0, swap: 1, each: 2, times: 3 },
  AddCounter: { plus: 0, swap: 1, each: 2, times: 3 },
  GainLife: { plus: 0, swap: 1, each: 2, times: 3 },
  DamageDone: { swap: 0, times: 1, each: 2, plus: 3 },
};
function stepOf(r: ScriptAbility, svars: Record<string, string>): Step {
  const sub = svarAbility(svars, r.params.ReplaceWith);
  if (!sub) return 'swap';
  if (sub.api === 'ReplaceToken') return sub.params.Type === 'AddToken' ? (sub.params.Amount ? 'plus' : 'each') : (sub.params.Type ?? 'Amount') === 'Amount' ? 'times' : 'swap';
  const text = Object.values(sub.params).map((v) => svars[v] ?? v).join(' ');
  return /\/(Twice|Thrice|Times)\b/.test(text) ? 'times' : /\/Plus\b/.test(text) ? 'plus' : 'swap';
}

export function* applyReplacements(g: G, ev0: GameEvent): Gen<ReplOutcome> {
  let ev = ev0;
  const used = new Set<string>();
  for (let round = 0; round < 12; round++) {
    // collect candidates
    const cands: GameObject[] = [];
    const seen = new Set<string>();
    const add = (o: GameObject | undefined) => {
      if (o && !seen.has(o.id)) { seen.add(o.id); cands.push(o); }
    };
    if (ev.card) add(g.obj(ev.card));
    for (const id of g.s.battlefield) add(g.obj(id));
    for (const p of g.s.seatOrder) for (const id of g.s.lists[p].command) add(g.obj(id));
    if (ev.source) add(g.obj(ev.source));
    // self-replacements first, then by timestamp
    cands.sort((a, b) => (a.id === ev.card ? -1 : 0) - (b.id === ev.card ? -1 : 0) || a.ts - b.ts);
    let applied = false;
    // the affected player orders replacements that add and multiply (616.1): the order that player would want, else by timestamp
    const ranks = ORDERED[ev.type];
    const rounds = ranks && cands.some((o) => chars(g, o).replacements.some((r) => r.api === ev.type)) ? [0, 1, 2, 3] : [0];
    for (const rank of rounds) {
      for (const o of cands) {
        const c = chars(g, o);
        for (let i = 0; i < c.replacements.length; i++) {
          const r = c.replacements[i];
          if (r.api !== ev.type) continue;
          // (what it says is part of the key: a Clone that has become something else has other replacements in the same places)
          const key = `${o.id}#${i}#${r.raw}`;
          if (used.has(key)) continue;
          if (ranks && ranks[stepOf(r, c.svars)] !== rank) continue;
          const h = getReplacement(r.api);
          if (!h) continue;
          // a commander waiting in the command zone replaces nothing unless the line says it works from there
          const zone = r.params.ActiveZones ?? r.params.EffectZone ?? (o.zone === 'command' && !o.variant && !o.isToken ? 'Battlefield' : undefined);
          if (zone && !zone.toLowerCase().split(',').includes(o.zone) && !(o.id === ev.card)) continue;
          if (!zone && o.zone !== 'battlefield' && o.zone !== 'command' && o.id !== ev.card) continue;
          const rc = { g, source: o, controller: o.controller, repl: r, svars: c.svars, ...(o.remembered.length ? { remembered: o.remembered } : {}) };
          try { if (!conditionOk(ctxForSource(g, o, c.svars), r.params) || !h.applies(rc, ev)) continue; } catch (e) { if (e instanceof UnsupportedValue || e instanceof UnsupportedDefined) continue; throw e; }
          used.add(key);
          const res = yield* h.apply(rc, ev);
          if (res.prevented) return { ev: res.ev, prevented: true };
          ev = res.ev;
          applied = true;
          break;
        }
        if (applied) break;
      }
      if (applied) break;
    }
    // replacement effects created by resolved spells and abilities (Fog, "if it would die this turn, exile it instead", ...)
    if (!applied) {
      for (const e of g.s.effects) {
        if (!e.repl || e.repl.line.api !== ev.type) continue;
        const key = `eff${e.id}`;
        if (used.has(key)) continue;
        const h = getReplacement(e.repl.line.api);
        if (!h) continue;
        const src = (e.source ? g.obj(e.source) ?? g.s.lki[e.source]?.obj : undefined) ?? firstObject(g);
        if (!src) continue;
        const rc = { g, source: src, controller: e.controller, repl: e.repl.line, svars: e.repl.svars, remembered: e.repl.remembered, effect: e.repl };
        if (!h.applies(rc, ev)) continue;
        used.add(key);
        const res = yield* h.apply(rc, ev);
        // "the next time ...": the effect exiles itself from the command zone once it has applied (ExileEffect sub-ability)
        if (e.repl.left === 0 || exilesItself(e.repl.svars, e.repl.line.params.ReplaceWith)) removeEffects(g, (x) => x.id === e.id);
        if (res.prevented) return { ev: res.ev, prevented: true };
        ev = res.ev;
        applied = true;
        break;
      }
    }
    // prevention shields ("prevent the next 3 damage that would be dealt to any target this turn")
    if (!applied && ev.type === 'DamageDone' && ev.target && (ev.amount ?? 0) > 0) {
      for (const e of g.s.effects) {
        const sh = e.shield;
        if (!sh || sh.remaining <= 0 || used.has(`sh${e.id}`) || sh.target.kind !== ev.target.kind || sh.target.id !== ev.target.id || (sh.combatOnly && !ev.isCombat)) continue;
        used.add(`sh${e.id}`);
        const n = Math.min(sh.remaining, ev.amount ?? 0);
        sh.remaining -= n;
        g.log(`${sh.sourceName} prevents ${n} damage.`);
        g.touch();
        const left = (ev.amount ?? 0) - n;
        // "for each 1 damage prevented this way, ..." (Temper, Candles' Glow)
        const after = sh.then ? svarAbility(sh.then.svars, sh.then.sub) : undefined;
        if (sh.then && after && n > 0) {
          const actx = ctxFor(g, { controller: e.controller, source: e.source ? g.obj(e.source) : undefined, sourceName: sh.sourceName, svars: { ...sh.then.svars, PreventedDamage: `Number$${n}` } });
          actx.scratch.shieldTarget = sh.then.on;
          yield* runChain(actx, after);
        }
        if (left <= 0) return { ev: { ...ev, amount: 0 }, prevented: true };
        ev = { ...ev, amount: left };
        applied = true;
        break;
      }
    }
    if (!applied) break;
  }
  return { ev, prevented: false };
}

function firstObject(g: G): GameObject | undefined {
  for (const id of g.s.battlefield) { const o = g.obj(id); if (o) return o; }
  for (const o of Object.values(g.s.objects)) return o;
  return undefined;
}

/** Does the `ReplaceWith$` chain contain `ChangeZone | Defined$ Self | Origin$ Command` (the Forge effect card leaving)? */
export function exilesItself(svars: Record<string, string>, name: string | undefined): boolean {
  const seen = new Set<string>();
  let n = name;
  while (n && !seen.has(n)) {
    seen.add(n);
    const sub = svarAbility(svars, n);
    if (!sub) return false;
    const p = sub.params;
    if (sub.api === 'ChangeZone' && (p.Defined ?? 'Self') === 'Self' && (p.Origin ?? '').toLowerCase() === 'command') return true;
    n = p.SubAbility;
  }
  return false;
}
