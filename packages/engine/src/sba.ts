import { matchesFilter, filterCtxFor } from './filters.js';
import { assignSectors } from './sectors.js';
import { staticFc } from './statics/common.js';
import { activeStatics } from './statics.js';
// CR 903.9, 903.10, 800.4
import type { PlayerId, ObjectId, GameResult } from '@commandery/shared';
import { startEngines } from './speed.js';
import { applyControlStatics } from './statics/controlStatic.js';
import { FORMATS } from '@commandery/shared';
import type { G } from './core.js';
import { dungeonSBA } from './dungeon.js';
import { variantSBA, archenemyDefeated } from './variant.js';
import { syncDayNight } from './daynight.js';
import type { GameObject } from './state.js';
import type { Gen } from './util.js';
import { emit } from './events.js';
import { chars, hasKeyword, isLegendary } from './characteristics.js';
import { simultaneous, moveObject, releaseHeld, destroyObject, protectedFromEverything, unattached } from './ops.js';
import { queryStatic } from './statics.js';
import { keywordName, keywordArg } from './registry.js';
import { replaceGameLoss, replaceLifeAtZero } from './replacements/lifeGain.js';
import { gameOutcomeBlocked } from './replacements/cantHappen.js';

function isFinished(g: G): boolean {
  return g.s.status === 'finished';
}

/** CR 704.3 */
// Ogre Enforcer
const ONE_SOURCE = "CARDNAME can't be destroyed by lethal damage unless lethal damage dealt by a single source is marked on it.";
const oneSourceEnough = (g: G, o: GameObject, c: { keywords: string[]; toughness: number | null }) => !c.keywords.includes(ONE_SOURCE)
  || Object.entries(g.s.turnInfo.tally ?? {}).some(([k, n]) => k.startsWith(`dmgfrom:${o.id}:`) && n >= (c.toughness ?? 0));

