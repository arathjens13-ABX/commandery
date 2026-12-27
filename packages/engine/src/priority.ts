// Priority rounds (CR 117): the loop that gives players priority, handles passes, stops/yields, stack resolution.
import type { PlayerId, StopSettings, Step, ObjectId } from '@commandery/shared';
import type { G } from './core.js';
import type { Gen } from './util.js';
import { performSBA } from './sba.js';
import { putPendingTriggers, resolveTop } from './stack.js';
import { legalActions, topStackGroup, castSpell, castPrepared, activateAbility, playLand, performSpecial, type ActionAux } from './cast.js';
import { chars } from './characteristics.js';
import type { StackItem } from './state.js';
import { removeEffects } from './effectsUtil.js';
import { evalNum } from './values.js';
import { ctxForSource } from './values.js';
import { cmp } from './filters.js';
import { emit } from './events.js';
import { cardSupport } from './support.js';
import { storageNudge } from './storageNudge.js';

/** SBA + trigger placement until nothing changes (117.5). */
export function* checkpoint(g: G): Gen<void> {
  for (let i = 0; i < 1000; i++) {
    const a = yield* performSBA(g);
    if (g.finished()) return;
    cleanupEffects(g);
    emit(g, { type: 'Always' }); // state triggers (603.8)
    const waiting = g.s.pending.length > 0;
    const b = yield* putPendingTriggers(g);
    // a trigger with no legal target is dropped here, which can free its source to leave (a Saga after its last chapter)
    if (!a && !b && !(waiting && (yield* performSBA(g)))) return;
  }
  throw new Error('checkpoint did not converge');
}

/** Remove continuous effects whose duration ended because their source left. */
export function cleanupEffects(g: G): void {
  const s = g.s;
  removeEffects(g, (e) => {
    // "until end of turn or until CARDNAME leaves": the turn's cleanup handles the first half
    if (e.ends?.leaves && (!e.source || s.objects[e.source]?.zone !== 'battlefield')) return true;
    if (e.ends?.check) {
      const o = e.objs?.[0] ? g.obj(e.objs[0]) : undefined;
      const host = e.source ? g.obj(e.source) : undefined;
      if (!o || o.zone !== 'battlefield') return true;
      const { value, compare, svars } = e.ends.check;
      const m = /^(GE|GT|LE|LT|EQ|NE)(.+)$/.exec(compare);
      const right = m && (/^\d+$/.test(m[2]) ? +m[2] : host ? evalNum(ctxForSource(g, host, svars), m[2]) : undefined);
      if (m && right !== undefined && cmp(m[1], evalNum(ctxForSource(g, o, svars), value) ?? 0, right ?? 0)) return true;
    }
    if (e.duration !== 'whileSource' && e.duration !== 'untilLeaves' && e.duration !== 'whileControl') return false;
    const src = e.source ? s.objects[e.source] : undefined;
    if (!src || src.zone !== 'battlefield') return true;
    if (e.duration === 'whileControl' && src.controller !== e.controller) return true;
    if (e.ends?.loseControl && src.controller !== e.controller) return true;
    if (e.ends?.untap && !src.tapped) return true;
    if (e.ends?.unattach && !e.objs?.includes(src.attachedTo as ObjectId)) return true;
    return false;
  });
}

function stepName(s: Step): Step {
  return s;
}

function stopsFor(g: G, pid: PlayerId): StopSettings {
  return g.player(pid).stops;
}

/** Does something on the stack target `pid` or their permanents (forces priority)? */
function stackTargetsPlayer(g: G, pid: PlayerId): boolean {
  for (const it of g.s.stack) {
    if (it.controller === pid) continue;
    for (const ts of Object.values(it.targets)) for (const t of ts) {
      if (t.kind === 'player' && t.id === pid) return true;
      if (t.kind === 'object') { const o = g.obj(t.id); if (o && o.controller === pid) return true; }
    }
  }
  return false;
}

