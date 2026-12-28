import { matchesFilter } from './filters.js';
import { staticFc } from './statics/common.js';
import { activeStatics } from './statics.js';
// State-based actions (CR 704), commander rules (903.9, 903.10), players leaving the game (800.4), game end.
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
import { simultaneous, moveObject, destroyObject, protectedFromEverything, unattached } from './ops.js';
import { queryStatic } from './statics.js';
import { keywordName, keywordArg } from './registry.js';
import { replaceGameLoss, replaceLifeAtZero } from './replacements/lifeGain.js';
import { gameOutcomeBlocked } from './replacements/cantHappen.js';

function isFinished(g: G): boolean {
  return g.s.status === 'finished';
}

/** Run SBAs to a fixed point (704.3). Returns true if anything happened. */
const lethalByPower = (g: G, o: GameObject) => activeStatics(g, 'Continuous').some((sc) => sc.st.params.LethalDamageByPower === 'True' && matchesFilter(staticFc(sc), sc.st.params.Affected ?? 'Creature', o));
export function* performSBA(g: G): Gen<boolean> {
  let any = false;
  for (let iter = 0; iter < 200; iter++) {
    if (isFinished(g)) return any;
    let changed = false;
    if (startEngines(g)) changed = true;
    if (applyControlStatics(g)) changed = true;
    // "Whenever an opponent gains control of a permanent you own", "When you lose control of CARDNAME": every way control changes
    // (effects, statics, effects ending, players leaving) is caught here by comparing with the last controller seen
    for (const id of g.s.battlefield) {
      const o = g.s.objects[id];
      if (!o) continue;
      // (unset means its owner: only permanents controlled by someone else carry lastCtrl, so ordinary state stays untouched)
      const last = o.special?.lastCtrl ?? o.owner;
      if (last !== o.controller) {
        if (o.controller === o.owner) delete o.special!.lastCtrl; else (o.special ??= {}).lastCtrl = o.controller;
        emit(g, { type: 'ChangesController', card: o.id, player: o.controller, extra: { from: last } });
      }
    }
    // effects that last "for as long as it has a <kind> counter on it" (ForgetCounter$)
    if (g.s.effects.some((e) => e.whileCounter)) {
      const before = g.s.effects.length;
      // control that lasted only while the counter did goes back (Shield Broker)
      for (const e of g.s.effects) if (e.whileCounter && e.objs && e.mods.control) {
        for (const id of e.objs) {
          const o = g.obj(id);
          const prev = e.mods.prevControl?.[id];
          if (!o || !prev || (o.counters[e.whileCounter] ?? 0) > 0 || o.controller !== e.mods.control) continue;
          o.controller = g.player(prev).status === 'playing' ? prev : o.owner;
          o.ctrlTs = g.ts();
          changed = true;
          g.log(`${g.r(o)} returns to ${g.pn(o.controller)}'s control.`);
        }
      }
      for (const e of g.s.effects) if (e.whileCounter && e.objs) e.objs = e.objs.filter((id) => (g.s.objects[id]?.counters[e.whileCounter!] ?? 0) > 0);
      g.s.effects = g.s.effects.filter((e) => !e.whileCounter || !e.objs || e.objs.length > 0);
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
    // Platinum Angel: "you can't lose the game" (104.3: a player who can't lose doesn't, from any of these)
    for (const [pid, why] of [...losing]) {
      if (!gameOutcomeBlocked(g, 'GameLoss', pid, why === 'life total 0 or less' ? 'LifeReachedZero' : why === 'drew from an empty library' ? 'Milled' : 'Other')) continue;
      // another reason may still apply when only one of them is prevented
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
    // ---- 704.5t: completed dungeons leave the command zone
    if (dungeonSBA(g)) changed = true;
    if (variantSBA(g)) changed = true;
    // ---- 726.2 / 702.145: day/night begins with the first daybound permanent; daybound cards show the matching face
    if (syncDayNight(g)) changed = true;
    // ---- 702.131: Ascend on a permanent: ten permanents gives its controller the city's blessing
    for (const pl of g.alivePlayers()) {
      if (pl.cityBlessing) continue;
      const mine = g.battlefieldOf(pl.id);
      if (mine.length >= 10 && mine.some((o) => hasKeyword(chars(g, o), 'Ascend'))) { pl.cityBlessing = true; g.log(`${g.pn(pl.id)} gets the city's blessing.`); g.touch(); }
    }
    // ---- "phased out until CARDNAME leaves the battlefield" (Oubliette): phase back in once the source is gone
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
    // ---- Storied: three or more artifacts, legendaries and/or Sagas with a Storied permanent gives an enduring story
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
        // "lethal damage is determined by power rather than toughness" (Zilortha)
        else if (c.toughness !== null && ((o.damage >= (lethalByPower(g, o) ? c.power ?? 0 : c.toughness) && o.damage > 0) || (o.deathtouched && o.damage > 0))) toDestroy.push(o); // 704.5g/h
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
          // attached to a player (curses, 303.4): stays while that player is in the game and the Aura can enchant players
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
        // non-attachment permanents can't be attached (704.5p)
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
    // everything that dies in one state-based-action check dies at the same time (704.3): their leaves-the-battlefield triggers see each other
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
        else if (!g.obj(before)) { changed = true; g.log(`${g.r(before)} dies.`); } // a token: it ceased to exist
        else if (g.obj(before) && (g.obj(before)!.damage === 0)) changed = true; // regenerated
      }
    });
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

/** Is `aura` allowed to be attached to `to`? (checks the Enchant keyword and protection) */
export function auraLegal(g: G, aura: GameObject, to: GameObject): boolean {
  const c = chars(g, aura);
  const tc = chars(g, to);
  let spec = 'Permanent';
  for (const k of c.keywords) if (keywordName(k) === 'Enchant') spec = keywordArg(k).split(':')[0] || 'Permanent';
  // most Auras enchant permanents; Animate Dead starts out on a card in a graveyard
  if (to.zone !== (/\.inZoneGraveyard\b/.test(spec) ? 'graveyard' : 'battlefield')) return false;
  const lower = (x: string) => x.toLowerCase();
  const base = lower(spec.split('.')[0]);
  if (base === 'creature' && !tc.types.includes('creature')) return false;
  if (base === 'land' && !tc.types.includes('land')) return false;
  if (base === 'artifact' && !tc.types.includes('artifact')) return false;
  if (base === 'planeswalker' && !tc.types.includes('planeswalker')) return false;
  if (base === 'player') return false;
  if (queryStatic(g, 'CantAttach', aura, { to })) return false;
  // protection from the aura
  if (tc.keywords.some((k) => keywordName(k) === 'Protection')) {
    // checked via hasProtectionFrom lazily to avoid import cycle
    return !protectionCheck(g, to, aura);
  }
  return true;
}
import { hasProtectionFrom } from './ops.js';
function protectionCheck(g: G, to: GameObject, src: GameObject): boolean {
  return hasProtectionFrom(g, to, src);
}

// ------------------------------------------------------------------------------------------------ leaving / ending
/** Eliminate players simultaneously (same SBA pass => tie group). */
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
  // "whenever a player loses the game" (Curse of Vengeance, Blood Tyrant): seen while their permanents are still around
  if (status !== 'draw') for (const pid of group) emit(g, { type: 'LosesGame', player: pid });
  s.elimGroups.push(group);
  for (const pid of group) playerLeaves(g, pid);
  g.touch();
  checkGameEnd(g);
}