const lethalByPower = (g: G, o: GameObject) => activeStatics(g, 'Continuous').some((sc) => sc.st.params.LethalDamageByPower === 'True' && matchesFilter(staticFc(sc), sc.st.params.Affected ?? 'Creature', o));
export function* performSBA(g: G): Gen<boolean> {
  let any = false;
  for (let iter = 0; iter < 200; iter++) {
    if (isFinished(g)) return any;
    let changed = false;
    if (startEngines(g)) changed = true;
    if (applyControlStatics(g)) changed = true;
    for (const id of g.s.battlefield) {
      const o = g.s.objects[id];
      if (!o) continue;
      const last = o.special?.lastCtrl ?? o.owner;
      if (last !== o.controller) {
        if (o.controller === o.owner) delete o.special!.lastCtrl; else (o.special ??= {}).lastCtrl = o.controller;
        emit(g, { type: 'ChangesController', card: o.id, player: o.controller, extra: { from: last } });
      }
    }
    if (g.s.effects.some((e) => e.whileCounter || e.whileMonarch)) {
      const before = g.s.effects.length;
      // Shield Broker, Garland, Royal Kidnapper
      const holds = (e: (typeof g.s.effects)[number], o: GameObject | undefined) => (e.whileMonarch ? g.s.monarch === e.whileMonarch : (o?.counters[e.whileCounter!] ?? 0) > 0);
      for (const e of g.s.effects) if ((e.whileCounter || e.whileMonarch) && e.objs && e.mods.control) {
        for (const id of e.objs) {
          const o = g.obj(id);
          const prev = e.mods.prevControl?.[id];
          if (!o || !prev || holds(e, o) || o.controller !== e.mods.control) continue;
          o.controller = g.player(prev).status === 'playing' ? prev : o.owner;
          o.ctrlTs = g.ts();
          changed = true;
          g.log(`${g.r(o)} returns to ${g.pn(o.controller)}'s control.`);
        }
      }
      for (const e of g.s.effects) if ((e.whileCounter || e.whileMonarch) && e.objs) e.objs = e.objs.filter((id) => holds(e, g.s.objects[id]));
      g.s.effects = g.s.effects.filter((e) => !(e.whileCounter || e.whileMonarch) || !e.objs || e.objs.length > 0);
      if (g.s.effects.length !== before) { changed = true; g.touch(); }
    }
    // ---- players (704.5a-c, 704.5u/903.10a)
    const losing = new Map<PlayerId, string>();
    const limit = FORMATS[g.s.format].commanderDamageLethal || Infinity;
    for (const p of g.alivePlayers()) {
      if (p.life <= 0) losing.set(p.id, 'life total 0 or less');
      else if (p.triedDrawEmpty) losing.set(p.id, 'drew from an empty library');
      else if (p.poison >= 10) losing.set(p.id, 'ten or more poison counters');
      else {
        for (const [k, v] of Object.entries(p.cmdrDamage)) {
          if (v >= limit) { losing.set(p.id, `${v} combat damage from commander ${k.split(':').slice(1).join(':')}`); break; }
        }
      }
    }
    // CR 104.3: Platinum Angel
    for (const [pid, why] of [...losing]) {
      if (!gameOutcomeBlocked(g, 'GameLoss', pid, why === 'life total 0 or less' ? 'LifeReachedZero' : why === 'drew from an empty library' ? 'Milled' : 'Other')) continue;
      const p = g.player(pid);
      const other = p.poison >= 10 ? 'ten or more poison counters' : Object.entries(p.cmdrDamage).some(([, v]) => v >= limit) ? 'commander damage' : undefined;
      if (other && !gameOutcomeBlocked(g, 'GameLoss', pid, 'Other')) losing.set(pid, other); else losing.delete(pid);
    }
    for (const [pid, why] of [...losing]) {
      if ((why === 'life total 0 or less' && (yield* replaceLifeAtZero(g, pid))) || (yield* replaceGameLoss(g, pid))) { losing.delete(pid); changed = true; }
    }
    if (losing.size) {
      eliminate(g, [...losing.keys()], 'lost', losing);
      changed = true;
      if (isFinished(g)) return true;
    }
    // Banishing Light
    while (g.s.heldReturns?.length) {
      const r = g.s.heldReturns.shift()!;
      yield* releaseHeld(g, r.holds, r.counters, r.host);
      changed = true;
    }
    // ---- 704.5t: completed dungeons leave the command zone
    if (dungeonSBA(g)) changed = true;
    if (variantSBA(g)) changed = true;
    // CR 726.2, 702.145
    if (syncDayNight(g)) changed = true;
    // CR 702.131
    for (const pl of g.alivePlayers()) {
      if (pl.cityBlessing) continue;
      const mine = g.battlefieldOf(pl.id);
      if (mine.length >= 10 && mine.some((o) => hasKeyword(chars(g, o), 'Ascend'))) { pl.cityBlessing = true; g.log(`${g.pn(pl.id)} gets the city's blessing.`); g.touch(); }
    }
    // Oubliette
    for (const id of g.s.battlefield) {
      const o = g.s.objects[id];
      const lock = o?.special?.phaseLock;
      if (!o || typeof lock !== 'string') continue;
      const src = g.s.objects[lock];
      if (src && src.zone === 'battlefield') continue;
      delete o.special!.phaseLock;
      o.phasedOut = false;
      if (o.special!.phaseInTapped) { o.tapped = true; delete o.special!.phaseInTapped; }
      g.log(`${g.r(o)} phases in.`);
      g.touch();
      changed = true;
    }
    // Storied
    for (const pl of g.alivePlayers()) {
      if (pl.enduringStory) continue;
      const mine = g.battlefieldOf(pl.id);
      if (!mine.some((o) => hasKeyword(chars(g, o), 'Storied'))) continue;
      const n = mine.filter((o) => { const c = chars(g, o); return c.types.includes('artifact') || c.supertypes.includes('Legendary') || c.subtypes.includes('Saga'); }).length;
      if (n >= 3) { pl.enduringStory = true; g.log(`${g.pn(pl.id)} has an enduring story.`); g.touch(); }
    }
    // ---- objects, determined simultaneously
    const toGrave: GameObject[] = [];
    const toDestroy: GameObject[] = [];
    const bf = g.inZone('battlefield');
    for (const o of bf) {
      const c = chars(g, o);
      if (c.types.includes('creature')) {
        if (c.toughness !== null && c.toughness <= 0) toGrave.push(o); // 704.5f
        else if (c.toughness !== null && ((o.damage >= (lethalByPower(g, o) ? c.power ?? 0 : c.toughness) && o.damage > 0 && oneSourceEnough(g, o, c)) || (o.deathtouched && o.damage > 0))) toDestroy.push(o); // 704.5g/h
      }
      if (c.types.includes('planeswalker') && (o.counters['LOYALTY'] ?? 0) <= 0 && !queryStatic(g, 'IgnorePlaneswalkerZeroLoyaltyRule', o)) toGrave.push(o); // 704.5i
      if (c.types.includes('battle') && (o.counters['DEFENSE'] ?? 0) <= 0) toGrave.push(o); // 704.5v
    }
    // auras & equipment (704.5m-n)
    for (const o of bf) {
      const c = chars(g, o);
      if (c.subtypes.includes('Aura')) {
        const pl = o.attachedTo ? g.s.players.find((p) => p.id === o.attachedTo) : undefined;
        if (pl) {
          // CR 303.4
          if (pl.status !== 'playing' || !auraLegalPlayer(g, o, pl.id)) { if (!toGrave.includes(o)) toGrave.push(o); }
        } else {
          const to = o.attachedTo ? g.obj(o.attachedTo) : undefined;
          if (!to || !auraLegal(g, o, to)) { if (!toGrave.includes(o)) toGrave.push(o); }
        }
      } else if (c.subtypes.includes('Equipment') && o.attachedTo) {
        const to = g.obj(o.attachedTo);
        if (!to || to.zone !== 'battlefield' || !chars(g, to).types.includes('creature')) { unattached(g, o, o.attachedTo as ObjectId); o.attachedTo = undefined; changed = true; g.touch(); }
      } else if (c.subtypes.includes('Fortification') && o.attachedTo) {
        const to = g.obj(o.attachedTo);
        if (!to || to.zone !== 'battlefield' || !chars(g, to).types.includes('land')) { unattached(g, o, o.attachedTo as ObjectId); o.attachedTo = undefined; changed = true; g.touch(); }
      } else if (o.attachedTo && !c.subtypes.includes('Aura')) {
        // CR 704.5p
        if (!c.subtypes.includes('Equipment')) { unattached(g, o, o.attachedTo as ObjectId); o.attachedTo = undefined; changed = true; g.touch(); }
      }
    }
    // sagas (704.5s)
    for (const o of bf) {
      const c = chars(g, o);
      if (!c.subtypes.includes('Saga')) continue;
      const final = finalChapter(c.keywords);
      if (final > 0 && (o.counters['LORE'] ?? 0) >= final && !g.s.stack.some((it) => it.kind !== 'spell' && it.sourceId === o.id) && !g.s.pending.some((t) => t.source === o.id)) toGrave.push(o);
    }
    // +1/+1 and -1/-1 counters (704.5q)
    for (const o of bf) {
      const a = o.counters['P1P1'] ?? 0;
      const b = o.counters['M1M1'] ?? 0;
      if (a > 0 && b > 0) {
        const m = Math.min(a, b);
        o.counters['P1P1'] = a - m; o.counters['M1M1'] = b - m;
        if (!o.counters['P1P1']) delete o.counters['P1P1'];
        if (!o.counters['M1M1']) delete o.counters['M1M1'];
        changed = true;
        g.touch();
      }
    }
    // CR 704.3
    yield* simultaneous(g, function* () {
      for (const o of toGrave) {
        if (o.zone !== 'battlefield') continue;
        const moved = yield* moveObject(g, o.id, 'graveyard', { cause: 'state' });
        if (moved || !g.obj(o.id)) changed = true;
        g.log(`${g.r(moved ?? o)} is put into a graveyard (state-based action).`);
      }
      for (const o of toDestroy) {
        if (o.zone !== 'battlefield' || toGrave.includes(o)) continue;
        const cur = g.obj(o.id);
        if (!cur) continue;
        const before = cur.id;
        const moved = yield* destroyObject(g, cur);
        if (moved) { changed = true; g.log(moved.zone === 'exile' ? `${g.r(moved)} is exiled instead of dying.` : `${g.r(moved)} dies.`); }
        else if (!g.obj(before)) { changed = true; g.log(`${g.r(before)} dies.`); }
        else if (g.obj(before) && (g.obj(before)!.damage === 0)) changed = true; // regenerated
      }
    });
    if (yield* assignSectors(g)) changed = true;
    // legend rule (704.5j)
    if (!queryStatic(g, 'IgnoreLegendRule', null)) {
      const groups = new Map<string, GameObject[]>();
      for (const o of g.inZone('battlefield')) {
        const c = chars(g, o);
        if (!isLegendary(c) || o.phasedOut) continue;
        const k = `${o.controller}|${c.name}`;
        const arr = groups.get(k) ?? [];
        arr.push(o);
        groups.set(k, arr);
      }
      for (const [, arr] of groups) {
        if (arr.length < 2) continue;
        const ctrl = arr[0].controller;
        const resp = yield {
          kind: 'chooseCards', purpose: 'other', player: ctrl, prompt: `Legend rule: choose one ${g.nameOf(arr[0])} to keep`, from: arr.map((o) => o.id), min: 1, max: 1, cancellable: false,
        };
        const keep = resp.kind === 'cards' ? resp.cards[0] : arr[0].id;
        for (const o of arr) if (o.id !== keep) {
          yield* moveObject(g, o.id, 'graveyard', { cause: 'legend' });
          changed = true;
        }
        g.log(`Legend rule: ${g.pn(ctrl)} keeps one ${g.nameOf(g.obj(keep) ?? arr[0])}.`);
      }
    }
    // commander to command zone (903.9a)
    if (g.s.cmdrZoneCheck.length) {
      const list = [...g.s.cmdrZoneCheck];
      g.s.cmdrZoneCheck = [];
      for (const id of list) {
        const o = g.obj(id);
        if (!o || (o.zone !== 'graveyard' && o.zone !== 'exile') || !o.commanderKey) continue;
        const resp = yield {
          kind: 'chooseOption', purpose: 'commanderZone', player: o.owner, sourceId: o.id,
          prompt: `${g.nameOf(o)} is in your ${o.zone}. Put it into the command zone?`,
          options: [{ id: 'yes', label: 'Command zone' }, { id: 'no', label: `Leave in ${o.zone}` }], min: 1, max: 1, cancellable: false,
        };
        if (resp.kind === 'options' && resp.ids[0] === 'yes') {
          const cur = g.obj(id);
          if (cur) {
            yield* moveObject(g, cur.id, 'command', { raw: true });
            g.log(`${g.pn(o.owner)} puts ${g.nameOf(o)} into the command zone.`);
            changed = true;
          }
        }
      }
    }
    if (!changed) break;
    any = true;
  }
  return any;
}