/** Is there anything for `pid` to do besides passing (mana abilities alone don't count)? */
export function hasRealAction(acts: ActionAux[]): boolean {
  return acts.some((a) => a.kind !== 'pass' && !(a.kind === 'activate' && a.action.type === 'activate' && a.action.isManaAbility));
}

/**
 * Manual table tools are only usable while holding priority, and the engine can't offer actions for parts of a card it doesn't
 * automate (a permanent whose abilities are partly or fully manual). So on their own main phase (empty stack, step in their
 * `myTurn` stops) a player who controls such a permanent still gets the stop: that is where they would reach for the tools.
 */
function manualToolsRelevant(g: G, pid: PlayerId): boolean {
  const s = g.s;
  if (s.activePlayer !== pid || s.stack.length > 0 || (s.step !== 'main1' && s.step !== 'main2')) return false;
  if (!g.player(pid).stops.myTurn.includes(s.step)) return false;
  for (const o of g.battlefieldOf(pid)) {
    if (o.isToken) continue;
    const d = g.def(o);
    if (d && cardSupport(d).level !== 'full') return true;
  }
  return false;
}

/** Smart auto-pass (StopSettings.autoPassNoActions, default on). Derived purely from state + the recorded setStops input. */
export function autoPassEnabled(g: G, pid: PlayerId): boolean {
  return g.player(pid).stops.autoPassNoActions !== false && !manualToolsRelevant(g, pid);
}

const nameIn = (list: readonly string[] | undefined, name: string) => !!list?.length && list.some((n) => n.toLowerCase() === name.toLowerCase());

/** An opponent's spell on top of the stack is on `pid`'s watch list: they get priority even when they would auto-pass or yield. */
export function watchHit(g: G, pid: PlayerId): boolean {
  const top = g.s.stack[g.s.stack.length - 1];
  return !!top && top.kind === 'spell' && top.controller !== pid && nameIn(g.player(pid).stops.watchFor, top.sourceName);
}

/** Should `pid` be considered for a priority decision right now (yields, stack, stops)? Auto-pass for "nothing to do" is applied by the caller. */
export function wantsPriority(g: G, pid: PlayerId): boolean {
  const s = g.s;
  const p = g.player(pid);
  const top: StackItem | undefined = s.stack[s.stack.length - 1];
  // auto-yield to triggers from named sources
  if (top && top.kind === 'triggered' && nameIn(p.stops.autoYield, top.sourceName)) return false;
  // yields
  const y = p.yieldUntil;
  if (y) {
    let active = true;
    if (y.kind === 'stackResolves' || y.kind === 'groupResolves') active = !!top && !!y.items?.includes(top.id) && y.turn === s.turn;
    else if (y.kind === 'endOfTurn') active = y.turn === s.turn;
    else if (y.kind === 'myTurn') active = !(s.activePlayer === pid && s.turn > y.turn);
    if (!active) p.yieldUntil = undefined;
    // letting a named group resolve is a decision about those very items, so it holds even when they target this player
    else if (y.kind === 'groupResolves' || !stackTargetsPlayer(g, pid)) return false;
  }
  if (s.stack.length > 0) return true;
  const stops = stopsFor(g, pid);
  const list = s.activePlayer === pid ? stops.myTurn : stops.opponentsTurn;
  return list.includes(stepName(s.step));
}

/** An attacker of `pid`'s got through and a card in hand (or a commander) can trade places with it: Ninjutsu, Sneak. That chance only
 *  exists after blocks, so the player is asked even without a stop there. */
function swapMoment(g: G, pid: PlayerId): boolean {
  const s = g.s;
  if (s.step !== 'declareBlockers' || s.activePlayer !== pid || s.stack.length || g.player(pid).yieldUntil) return false;
  if (!s.combat?.attackers.some((a) => !a.blocked && g.obj(a.id)?.controller === pid)) return false;
  const swaps = [...s.lists[pid].hand, ...s.lists[pid].command].filter((id) => { const o = g.obj(id); return !!o && chars(g, o).keywords.some((k) => /^(Ninjutsu|Sneak)\b/.test(k)); });
  return swaps.length > 0 && legalActions(g, pid).some((a) => (a.kind === 'activate' || a.kind === 'cast') && !!a.objId && swaps.includes(a.objId) && (a.kind === 'activate' || /sneak/i.test(a.action.label)));
}

