import type { PlayerId, StopSettings, Step, ObjectId } from '@commandery/shared';
import type { G } from './core.js';
import { BREATHE, type Gen } from './util.js';
import { endInDraw, performSBA } from './sba.js';
import { LOOP_NOTE, LOOP_REASON, isBot } from './loopWatch.js';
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

/** CR 117.5 */
export function* checkpoint(g: G): Gen<void> {
  for (let i = 0; i < 1000; i++) {
    const a = yield* performSBA(g);
    if (g.finished()) return;
    cleanupEffects(g);
    emit(g, { type: 'Always' }); // state triggers (603.8)
    const waiting = g.s.pending.length > 0;
    const b = yield* putPendingTriggers(g);
    if (!a && !b && !(waiting && (yield* performSBA(g)))) return;
  }
  throw new Error('checkpoint did not converge');
}

export function cleanupEffects(g: G): void {
  const s = g.s;
  removeEffects(g, (e) => {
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

export function hasRealAction(acts: ActionAux[]): boolean {
  return acts.some((a) => a.kind !== 'pass' && !(a.kind === 'activate' && a.action.type === 'activate' && a.action.isManaAbility));
}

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

export function autoPassEnabled(g: G, pid: PlayerId): boolean {
  return g.player(pid).stops.autoPassNoActions !== false && !manualToolsRelevant(g, pid);
}

const nameIn = (list: readonly string[] | undefined, name: string) => !!list?.length && list.some((n) => n.toLowerCase() === name.toLowerCase());

export function watchHit(g: G, pid: PlayerId): boolean {
  const top = g.s.stack[g.s.stack.length - 1];
  return !!top && top.kind === 'spell' && top.controller !== pid && nameIn(g.player(pid).stops.watchFor, top.sourceName);
}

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
    else if (y.kind === 'groupResolves' || !stackTargetsPlayer(g, pid)) return false;
  }
  if (s.stack.length > 0) return true;
  const stops = stopsFor(g, pid);
  const list = s.activePlayer === pid ? stops.myTurn : stops.opponentsTurn;
  return list.includes(stepName(s.step));
}

function swapMoment(g: G, pid: PlayerId): boolean {
  const s = g.s;
  if (s.step !== 'declareBlockers' || s.activePlayer !== pid || s.stack.length || g.player(pid).yieldUntil) return false;
  if (!s.combat?.attackers.some((a) => !a.blocked && g.obj(a.id)?.controller === pid)) return false;
  const swaps = [...s.lists[pid].hand, ...s.lists[pid].command].filter((id) => { const o = g.obj(id); return !!o && chars(g, o).keywords.some((k) => /^(Ninjutsu|Sneak)\b/.test(k)); });
  return swaps.length > 0 && legalActions(g, pid).some((a) => (a.kind === 'activate' || a.kind === 'cast') && !!a.objId && swaps.includes(a.objId) && (a.kind === 'activate' || /sneak/i.test(a.action.label)));
}

export function* priorityRound(g: G): Gen<void> {
  const s = g.s;
  let passes = 0;
  s.priority = s.activePlayer;
  if (g.player(s.priority).status !== 'playing') s.priority = g.nextPlayer(s.activePlayer);
  g.loop.clear();
  while (true) {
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
    g.combo.mark(g, pid);
    const repeating = g.combo.run?.player === pid;
    const watched = watchHit(g, pid);
    if (g.loop.known && !s2.stack.length) g.loop.clear();
    // Worldgorger Dragon
    const looping = g.loop.known && !isBot(g, pid) && (acts = legalActions(g, pid)).some((a) => a.kind !== 'pass');
    if (!looping && !repeating && !watched && !wantsPriority(g, pid) && !swapMoment(g, pid)) {
      passes++;
    } else if (!looping && !repeating && !watched && autoPassEnabled(g, pid) && !hasRealAction((acts = legalActions(g, pid)))) {
      passes++;
    } else {
      acts ??= legalActions(g, pid);
      const resp = yield {
        kind: 'priority', player: pid, prompt: g.loop.warned ? LOOP_NOTE : watched ? `${s2.stack[s2.stack.length - 1]!.sourceName} was cast (on your watch list)` : s2.stack.length ? 'You have priority (stack is not empty)' : 'You have priority',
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
        if (g.s.step === 'end' && (yield* storageNudge(g))) {
          passes = 0;
          g.s.priority = g.nextPlayer(g.s.activePlayer);
          continue;
        }
        return;
      }
      const loop = g.loop.tick(g, () => g.alivePlayers().some((p) => !isBot(g, p.id) && legalActions(g, p.id).some((a) => a.kind !== 'pass')));
      if (loop === 'draw') { endInDraw(g, LOOP_REASON); return; }
      if (loop === 'warn') {
        g.log(LOOP_NOTE);
        passes = 0;
        g.s.priority = g.s.activePlayer;
        continue;
      }
      yield BREATHE;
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