function finalChapter(keywords: string[]): number {
  let max = 0;
  for (const k of keywords) {
    if (keywordName(k) !== 'Chapter') continue;
    const n = parseInt(keywordArg(k).split(':')[0], 10);
    if (n > max) max = n;
  }
  return max;
}

export function auraLegal(g: G, aura: GameObject, to: GameObject): boolean {
  const c = chars(g, aura);
  const tc = chars(g, to);
  const fc = filterCtxFor(g, aura.controller, aura);
  let spec = 'Permanent';
  for (const k of c.keywords) if (keywordName(k) === 'Enchant') spec = keywordArg(k).split(':')[0] || 'Permanent';
  // Animate Dead
  if (to.zone !== (/\.inZoneGraveyard\b/.test(spec) ? 'graveyard' : 'battlefield')) return false;
  const lower = (x: string) => x.toLowerCase();
  const base = lower(spec.split('.')[0]);
  if (base === 'creature' && !tc.types.includes('creature')) return false;
  if (base === 'land' && !tc.types.includes('land')) return false;
  if (base === 'artifact' && !tc.types.includes('artifact')) return false;
  if (base === 'planeswalker' && !tc.types.includes('planeswalker')) return false;
  if (base === 'player' || base === 'opponent') return false;
  // CR 704.5m: Caribou Range
  if (to.zone === 'battlefield' && !matchesFilter(fc, spec.replace('.IsRemembered', ''), to)) return false;
  if (queryStatic(g, 'CantAttach', aura, { to })) return false;
  // protection from the aura
  if (tc.keywords.some((k) => keywordName(k) === 'Protection')) {
    return !protectionCheck(g, to, aura);
  }
  return true;
}
import { hasProtectionFrom } from './ops.js';
function protectionCheck(g: G, to: GameObject, src: GameObject): boolean {
  return hasProtectionFrom(g, to, src);
}