/**
 * Run one priority round (a step's worth): returns when the step ends (everyone passed in succession with an empty stack)
 * or the game/turn ended.
 */
export function* priorityRound(g: G): Gen<void> {
  const s = g.s;
  let passes = 0;
  s.priority = s.activePlayer;
  if (g.player(s.priority).status !== 'playing') s.priority = g.nextPlayer(s.activePlayer);
  let guard = 0;
  while (true) {
    if (++guard > 200000) throw new Error('priority loop runaway');
    yield* checkpoint(g);
    if (g.finished() || g.s.turnAborted || g.s.endTurnNow || g.s.endCombatNow) return;
    const s2 = g.s;
    let pid = s2.priority;
    if (!pid || g.player(pid).status !== 'playing') {
      pid = g.nextPlayer(s2.activePlayer);
      s2.priority = pid;
    }
    const alive = g.alivePlayers().length;
    let acts: ActionAux[] | null = null;
    const watched = watchHit(g, pid);
    if (!watched && !wantsPriority(g, pid) && !swapMoment(g, pid)) {
      passes++;
    } else if (!watched && autoPassEnabled(g, pid) && !hasRealAction((acts = legalActions(g, pid)))) {
      passes++; // smart auto-pass: no spell, ability or special action available, so passing is the only possible answer
    } else {
      acts ??= legalActions(g, pid);
      const resp = yield {
        kind: 'priority', player: pid, prompt: watched ? `${s2.stack[s2.stack.length - 1]!.sourceName} was cast (on your watch list)` : s2.stack.length ? 'You have priority (stack is not empty)' : 'You have priority',
        actions: acts.map((a) => a.action), manualAllowed: true, aux: acts,
      } as never;
      if (g.finished()) return;
      if (resp.kind !== 'action') { continue; }
      const act = (acts as ActionAux[]).find((a) => a.action.id === resp.actionId);
      if (!act) continue;
      if (act.kind === 'pass') {
        passes++;
        if (act.until) {
          const items = act.until === 'stackResolves' ? g.s.stack : act.until === 'groupResolves' ? topStackGroup(g.s.stack) : null;
          g.player(pid).yieldUntil = { kind: act.until, ...(items ? { items: items.map((it) => it.id) } : {}), turn: g.s.turn };
        }
      } else {
        let done = false;
        if (act.kind === 'playLand') { yield* playLand(g, pid, act.objId!, act.faceIndex ?? 0); done = true; }
        else if (act.kind === 'cast') done = act.alt === 'prepared' ? yield* castPrepared(g, pid, act.objId!) : yield* castSpell(g, pid, act.objId!, act.optionKey ?? 0);
        else if (act.kind === 'activate') done = yield* activateAbility(g, pid, act.objId!, act.abIdx!);
        else if (act.kind === 'special') done = yield* performSpecial(g, pid, act);
        if (done) {
          passes = 0;
          g.player(pid).yieldUntil = undefined;
          g.s.priority = pid;
        }
        continue;
      }
    }
    if (passes >= alive) {
      if (g.s.stack.length === 0) {
        // last end step before a player's turn: offer to store a counter on their storage lands
        if (g.s.step === 'end' && (yield* storageNudge(g))) {
          passes = 0;
          g.s.priority = g.nextPlayer(g.s.activePlayer);
          continue;
        }
        return;
      }
      yield* resolveTop(g);
      passes = 0;
      g.s.priority = g.s.activePlayer;
      if (g.player(g.s.priority).status !== 'playing') g.s.priority = g.nextPlayer(g.s.activePlayer);
      continue;
    }
    g.s.priority = g.nextPlayer(pid);
  }
}

export { chars };