/** 800.4a: a player leaving a multiplayer game. */
function playerLeaves(g: G, pid: PlayerId): void {
  const s = g.s;
  // control effects that gave pid control end: objects revert to their owners
  for (const o of Object.values(s.objects)) {
    if (o.controller === pid && o.owner !== pid && o.zone === 'battlefield') {
      const owner = g.player(o.owner);
      if (owner.status === 'playing') { o.controller = o.owner; o.ctrlTs = g.ts(); }
    }
  }
  s.effects = s.effects.filter((e) => e.controller !== pid || e.duration === 'forever' && false);
  // stack: spells and abilities controlled by pid cease to exist
  const gone = new Set<ObjectId>();
  s.stack = s.stack.filter((it) => {
    if (it.controller !== pid) return true;
    if (it.kind === 'spell' && !it.isCopy) gone.add(it.id);
    else if (it.kind === 'spell') delete s.objects[it.id];
    return false;
  });
  s.pending = s.pending.filter((t) => t.controller !== pid);
  s.delayed = s.delayed.filter((d) => d.controller !== pid);
  // a card pid was casting but doesn't own is exiled, not lost with them (800.4a); copies just cease to exist
  for (const id of [...gone]) {
    const o = s.objects[id];
    if (!o || o.owner === pid || o.isToken || g.player(o.owner).status !== 'playing') continue;
    gone.delete(id);
    const zone = o.signatureKey ? 'command' : 'exile'; // a signature spell never goes anywhere else
    Object.assign(o, { zone, controller: o.owner, cast: undefined });
    s.lists[o.owner][zone].push(id);
    if (o.commanderKey) s.cmdrZoneCheck.push(id);
  }
  // all objects owned by pid leave the game
  for (const o of Object.values(s.objects)) {
    if (o.owner === pid) gone.add(o.id);
  }
  // remaining objects they still control are exiled (800.4a final sentence)
  for (const o of Object.values(s.objects)) if (o.controller === pid && o.zone === 'battlefield') gone.add(o.id);
  // what was on the table keeps its last known information, so a trigger still waiting can name it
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
  // a spell the leaver owns but someone else controls (cast from their library/graveyard) leaves with its card
  s.stack = s.stack.filter((it) => it.kind !== 'spell' || !gone.has(it.id));
  s.cmdrZoneCheck = s.cmdrZoneCheck.filter((id) => !gone.has(id));
  // combat: attackers controlled by pid vanish; attackers attacking pid are removed from combat
  if (s.combat) {
    s.combat.attackers = s.combat.attackers.filter((a) => !gone.has(a.id) && a.defender !== pid);
    for (const a of s.combat.attackers) a.blockedBy = a.blockedBy.filter((b) => !gone.has(b));
    for (const b of Object.keys(s.combat.blocks)) if (gone.has(b)) delete s.combat.blocks[b];
  }
  // monarch passes (724.? / plan): to the active player, or next in turn order if the leaver was active
  if (s.monarch === pid) {
    const next = s.activePlayer !== pid ? s.activePlayer : g.nextPlayer(pid);
    s.monarch = g.player(next).status === 'playing' ? next : undefined;
  }
  if (s.initiative === pid) s.initiative = undefined;
  if (s.activePlayer === pid) s.turnAborted = true;
  if (s.priority === pid) s.priority = null;
}

/** If at most one player remains, end the game. */
export function checkGameEnd(g: G): void {
  const s = g.s;
  if (s.status === 'finished') return;
  const alive = g.alivePlayers();
  const team = archenemyDefeated(g);
  if (team && alive.length > 0) {
    // Archenemy: the archenemy is out, so the players still in the game win together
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
    // everyone eliminated: the last group is a tie for first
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

/** Can `aura` enchant player `pid`? (Enchant player / Enchant opponent) */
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