// ------------------------------------------------------------------------------------------------ leaving / ending
export function eliminate(g: G, pids: PlayerId[], status: 'lost' | 'conceded' | 'draw', reasons: Map<PlayerId, string> | string): void {
  const s = g.s;
  const group: PlayerId[] = [];
  for (const pid of pids) {
    const p = g.player(pid);
    if (p.status !== 'playing') continue;
    p.status = status;
    p.lossReason = typeof reasons === 'string' ? reasons : reasons.get(pid) ?? 'lost';
    p.eliminatedTurn = s.turn;
    group.push(pid);
    g.log(`${g.pn(pid)} ${status === 'conceded' ? 'concedes' : 'loses the game'}: ${p.lossReason}.`, { kind: 'game' });
  }
  if (!group.length) return;
  // Curse of Vengeance, Blood Tyrant
  if (status !== 'draw') for (const pid of group) emit(g, { type: 'LosesGame', player: pid });
  s.elimGroups.push(group);
  for (const pid of group) playerLeaves(g, pid);
  g.touch();
  checkGameEnd(g);
}

/** CR 800.4a */
function playerLeaves(g: G, pid: PlayerId): void {
  const s = g.s;
  for (const o of Object.values(s.objects)) {
    if (o.controller === pid && o.owner !== pid && o.zone === 'battlefield') {
      const owner = g.player(o.owner);
      if (owner.status === 'playing') { o.controller = o.owner; o.ctrlTs = g.ts(); }
    }
  }
  s.effects = s.effects.filter((e) => e.controller !== pid || e.duration === 'forever' && false);
  const gone = new Set<ObjectId>();
  s.stack = s.stack.filter((it) => {
    if (it.controller !== pid) return true;
    if (it.kind === 'spell' && !it.isCopy) gone.add(it.id);
    else if (it.kind === 'spell') delete s.objects[it.id];
    return false;
  });
  s.pending = s.pending.filter((t) => t.controller !== pid);
  s.delayed = s.delayed.filter((d) => d.controller !== pid);
  // CR 800.4a
  for (const id of [...gone]) {
    const o = s.objects[id];
    if (!o || o.owner === pid || o.isToken || g.player(o.owner).status !== 'playing') continue;
    gone.delete(id);
    const zone = o.signatureKey ? 'command' : 'exile';
    Object.assign(o, { zone, controller: o.owner, cast: undefined });
    s.lists[o.owner][zone].push(id);
    if (o.commanderKey) s.cmdrZoneCheck.push(id);
  }
  for (const o of Object.values(s.objects)) {
    if (o.owner === pid) gone.add(o.id);
  }
  // CR 800.4a
  for (const o of Object.values(s.objects)) if (o.controller === pid && o.zone === 'battlefield') gone.add(o.id);
  const leaving = [...gone].map((id) => s.objects[id]).filter((o): o is GameObject => !!o && o.zone === 'battlefield');
  const known = leaving.map((o) => [o, structuredClone(chars(g, o))] as const);
  for (const [o, c] of known) g.saveLki(o, c, 'battlefield');
  for (const id of gone) {
    const o = s.objects[id];
    if (!o) continue;
    if (o.zone === 'battlefield') {
      const i = s.battlefield.indexOf(id);
      if (i >= 0) s.battlefield.splice(i, 1);
    }
    delete s.objects[id];
  }
  for (const x of Object.values(s.objects)) if (x.attachedTo && gone.has(x.attachedTo)) x.attachedTo = undefined;
  const lists = s.lists[pid];
  lists.library = []; lists.hand = []; lists.graveyard = []; lists.exile = []; lists.command = [];
  s.battlefield = s.battlefield.filter((id) => !gone.has(id));
  // Banishing Light
  for (const o of leaving) if (o.special?.holds) (s.heldReturns ??= []).push({ holds: String(o.special.holds), counters: String(o.special.returnCounters ?? ''), host: o.controller });
  s.stack = s.stack.filter((it) => it.kind !== 'spell' || !gone.has(it.id));
  s.cmdrZoneCheck = s.cmdrZoneCheck.filter((id) => !gone.has(id));
  if (s.combat) {
    s.combat.attackers = s.combat.attackers.filter((a) => !gone.has(a.id) && a.defender !== pid);
    for (const a of s.combat.attackers) a.blockedBy = a.blockedBy.filter((b) => !gone.has(b));
    for (const b of Object.keys(s.combat.blocks)) if (gone.has(b)) delete s.combat.blocks[b];
  }
  if (s.monarch === pid) {
    const next = s.activePlayer !== pid ? s.activePlayer : g.nextPlayer(pid);
    s.monarch = g.player(next).status === 'playing' ? next : undefined;
  }
  if (s.initiative === pid) s.initiative = undefined;
  if (s.activePlayer === pid) s.turnAborted = true;
  if (s.priority === pid) s.priority = null;
}

