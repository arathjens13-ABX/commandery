// Continuous-effect bookkeeping helpers (creation and expiry, including control-change reverts).
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { G } from './core.js';
import type { ContEffect, Mods } from './state.js';

export type Duration = ContEffect['duration'];

export function durationFromForge(d: string | undefined): Duration {
  switch ((d ?? 'EndOfTurn').trim()) {
    case 'Permanent': return 'forever';
    case 'UntilYourNextTurn': case 'UntilYourNextUntap': case 'UntilYourNextUpkeep': case 'UntilTheEndOfYourNextTurn': return 'yourNextTurn';
    case 'UntilEndOfCombat': case 'UntilHostLeavesPlayOrEndOfCombat': return 'endOfCombat';
    case 'UntilTheEndOfYourNextUntap': return 'yourNextUntap';
    case 'UntilTheEndOfYourNextUpkeep': return 'yourNextUpkeep';
    case 'UntilNextEndStep': return 'nextEndStep';
    case 'ThisTurnAndNextTurn': return 'nextTurnEnd';
    case 'UntilHostLeavesPlay': case 'WhileHostRemains': case 'AsLongAsInPlay': return 'whileSource';
    // "for as long as you control CARDNAME" (Dungeon Geists, Icefall Regent, Dragonlord Silumgar-style effects): the source is on the battlefield under that player's control
    case 'AsLongAsControl': return 'whileControl';
    default: return 'eot';
  }
}

/** A duration and what ends it early: "for as long as this remains tapped" (Tawnos's Weaponry), "until it becomes unattached". */
export function lasting(d: string | undefined): { duration: Duration; ends?: ContEffect['ends'] } {
  if (d?.trim() === 'UntilUntaps') return { duration: 'whileSource', ends: { untap: true } };
  if (d?.trim() === 'UntilUnattached') return { duration: 'whileSource', ends: { unattach: true } };
  return { duration: durationFromForge(d) };
}

export function addEffect(g: G, e: { controller: PlayerId; source?: ObjectId; duration: Duration; objs?: ObjectId[]; filter?: string; mods: Mods; untilPlayer?: PlayerId; ends?: ContEffect['ends'] }): ContEffect {
  const src = e.source ? g.obj(e.source) ?? g.s.lki[e.source]?.obj : undefined;
  const eff: ContEffect = { id: ++g.s.nextMisc, ts: g.ts(), turn: g.s.turn, ...(src ? { from: src.faceDown ? 'A face-down card' : g.nameOf(src) } : {}), ...e };
  g.s.effects.push(eff);
  g.touch();
  return eff;
}

/** Remove effects matching `pred`; reverts control changes. */
export function removeEffects(g: G, pred: (e: ContEffect) => boolean): void {
  const keep: ContEffect[] = [];
  let changed = false;
  for (const e of g.s.effects) {
    if (!pred(e)) { keep.push(e); continue; }
    changed = true;
    if (e.mods.control && e.mods.prevControl) {
      for (const [id, prev] of Object.entries(e.mods.prevControl)) {
        const o = g.obj(id);
        if (o && o.zone === 'battlefield' && o.controller === e.mods.control) {
          const p = g.s.players.find((x) => x.id === prev);
          o.controller = p && p.status === 'playing' ? prev : o.owner;
          o.ctrlTs = g.ts();
        }
      }
    }
  }
  if (changed) { g.s.effects = keep; g.touch(); }
}