/** CR 104.4b */
export function endInDraw(g: G, reason: string): void {
  const s = g.s;
  const alive = g.alivePlayers();
  for (const p of alive) p.status = 'draw';
  s.result = { winner: null, placements: [alive.map((p) => p.id), ...s.elimGroups.slice().reverse()], turns: s.turn, reason };
  s.status = 'finished';
  s.priority = null;
  g.log(`Game over: the game is a draw, ${reason}.`, { kind: 'game' });
  g.touch();
}

export function checkGameEnd(g: G): void {
  const s = g.s;
  if (s.status === 'finished') return;
  const alive = g.alivePlayers();
  const team = archenemyDefeated(g);
  if (team && alive.length > 0) {
    // Archenemy
    for (const p of alive) p.status = 'won';
    const placements: PlayerId[][] = [alive.map((p) => p.id), ...s.elimGroups.slice().reverse()];
    const reason = `the archenemy ${g.pn(s.variant!.archenemy!)} is defeated`;
    s.result = { winner: alive[0].id, placements, turns: s.turn, reason };
    s.status = 'finished';
    s.priority = null;
    g.log(`Game over: ${reason}.`, { kind: 'game' });
    g.touch();
    return;
  }
  if (alive.length > 1) return;
  const groups = s.elimGroups.slice();
  let winner: PlayerId | null = null;
  const placements: PlayerId[][] = [];
  let reason = '';
  if (alive.length === 1) {
    winner = alive[0].id;
    alive[0].status = 'won';
    placements.push([winner]);
    for (const grp of groups.slice().reverse()) placements.push(grp);
    reason = `${g.pn(winner)} is the last player standing`;
  } else {
    const rev = groups.slice().reverse();
    for (const grp of rev) placements.push(grp);
    for (const pid of rev[0] ?? []) g.player(pid).status = 'draw';
    reason = 'the game is a draw';
  }
  const res: GameResult = { winner, placements, turns: s.turn, reason };
  s.result = res;
  s.status = 'finished';
  s.priority = null;
  g.log(`Game over: ${reason}.`, { kind: 'game' });
  g.touch();
}

void hasKeyword;

export function auraLegalPlayer(g: G, aura: GameObject, pid: string): boolean {
  if (protectedFromEverything(g, pid)) return false;
  const c = chars(g, aura);
  let spec = '';
  for (const k of c.keywords) if (keywordName(k) === 'Enchant') spec = keywordArg(k).split(':')[0] || '';
  const base = spec.split('.')[0].toLowerCase();
  if (base === 'player') return !/Opponent|OppCtrl/.test(spec) || pid !== aura.controller;
  if (base === 'opponent') return pid !== aura.controller;
  return false;
}
