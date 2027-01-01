import { takeInitiative } from './dungeon.js';
// CR 400.7, 903.9b
import type { PlayerId, ObjectId, ZoneName, TargetRef, CardFace, ScriptAbility } from '@commandery/shared';
import type { G } from './core.js';
import { speedOnLifeLoss } from './speed.js';
import { scatterMerged } from './mutate.js';
import type { GameObject, GameEvent, LKI, TokenArt } from './state.js';
import type { Gen } from './util.js';
import { prepareSpellOf } from './prepared.js';
import { chars, hasKeyword, type Chars } from './characteristics.js';
import { emit } from './events.js';
import { applyReplacements } from './replace.js';
import { runAfterMove, type AfterMove } from './replacements/moved.js';
import { replaceWithAction, lifePaidByLibrary, applyLifeGainReplacements, applyAmountReplacements, applyLifeReduced } from './replacements/lifeGain.js';
import { auraLegal, auraLegalPlayer } from './sba.js';
import { matchesFilter, filterCtxFor } from './filters.js';
import { keywordName, keywordArg } from './registry.js';
import { queryStatic, staticAmount } from './statics.js';
import { goaders } from './combat.js';

// Missy, Yedora, Cybership
export function faceDownShape(p: Record<string, string>): Record<string, string | number> | undefined {
  if (!p.FaceDownSetType && !p.FaceDownPower && !p.FaceDownToughness) return undefined;
  return {
    ...(p.FaceDownSetType ? { fdTypes: p.FaceDownSetType } : {}),
    ...(p.FaceDownPower ? { fdPower: parseInt(p.FaceDownPower, 10) || 0 } : {}),
    ...(p.FaceDownToughness ? { fdToughness: parseInt(p.FaceDownToughness, 10) || 0 } : {}),
  };
}
export interface MoveOpts {
  shape?: Record<string, string | number>;
  /** Opposition Agent */
  foundSearching?: boolean;
  /** Abandoned Sarcophagus */
  cycling?: boolean;
  /** For library */
  position?: 'top' | 'bottom';
  tapped?: boolean;
  faceDown?: boolean;
  controller?: PlayerId;
  counters?: Record<string, number>;
  faceIndex?: number;
  noCommanderReplacement?: boolean;
  cast?: GameObject['cast'];
  /** Cause */
  cause?: string;
  asCost?: boolean;
  raw?: boolean;
  attachTo?: ObjectId;
  attachLater?: boolean;
  /** Owner's whose zone for exile/etc. */
  zoneOwner?: PlayerId;
}

export function zoneArr(g: G, zone: ZoneName, owner: PlayerId): ObjectId[] {
  if (zone === 'battlefield') return g.s.battlefield;
  if (zone === 'stack') return [];
  return g.s.lists[owner][zone];
}

function removeFromZone(g: G, o: GameObject): void {
  if (o.zone === 'battlefield') {
    const i = g.s.battlefield.indexOf(o.id);
    if (i >= 0) g.s.battlefield.splice(i, 1);
  } else if (o.zone === 'stack') {
    const i = g.s.stack.findIndex((x) => x.id === o.id);
    if (i >= 0) g.leftStack(g.s.stack.splice(i, 1)[0]);
  } else {
    const arr = g.s.lists[o.zoneOwner][o.zone];
    const i = arr.indexOf(o.id);
    if (i >= 0) arr.splice(i, 1);
  }
}

/** CR 701.3: Grafted Exoskeleton */
export function unattached(g: G, att: GameObject, from: ObjectId): void {
  emit(g, { type: 'Unattached', card: from, extra: { attachment: att.id } });
}

function unattachAll(g: G, id: ObjectId): void {
  for (const x of Object.values(g.s.objects)) if (x.attachedTo === id) { if (x.zone === 'battlefield') unattached(g, x, id); x.attachedTo = undefined; x.lastAttachedTo = id; }
}

export function newObject(g: G, base: Partial<GameObject> & Pick<GameObject, 'owner' | 'zone'>): GameObject {
  const ts = g.ts();
  const o: GameObject = {
    id: g.newObjId(), cardId: null, controller: base.owner, zoneOwner: base.owner, faceIndex: 0, faceDown: false, tapped: false, phasedOut: false,
    ts, ctrlTs: ts, damage: 0, deathtouched: false, counters: {}, isToken: false, chosen: {}, remembered: [], imprinted: [], flags: {},
    ...base,
  };
  g.s.objects[o.id] = o;
  return o;
}

export function createCardObject(g: G, cardId: string, owner: PlayerId, zone: ZoneName, opts: { faceIndex?: number } = {}): GameObject {
  const o = newObject(g, { owner, zone, cardId, faceIndex: opts.faceIndex ?? 0 });
  if (zone === 'battlefield') g.s.battlefield.push(o.id);
  else if (zone !== 'stack') g.s.lists[owner][zone].push(o.id);
  g.touch();
  return o;
}

/** CR 400.7 */
export function* moveObject(g: G, id: ObjectId, to: ZoneName, opts: MoveOpts = {}): Gen<GameObject | null> {
  const old = g.obj(id);
  if (!old) return null;
  const from = old.zone;
  if (to === 'battlefield' && from !== 'battlefield' && g.player(old.owner).status !== 'playing') return null;
  const oldChars = chars(g, old);
  const lki = g.saveLki(old, structuredClone(oldChars), from);
  let dest: ZoneName = to;
  // CR 702.84a
  if (old.unearthed && from === 'battlefield' && dest !== 'exile') dest = 'exile';
  // Disintegrate, Anger of the Gods
  if (from === 'battlefield' && dest === 'graveyard' && old.special?.exileIfDiesTurn === g.s.turn) dest = 'exile';
  if (old.special?.exileOnLeave && from === 'battlefield' && dest !== 'exile') dest = 'exile';
  if (from === 'battlefield' && dest === 'graveyard' && (old.counters['FINALITY'] ?? 0) > 0 && oldChars.types.includes('creature')) dest = 'exile';
  // CR 702.146b
  if (old.cast?.alt === 'disturb' && (from === 'battlefield' || from === 'stack') && dest === 'graveyard') dest = 'exile';
  // CR 702.35a
  const madness = from === 'hand' && dest === 'graveyard' && (opts.cause === 'discard') && oldChars.keywords.some((k) => /^Madness\b/.test(k));
  if (madness) dest = 'exile';
  let ev: GameEvent = { type: 'Moved', card: old.id, from, to: dest, player: old.controller, extra: { opts, tapped: opts.tapped, counters: { ...(opts.counters ?? {}) } } };
  if (!opts.raw) {
    // CR 614.12: Terra, Magical Adept
    const front = old.faceIndex;
    const flips = dest === 'battlefield' && from !== 'battlefield' && opts.faceIndex !== undefined && opts.faceIndex !== front;
    if (flips) { old.faceIndex = opts.faceIndex!; g.touch(); }
    const r = yield* applyReplacements(g, ev);
    if (flips && (r.prevented || !g.s.objects[old.id] || (r.ev.to ?? dest) !== 'battlefield')) { old.faceIndex = front; g.touch(); }
    if (r.prevented) return null;
    // Mox Diamond
    if (!g.s.objects[old.id]) return null;
    ev = r.ev;
    dest = ev.to ?? dest;
  }
  const after = ev.extra?.after as AfterMove | undefined;
  // CR 903.9b
  if (old.commanderKey && (dest === 'hand' || dest === 'library') && !opts.noCommanderReplacement && !opts.raw && from !== 'command') {
    const cn = g.face(old).name;
    const resp = yield {
      kind: 'chooseOption', purpose: 'commanderZone', player: old.owner, sourceId: old.id,
      prompt: `${cn} would be put into your ${dest}. Put it into the command zone instead?`,
      options: [{ id: 'yes', label: 'Command zone' }, { id: 'no', label: dest === 'hand' ? 'Hand' : 'Library' }], min: 1, max: 1, cancellable: false,
    };
    if (resp.kind === 'options' && resp.ids[0] === 'yes') dest = 'command';
  }
  if (old.signatureKey && dest !== 'stack') dest = 'command';
  if (from === 'battlefield' && dest !== 'battlefield' && old.attachedTo !== undefined && g.s.objects[old.attachedTo]) unattached(g, old, old.attachedTo as ObjectId);
  const evx = (ev.extra ?? {}) as { tapped?: boolean; counters?: Record<string, number>; faceDown?: boolean; shuffleIn?: boolean; remember?: string[]; exiledWith?: ObjectId; prepared?: boolean; imprint?: string[] };
  // CR 614.12: Rhythm of the Wild
  let riotHaste = 0;
  if (dest === 'battlefield' && from !== 'battlefield' && !opts.raw && !opts.faceDown) {
    const ctl = opts.controller ?? (from === 'stack' ? old.controller : old.owner);
    evx.counters ??= opts.counters;
    riotHaste = yield* riotChoices(g, old, ctl, enteringChars(g, old, ctl).keywords, evx);
    if (!old.faceDown) yield* enteringLoyalty(g, old, ctl, evx, opts.counters?.LOYALTY !== undefined);
  }
  // CR 303.4f, 303.4g: Copy Enchantment
  let attachTo = opts.attachTo;
  if (dest === 'battlefield' && from !== 'battlefield' && !(from === 'stack' && oldChars.subtypes.includes('Aura')) && !opts.raw && !opts.faceDown && !opts.attachLater && !attachTo) {
    const ctl = opts.controller ?? old.owner;
    const host = yield* chooseAuraHost(g, old, ctl, opts.faceIndex);
    if (host === null && from !== 'stack') {
      g.log(`${g.r(old)} has nothing to enchant, so it stays where it is.`);
      return null;
    }
    attachTo = host ?? undefined;
  }
  const moved = finishMove(g, old, lki, from, dest, { ...opts, attachTo, tapped: evx.tapped ?? opts.tapped, counters: evx.counters ?? opts.counters });
  if (moved && typeof (evx as Record<string, unknown>).devoured === 'number') Object.assign(moved.special ??= {}, { devoured: (evx as Record<string, unknown>).devoured, devouredIds: (evx as Record<string, unknown>).devouredIds });
  if (moved && dest === 'battlefield' && evx.prepared) entersPrepared(g, moved);
  const exiler = evx.exiledWith ? g.obj(evx.exiledWith) : undefined;
  if (moved && dest === 'exile' && exiler?.zone === 'battlefield' && !(exiler.linked ??= []).includes(moved.id)) { exiler.linked.push(moved.id); g.touch(); }
  if (moved && dest === 'battlefield' && evx.remember) { moved.remembered = [...evx.remember]; g.touch(); }
  if (moved && dest === 'battlefield' && evx.imprint) { moved.imprinted = [...evx.imprint]; g.touch(); }
  if (moved && riotHaste > 0) giveRiotHaste(g, moved);
  if (madness && moved && dest === 'exile') {
    moved.madness = true;
    g.log(`${g.r(moved)} is exiled with madness.`);
    emit(g, { type: 'MadnessExiled', card: moved.id, player: moved.owner });
  }
  if (moved && from === 'battlefield' && dest !== 'battlefield' && old.special?.holds) {
    if (moved.special) delete moved.special.holds;
    yield* releaseHeld(g, String(old.special.holds), String(old.special.returnCounters ?? ''), old.controller);
  }
  if (evx.shuffleIn && dest === 'library' && moved && g.player(old.owner).status === 'playing') shuffleLibrary(g, old.owner);
  if (after && moved) yield* runAfterMove(g, after, old, moved);
  return moved;
}

/** CR 610.3 */
export function* releaseHeld(g: G, holds: string, counters: string, host: PlayerId): Gen<void> {
  for (const ent of holds.split(',')) {
    const [hid, origin] = ent.split(':');
    const h = g.s.objects[hid];
    if (!h || h.zone !== 'exile') continue;
    const back = yield* moveObject(g, hid as ObjectId, (origin || 'battlefield') as ZoneName, {});
    // Lagrella, the Magpie
    const [kind, n] = counters.split(':');
    if (kind && back?.zone === 'battlefield' && back.controller === host) addCounters(g, { kind: 'object', id: back.id }, kind, Number(n));
  }
}

type Entering = { tapped?: boolean; prepared?: boolean; counters?: Record<string, number> };
/** CR 702.136 */
function* riotChoices(g: G, o: GameObject, ctl: PlayerId, keywords: string[], x: Entering): Gen<number> {
  let haste = 0;
  for (const _riot of keywords.filter((k) => /^riot$/i.test(k.trim()))) {
    const resp = yield {
      kind: 'chooseOption', purpose: 'other', player: ctl, sourceId: o.id,
      prompt: `Riot: ${g.face(o).name} enters with a +1/+1 counter, or gains haste?`,
      options: [{ id: 'counter', label: '+1/+1 counter' }, { id: 'haste', label: 'Haste' }], min: 1, max: 1, cancellable: false,
    };
    if (resp.kind === 'options' && resp.ids[0] === 'haste') haste++;
    else x.counters = { ...(x.counters ?? {}), P1P1: (x.counters?.P1P1 ?? 0) + 1 };
  }
  return haste;
}
function giveRiotHaste(g: G, o: GameObject): void {
  g.s.effects.push({ id: ++g.s.nextMisc, ts: g.ts(), turn: g.s.turn, controller: o.controller, source: o.id, duration: 'forever', objs: [o.id], mods: { addKeywords: ['Haste'] } });
  g.touch();
}
/** CR 122.6, 614.1c: Doubling Season, Hardened Scales */
function* enteringLoyalty(g: G, o: GameObject, ctl: PlayerId, x: Entering, given: boolean): Gen<void> {
  if (given) return;
  let printed = NaN;
  try { printed = parseInt(g.face(o).loyalty ?? '', 10); } catch {}
  if (!(printed > 0)) return;
  const rep = yield* applyReplacements(g, { type: 'AddCounter', target: { kind: 'object', id: o.id }, amount: printed, extra: { counter: 'LOYALTY', placer: ctl, entering: true } });
  x.counters = { ...(x.counters ?? {}), LOYALTY: (x.counters?.LOYALTY ?? 0) + (rep.prevented ? 0 : rep.ev.amount ?? printed) }; // Spark Double
}

/** CR 303.4f */
export function* chooseAuraHost(g: G, o: GameObject, controller: PlayerId, faceIndex = o.faceIndex): Gen<ObjectId | undefined | null> {
  const probe: GameObject = { ...o, id: `${o.id}~aura`, zone: 'battlefield', zoneOwner: controller, controller, faceIndex, faceDown: false, counters: {}, attachedTo: undefined };
  g.s.objects[probe.id] = probe;
  let hosts: GameObject[] = [], players: PlayerId[] = [];
  try {
    const c = chars(g, probe);
    if (!c.subtypes.includes('Aura')) return undefined;
    const spec = keywordArg(c.keywords.find((k) => keywordName(k) === 'Enchant') ?? 'Enchant:Permanent').split(':')[0] || 'Permanent';
    const fc = filterCtxFor(g, controller, probe);
    const zone = /\.inZoneGraveyard\b/.test(spec) ? 'graveyard' : 'battlefield';
    hosts = g.inZone(zone).filter((x) => x.id !== o.id && !x.phasedOut && matchesFilter(fc, spec, x) && auraLegal(g, probe, x));
    players = g.s.players.filter((p) => p.status === 'playing' && auraLegalPlayer(g, probe, p.id)).map((p) => p.id);
  } finally {
    delete g.s.objects[probe.id];
    g.charCache.delete(probe.id);
  }
  const prompt = `Choose what ${g.face(o).name} enchants`;
  if (players.length) {
    if (players.length === 1) return players[0] as unknown as ObjectId;
    const resp = yield { kind: 'chooseOption', purpose: 'other', player: controller, sourceId: o.id, prompt, options: players.map((id) => ({ id, label: g.player(id).name })), min: 1, max: 1, cancellable: false };
    return ((resp.kind === 'options' && resp.ids[0]) || players[0]) as unknown as ObjectId;
  }
  if (!hosts.length) return null;
  if (hosts.length === 1) return hosts[0].id;
  const resp = yield { kind: 'chooseCards', purpose: 'other', player: controller, sourceId: o.id, prompt, from: hosts.map((x) => x.id), min: 1, max: 1, cancellable: false };
  return (resp.kind === 'cards' && resp.cards[0]) || hosts[0].id;
}

function entersPrepared(g: G, o: GameObject): void {
  const spell = prepareSpellOf(g, o);
  if (!spell) return;
  (o.special ??= {}).prepared = spell;
  g.log(`${g.r(o)} enters prepared.`);
  g.touch();
}

/** CR 614.12 */
export function enteringChars(g: G, o: GameObject, controller: PlayerId): Chars {
  const probe: GameObject = { ...o, id: `${o.id}~etb`, zone: 'battlefield', zoneOwner: controller, controller, counters: {}, tapped: false, attachedTo: undefined };
  g.s.objects[probe.id] = probe;
  try {
    g.charCache.delete(probe.id);
    return structuredClone(chars(g, probe));
  } finally {
    delete g.s.objects[probe.id];
    g.charCache.delete(probe.id);
  }
}

function finishMove(g: G, old: GameObject, lki: LKI, from: ZoneName, dest: ZoneName, opts: MoveOpts): GameObject | null {
  const s = g.s;
  const wasOnBattlefield = from === 'battlefield';
  // CR 603.10a
  if (wasOnBattlefield && s.combat) {
    const attacking = s.combat.attackers.some((a) => a.id === old.id);
    const blocking = !!s.combat.blocks[old.id]?.length;
    if (attacking || blocking) lki.obj.special = { ...lki.obj.special, lkiAttacking: attacking, lkiBlocking: blocking, lkiAlone: attacking ? s.combat.attackers.length === 1 : Object.keys(s.combat.blocks).length === 1, lkiGoaded: goaders(g, old).length > 0 };
  }
  removeFromZone(g, old);
  if (wasOnBattlefield) {
    unattachAll(g, old.id);
    if (s.combat) {
      s.combat.attackers = s.combat.attackers.filter((a) => a.id !== old.id);
      delete s.combat.blocks[old.id];
      for (const a of s.combat.attackers) a.blockedBy = a.blockedBy.filter((b) => b !== old.id);
    }
  }
  // CR 702.140e
  const scattered: string[] = [];
  if (wasOnBattlefield && old.mergedParts?.length) scatterMerged(g, old, dest, (cardId, fi) => { scattered.push(createCardObject(g, cardId, old.owner, dest, { faceIndex: fi }).id); });
  // CR 111.7
  if (old.isToken && dest !== 'battlefield') {
    delete s.objects[old.id];
    g.touch();
    const ev: GameEvent = { type: 'ChangesZone', oldId: old.id, cardLki: lki, from, to: dest, player: old.controller };
    recordMove(g, old, lki, from, dest, old.id, opts.cause);
    emit(g, ev);
    return null;
  }
  const ts = g.ts();
  // Skullbriar, the Walking Grave, Me, the Immortal
  const keepCounters = dest !== 'hand' && dest !== 'library' && Object.keys(old.counters).length > 0 && (lki?.obj ? chars(g, lki.obj) : g.face(old)).statics.some((st) => st.api === 'CountersRemain');
  const ownerZone = dest === 'battlefield' || dest === 'stack' ? (opts.controller ?? old.owner) : old.owner;
  const noo: GameObject = {
    id: g.newObjId(), cardId: old.cardId, token: old.token, copyFace: (old.token || dest === 'battlefield') ? old.copyFace : undefined, ...(from === 'stack' && dest === 'battlefield' && old.textMods ? { textMods: old.textMods } : {}), owner: old.owner,
    controller: dest === 'battlefield' || dest === 'stack' ? (opts.controller ?? (dest === 'stack' ? old.controller : old.owner)) : old.owner,
    zone: dest, zoneOwner: ownerZone,
    faceIndex: opts.faceIndex ?? (dest === 'battlefield' || dest === 'stack' ? old.faceIndex : 0),
    faceDown: !!opts.faceDown || (old.faceDown && from === 'stack' && dest === 'battlefield'), tapped: dest === 'battlefield' ? !!opts.tapped : false, phasedOut: false, ts, ctrlTs: ts, damage: 0, deathtouched: false,
    counters: keepCounters ? { ...old.counters, ...Object.fromEntries(Object.entries(opts.counters ?? {}).map(([k, v]) => [k, v + (old.counters[k] ?? 0)])) } : dest === 'battlefield' || dest === 'exile' ? { ...(opts.counters ?? {}) } : {}, isToken: old.isToken, commanderKey: old.commanderKey, ...(old.signatureKey ? { signatureKey: old.signatureKey } : {}), ...(old.intensity !== undefined ? { intensity: old.intensity } : {}),
    chosen: dest === 'battlefield' ? { ...old.chosen } : {}, ...(dest === 'battlefield' && old.zone === 'stack' && old.linked ? { linked: [...old.linked] } : {}), remembered: [], imprinted: [], flags: opts.cause === 'discard' && dest === 'graveyard' ? { discardedThisTurn: true } : opts.cause === 'mill' && dest === 'graveyard' ? { milledThisTurn: true } : {}, cast: opts.cast ?? (dest === 'battlefield' ? old.cast : undefined),
  };
  if (dest === 'battlefield') {
    try {
      const f = g.face(noo);
      if (f.loyalty !== undefined && noo.counters['LOYALTY'] === undefined && !noo.faceDown) noo.counters['LOYALTY'] = parseInt(f.loyalty, 10) || 0;
      // Compleated
      if (noo.counters['LOYALTY'] !== undefined && noo.cast?.paid?.phyLife && f.keywords.some((k) => k === 'Compleated')) noo.counters['LOYALTY'] = Math.max(0, noo.counters['LOYALTY'] - 2);
      if (f.defense !== undefined && noo.counters['DEFENSE'] === undefined && !noo.faceDown) noo.counters['DEFENSE'] = parseInt(f.defense, 10) || 0;
    } catch { /* ignore */ }
  }
  if (dest === 'battlefield' && opts.attachTo) noo.attachedTo = opts.attachTo;
  // Illusionary Mask
  if (from === 'stack' && dest === 'battlefield' && old.special?.illusion) (noo.special ??= {}).illusion = true;
  if (noo.faceDown && opts.shape) noo.special = { ...noo.special, ...opts.shape };
  // CR 728.3
  if (scattered.length) (noo.special ??= {}).scattered = scattered.join(',');
  s.objects[noo.id] = noo;
  delete s.objects[old.id];
  for (const o of Object.values(s.objects)) {
    if (o.chosen.card === old.id) o.chosen.card = noo.id;
  }
  for (const r of s.revealed) {
    const i = r.cards.indexOf(old.id);
    if (i >= 0) { if (noo.faceDown) r.cards.splice(i, 1); else r.cards[i] = noo.id; }
  }
  // Serra Paragon
  if (from === 'stack' && dest === 'battlefield') {
    for (const e of s.effects) if (e.duration === 'forever' && e.objs?.includes(old.id)) e.objs = e.objs.map((x) => (x === old.id ? noo.id : x));
  }
  if (dest === 'battlefield') s.battlefield.push(noo.id);
  else if (dest === 'stack') { /* caller pushes the stack item */ }
  else {
    const arr = s.lists[noo.zoneOwner][dest];
    if (dest === 'library' && opts.position !== 'bottom') arr.push(noo.id); // top = end of array
    else if (dest === 'library') arr.unshift(noo.id);
    else arr.push(noo.id);
  }
  g.touch();
  // Solemnity
  if (dest === 'battlefield') for (const ct of Object.keys(noo.counters)) if (queryStatic(g, 'CantPutCounter', noo, { counter: ct })) { delete noo.counters[ct]; g.touch(); }
  recordMove(g, old, lki, from, dest, noo.id, opts.cause);
  if (noo.commanderKey && (dest === 'graveyard' || dest === 'exile')) s.cmdrZoneCheck.push(noo.id);
  const ev: GameEvent = { type: 'ChangesZone', card: noo.id, oldId: old.id, cardLki: lki, from, to: dest, player: old.controller, extra: { cause: opts.cause, byCtrl: g.resolvingCtrl, bySource: g.resolvingSource } };
  if (g.simul && from === 'battlefield') { g.simul.events.push(ev); g.simul.lkis.push(lki); } else emit(g, ev);
  if (dest === 'battlefield') for (const [ct, n] of Object.entries(noo.counters)) if (n > 0 && ct !== 'LOYALTY' && ct !== 'DEFENSE') emit(g, { type: 'CounterAdded', card: noo.id, amount: n, player: noo.controller, extra: { counter: ct, old: ct === 'LORE' && hasKeyword(chars(g, noo), 'Read ahead') ? n - 1 : 0, new: n, etb: true, placer: noo.controller } });
  return noo;
}

function recordMove(g: G, old: GameObject, lki: LKI, from: ZoneName, to: ZoneName, newId: ObjectId, cause?: string): void {
  const ti = g.s.turnInfo;
  // Tawnos's Coffin: CR 400.7
  if (to === 'exile') for (const d of g.s.delayed) if (d.imprinted) { const follow = (x: string) => (x === old.id ? newId : x); d.imprinted = d.imprinted.map(follow); d.remembered = d.remembered.map(follow); }
  ti.entered.push({ id: newId, oldId: old.id, owner: old.owner, controller: old.controller, types: lki.chars.types, from, to, cardId: old.cardId, ...(cause === 'discard' || cause === 'surveil' ? { cause } : {}) });
  if (from === 'battlefield' && to === 'graveyard' && lki.chars.types.includes('creature')) ti.diedCreatures.push({ id: newId, owner: old.owner, controller: old.controller, cardId: old.cardId });
}

// ------------------------------------------------------------------------------------------------ tokens
/** Safety valve: Scute Swarm */
export const TOKEN_CAP = 300;
function artOf(g: G, o: GameObject): TokenArt {
  if (o.copyFace) { // a Clone looks like what it became
    const name = o.copyFace.name;
    const def = g.db.byName.get(name.toLowerCase());
    if (def) return { cardId: def.id, faceIndex: Math.max(0, def.faces.findIndex((f) => f.name === name)) };
  }
  if (o.token) return o.token.art ?? { script: o.token.script };
  return { cardId: o.cardId ?? undefined, faceIndex: o.faceIndex };
}
export function* createToken(g: G, face: CardFace, script: string, controller: PlayerId, opts: { tapped?: boolean; attacking?: TargetRef; counters?: Record<string, number>; owner?: PlayerId; like?: GameObject } = {}): Gen<GameObject | null> {
  if (g.s.battlefield.reduce((n, id) => n + (g.s.objects[id]?.isToken && g.s.objects[id].controller === controller ? 1 : 0), 0) >= TOKEN_CAP) {
    const key = `tokencap:${controller}`;
    if (g.s.turnInfo.tally?.[key] === undefined) {
      g.s.turnInfo.tally = { ...(g.s.turnInfo.tally ?? {}), [key]: 1 };
      g.log(`${g.pn(controller)} controls ${TOKEN_CAP} tokens: no more tokens are created this turn (table limit).`, { kind: 'game', player: controller });
    }
    return null;
  }
  const o = newObject(g, { owner: opts.owner ?? controller, controller, zoneOwner: controller, zone: 'battlefield', isToken: true, token: { script, face: structuredClone(face), ...(opts.like ? { art: artOf(g, opts.like) } : {}) }, tapped: !!opts.tapped, flags: { entering: true } });
  g.touch();
  // CR 614.12: Blind Obedience
  const r = yield* applyReplacements(g, { type: 'Moved', card: o.id, from: undefined, to: 'battlefield', player: controller, extra: { opts: { controller }, tapped: opts.tapped, counters: { ...(opts.counters ?? {}) } } });
  if (r.prevented) { delete g.s.objects[o.id]; g.touch(); return null; }
  const x = (r.ev.extra ?? {}) as Entering;
  const riotHaste = yield* riotChoices(g, o, controller, chars(g, o).keywords, x);
  yield* enteringLoyalty(g, o, controller, x, opts.counters?.LOYALTY !== undefined);
  o.tapped = !!x.tapped;
  o.counters = { ...(x.counters ?? {}) };
  const defense = parseInt(g.face(o).defense ?? '', 10);
  if (defense > 0) o.counters.DEFENSE ??= defense;
  delete o.flags.entering;
  g.s.battlefield.push(o.id);
  g.touch();
  for (const ct of Object.keys(o.counters)) if (queryStatic(g, 'CantPutCounter', o, { counter: ct })) { delete o.counters[ct]; g.touch(); }
  if (riotHaste > 0) giveRiotHaste(g, o);
  if (x.prepared) entersPrepared(g, o);
  const ch = chars(g, o);
  g.s.turnInfo.entered.push({ id: o.id, owner: o.owner, controller, types: ch.types, from: 'stack', to: 'battlefield', cardId: null });
  emit(g, { type: 'ChangesZone', card: o.id, from: undefined, to: 'battlefield', player: controller });
  emit(g, { type: 'TokenCreated', card: o.id, player: controller });
  for (const [ct, n] of Object.entries(o.counters)) if (n > 0 && ct !== 'LOYALTY' && ct !== 'DEFENSE') emit(g, { type: 'CounterAdded', card: o.id, amount: n, player: o.controller, extra: { counter: ct, old: ct === 'LORE' && hasKeyword(chars(g, o), 'Read ahead') ? n - 1 : 0, new: n, etb: true, placer: controller } });
  return o;
}

/** Illusionary Mask */
export function unmask(g: G, o: GameObject): boolean {
  if (!o.faceDown || !o.special?.illusion || o.zone !== 'battlefield') return false;
  o.faceDown = false;
  delete o.special.illusion;
  (g.s.turnInfo.tally ??= {})[`faceup:${o.id}`] = 1;
  g.touch();
  g.log(`${g.r(o)} is turned face up.`);
  emit(g, { type: 'TurnFaceUp', card: o.id, player: o.controller });
  return true;
}

// ------------------------------------------------------------------------------------------------ tap / counters
export function tapObject(g: G, o: GameObject, tapped = true, opts: { attacker?: boolean; teamwork?: boolean } = {}): boolean {
  if (o.tapped === tapped) return false;
  if (tapped) unmask(g, o);
  o.tapped = tapped;
  g.touch();
  emit(g, { type: tapped ? 'Taps' : 'Untaps', card: o.id, player: o.controller, extra: opts.attacker ? { attacker: true } : opts.teamwork ? { teamwork: true } : undefined });
  return true;
}

export function addCounters(g: G, target: TargetRef, type: string, n: number, placer?: PlayerId): number {
  if (n <= 0) return 0;
  if (target.kind === 'object') {
    const o = g.obj(target.id);
    if (!o) return 0;
    if (queryStatic(g, 'CantPutCounter', o, { counter: type })) return 0;
    // Rasputin Dreamweaver
    if (queryStatic(g, 'MaxCounter', o, { counter: type })) {
      n = Math.min(n, staticAmount(g, 'MaxCounter', o, { counter: type }) - (o.counters[type] ?? 0));
      if (n <= 0) return 0;
    }
    const before = o.counters[type] ?? 0;
    o.counters[type] = before + n;
    { const tl = (g.s.turnInfo.tally ??= {}); const k = `ctrOn:${o.id}:${type}:${placer ?? o.controller}`; tl[k] = (tl[k] ?? 0) + n; }
    g.touch();
    emit(g, { type: 'CounterAdded', card: o.id, amount: n, player: o.controller, extra: { counter: type, old: before, new: before + n, placer: placer ?? o.controller } });
    return n;
  }
  const p = g.player(target.id);
  if (queryStatic(g, 'CantPutCounter', target.id, { counter: type })) return 0;
  // Melira, the Living Cure
  const lock = g.s.turnInfo.tally?.[`lock:${p.id}:${type}`];
  if (lock === 1) return 0;
  if (lock === 2) { g.s.turnInfo.tally![`lock:${p.id}:${type}`] = 1; n = 1; }
  if (type === 'POISON') p.poison += n;
  else p.counters[type] = (p.counters[type] ?? 0) + n;
  g.touch();
  emit(g, { type: 'CounterAdded', player: p.id, amount: n, extra: { counter: type, placer } });
  return n;
}
/** CR 120.3b, 120.3d: infect, wither, toxic */
function* countersFromDamage(g: G, target: TargetRef, type: string, n: number, placer?: PlayerId): Gen<void> {
  if (n <= 0) return;
  const rep = yield* applyReplacements(g, { type: 'AddCounter', target, amount: n, extra: { counter: type, placer } });
  if (!rep.prevented) addCounters(g, target, type, rep.ev.amount ?? n, placer);
}
/** Fear of Sleep Paralysis */
function counterRemovalForbidden(g: G, o: GameObject, type: string): boolean {
  for (const id of g.s.battlefield) {
    const src = g.obj(id);
    if (!src) continue;
    const c = chars(g, src);
    for (const r of c.replacements) {
      if (r.api !== 'RemoveCounter' || r.params.Layer !== 'CantHappen') continue;
      if (r.params.ValidCounterType && !r.params.ValidCounterType.split(',').map((x) => x.trim()).includes(type)) continue;
      if (r.params.ValidCard && !matchesFilter(filterCtxFor(g, src.controller, src, c.svars), r.params.ValidCard, o)) continue;
      return true;
    }
  }
  return false;
}
// Deification
function keepsLastLoyalty(g: G, o: GameObject): boolean {
  return g.s.battlefield.some((id) => {
    const src = g.obj(id);
    if (!src) return false;
    const c = chars(g, src);
    return c.replacements.some((r) => {
      if (r.api !== 'RemoveCounter' || r.params.IsDamage !== 'True' || r.params.Result !== 'LT1') return false;
      const fc = filterCtxFor(g, src.controller, src, c.svars);
      if (r.params.IsPresent && !g.battlefieldOf(src.controller).some((x) => matchesFilter(fc, r.params.IsPresent, x))) return false;
      return matchesFilter(fc, r.params.ValidCard ?? 'Card', o);
    });
  });
}
export function removeCounters(g: G, target: TargetRef, type: string, n: number): number {
  if (target.kind === 'object') {
    const o = g.obj(target.id);
    if (!o) return 0;
    if (counterRemovalForbidden(g, o, type)) return 0;
    const have = o.counters[type] ?? 0;
    const k = Math.min(have, n);
    if (k <= 0) return 0;
    o.counters[type] = have - k;
    if (o.counters[type] === 0) delete o.counters[type];
    { const tl = (g.s.turnInfo.tally ??= {}); const key = `ctrOff:${type}:${o.id}`; tl[key] = (tl[key] ?? 0) + k; }
    g.touch();
    emit(g, { type: 'CounterRemoved', card: o.id, amount: k, extra: { counter: type } });
    return k;
  }
  const p = g.player(target.id);
  const have = type === 'POISON' ? p.poison : p.counters[type] ?? 0;
  const k = Math.min(have, n);
  if (type === 'POISON') p.poison -= k;
  else { p.counters[type] = have - k; if (!p.counters[type]) delete p.counters[type]; }
  g.touch();
  return k;
}

// ------------------------------------------------------------------------------------------------ life
export function gainLife(g: G, player: PlayerId, n: number, source?: GameObject): number {
  if (n <= 0) return 0;
  const p = g.player(player);
  if (p.status !== 'playing') return 0;
  if (queryStatic(g, 'CantGainLife', player) || queryStatic(g, 'CantChangeLife', player)) return 0;
  n = applyLifeGainReplacements(g, player, n);
  if (n <= 0) return 0;
  p.life += n;
  p.lifeGained += n;
  g.touch();
  emit(g, { type: 'LifeGained', player, amount: n, source: source?.id });
  return n;
}
/** Lich, Tainted Remedy */
export function* gainLifeOrInstead(g: G, player: PlayerId, n: number, source?: GameObject): Gen<number> {
  if (n > 0 && g.player(player).status === 'playing' && !queryStatic(g, 'CantGainLife', player) && !queryStatic(g, 'CantChangeLife', player)
    && (yield* replaceWithAction(g, 'GainLife', player, n))) return 0;
  return gainLife(g, player, n, source);
}
/** Pays life as a cost. */
export function* payLife(g: G, player: PlayerId, n: number, source?: GameObject): Gen<void> {
  if (n <= 0) return;
  const by = lifePaidByLibrary(g, player, n);
  if (by) {
    for (const id of [...g.s.lists[player].library].slice(-n).reverse()) yield* moveObject(g, id, 'exile', {});
    g.log(`${g.nameOf(by)}: ${g.pn(player)} exiles ${n} card${n === 1 ? '' : 's'} from the top of their library instead of paying ${n} life.`);
    return;
  }
  loseLife(g, player, n, source);
  emit(g, { type: 'PaidLife', player, amount: n });
}
export function loseLife(g: G, player: PlayerId, n: number, source?: GameObject): number {
  if (n <= 0) return 0;
  const p = g.player(player);
  if (p.status !== 'playing') return 0;
  if (queryStatic(g, 'CantChangeLife', player) || queryStatic(g, 'CantLoseLife', player)) return 0;
  n = applyLifeReduced(g, player, n, false);
  if (n <= 0) return 0;
  p.life -= n;
  p.lifeLost += n;
  g.touch();
  speedOnLifeLoss(g, player);
  emit(g, { type: 'LifeLost', player, amount: n, source: source?.id });
  return n;
}

// ------------------------------------------------------------------------------------------------ damage
/** Protection from the source? (CR 702.16) */
export function hasProtectionFrom(g: G, target: GameObject, source: GameObject): boolean {
  const tc = chars(g, target);
  for (const k of tc.keywords) {
    if (keywordName(k) !== 'Protection') continue;
    let spec: string;
    const m = /^Protection from (.+)$/i.exec(k);
    if (m) spec = m[1].trim();
    else spec = keywordArg(k).split(':')[0];
    if (!spec) continue;
    // Guardian Archon
    const pm = /^Player\.PlayerUID_(.+)$/.exec(spec);
    if (pm) { if (source.controller === pm[1]) return true; continue; }
    if (spec === 'each color') { if (chars(g, source).colors.length) return true; continue; }
    // Rebbec, Architect of Ascension
    const each = /^EachCMCAmong:(.+)$/.exec(spec);
    if (each) {
      const mv = chars(g, source).cmc;
      const among = filterCtxFor(g, target.controller, target);
      if (g.battlefieldOf(target.controller).some((x) => chars(g, x).cmc === mv && matchesFilter(among, each[1], x))) return true;
      continue;
    }
    const fc = filterCtxFor(g, target.controller, target);
    const norm = /^[a-z ]+$/.test(spec) ? spec.split(/ and from |, | and /).map((x) => x.replace(/s$/, '').replace(/^from /, '')) : [spec];
    for (const part of norm) {
      if (part === 'everything' || part === 'all') return true;
      const f = /^[a-z]/.test(part) ? part[0].toUpperCase() + part.slice(1) : part;
      if (matchesFilter(fc, f.includes('.') ? f : `Card.${f}`, source)) return true;
      if (matchesFilter(fc, f, source)) return true;
    }
  }
  return false;
}

export interface DamageResult {
  dealt: number;
}

// Cho-Manno, Fog Bank
function preventsOnSelf(g: G, target: TargetRef, combat: boolean): boolean {
  const t = target.kind === 'object' ? g.obj(target.id) : undefined;
  const ks = t ? chars(g, t).keywords : [];
  return ks.includes('Prevent all damage that would be dealt to CARDNAME.')
    || (combat && ks.some((k) => k === 'Prevent all combat damage that would be dealt to CARDNAME.' || k === 'Prevent all combat damage that would be dealt to and dealt by CARDNAME.'));
}

/** CR 702.16e, 903.10a */
export function* dealDamage(g: G, source: GameObject | null, target: TargetRef, amount: number, opts: { combat?: boolean; sourceLki?: LKI; noPrevention?: boolean } = {}): Gen<number> {
  if (amount <= 0) return 0;
  const srcChars: Chars | undefined = source ? chars(g, source) : opts.sourceLki?.chars;
  const srcObj = source ?? opts.sourceLki?.obj ?? null;
  let amt = amount;
  // Fog Bank
  if (!opts.noPrevention) {
    const kws = (c?: Chars) => c?.keywords ?? [];
    if (preventsOnSelf(g, target, !!opts.combat)) return 0;
    if (kws(srcChars).includes('Prevent all damage that would be dealt by CARDNAME.')) return 0;
    if (opts.combat && kws(srcChars).includes('Prevent all combat damage that would be dealt to and dealt by CARDNAME.')) return 0;
  }
  // Illusionary Mask
  if (source) unmask(g, source);
  if (target.kind === 'object') { const t = g.obj(target.id); if (t) unmask(g, t); }
  // Prevention / replacement of damage
  const ev: GameEvent = { type: 'DamageDone', source: srcObj?.id, target, amount: amt, isCombat: !!opts.combat, extra: opts.noPrevention ? { noPrevention: true } : {} };
  const r = yield* applyReplacements(g, ev);
  // Selfless Squire
  const prevented = (n: number) => { if (n > 0) emit(g, { type: 'DamagePreventedOnce', source: srcObj?.id, target, amount: n, isCombat: !!opts.combat }); };
  if (r.prevented) { if (!r.ev.extra?.replaced) prevented(amt); return 0; }
  if ((r.ev.amount ?? amt) < amt && !(r.ev.target && (r.ev.target.kind !== target.kind || r.ev.target.id !== target.id))) prevented(amt - (r.ev.amount ?? amt));
  amt = r.ev.amount ?? amt;
  if (amt <= 0) return 0;
  // Pariah, Palisade Giant
  if (r.ev.target && (r.ev.target.kind !== target.kind || r.ev.target.id !== target.id)) {
    target = r.ev.target;
    // Cho-Manno with Pariah
    if (!opts.noPrevention && preventsOnSelf(g, target, !!opts.combat)) return 0;
  }
  let crown: PlayerId | undefined;
  if (target.kind === 'object') {
    const t = g.obj(target.id);
    if (!t) return 0;
    const tc = chars(g, t);
    if (srcObj && !opts.noPrevention && hasProtectionFrom(g, t, srcObj)) return 0;
    if ((t.counters['SHIELD'] ?? 0) > 0) { removeCounters(g, { kind: 'object', id: t.id }, 'SHIELD', 1); g.log(`${g.r(t)}'s shield counter prevents ${amt} damage.`); return 0; }
    if (srcObj) { const dt = (g.s.turnInfo.damageTo ??= {}); (dt[t.id] ??= []).push(srcObj.id); }
    // CR 120.4a
    {
      const lethal = tc.types.includes('creature') ? (srcChars && hasKeyword(srcChars, 'Deathtouch') ? 1 : Math.max(0, (tc.toughness ?? 0) - t.damage))
        : tc.types.includes('planeswalker') ? t.counters['LOYALTY'] ?? 0 : tc.types.includes('battle') ? t.counters['DEFENSE'] ?? 0 : amt;
      if (amt > lethal) { const tl = (g.s.turnInfo.tally ??= {}); tl[`excess:${t.id}`] = 1; tl[`excessamt:${t.id}`] = (tl[`excessamt:${t.id}`] ?? 0) + (amt - lethal); }
      if (amt > lethal) emit(g, { type: 'ExcessDamage', card: t.id, target, source: srcObj?.id, amount: amt - lethal, isCombat: !!opts.combat });
    }
    const kind = tc.types.includes('planeswalker') ? 'LOYALTY' : tc.types.includes('battle') ? 'DEFENSE' : undefined;
    if (kind) {
      const had = t.counters[kind] ?? 0;
      t.counters[kind] = Math.max(kind === 'LOYALTY' && had > 0 && keepsLastLoyalty(g, t) ? 1 : 0, had - amt);
      if (had > t.counters[kind]) emit(g, { type: 'CounterRemoved', card: t.id, amount: had - t.counters[kind], extra: { counter: kind } });
    }
    if (tc.types.includes('creature')) {
      const infect = srcChars && hasKeyword(srcChars, 'Infect');
      // Everlasting Torment
      const wither = (srcChars && hasKeyword(srcChars, 'Wither')) || queryStatic(g, 'WitherDamage', null);
      if (infect || wither) yield* countersFromDamage(g, target, 'M1M1', amt, srcObj?.controller);
      else {
        t.damage += amt;
        // Ogre Enforcer
        if (srcObj) { const tl = (g.s.turnInfo.tally ??= {}); tl[`dmgfrom:${t.id}:${srcObj.id}`] = (tl[`dmgfrom:${t.id}:${srcObj.id}`] ?? 0) + amt; }
      }
      if (srcChars && hasKeyword(srcChars, 'Deathtouch')) t.deathtouched = true;
    }
  } else {
    const p = g.player(target.id);
    if (p.status !== 'playing') return 0;
    if (!opts.noPrevention && (protectedFromEverything(g, p.id) || playerProtectedFrom(g, p.id, srcObj ?? undefined))) return 0;
    if (srcObj && g.s.turnInfo.playerProt?.[p.id]?.includes(srcObj.controller)) return 0; // protection from the source's controller
    const infect = (srcChars && hasKeyword(srcChars, 'Infect')) || queryStatic(g, 'InfectDamage', p.id);
    if (infect) yield* countersFromDamage(g, target, 'POISON', amt, srcObj?.controller);
    else if (!queryStatic(g, 'CantChangeLife', p.id) && !queryStatic(g, 'CantLoseLife', p.id)) {
      const lost = applyLifeReduced(g, p.id, amt, true);
      p.life -= lost;
      p.lifeLost += lost;
      if (lost > 0) { speedOnLifeLoss(g, p.id); emit(g, { type: 'LifeLost', player: p.id, amount: lost, source: srcObj?.id }); } // CR 120.3a
    }
    g.s.turnInfo.damageDealtToPlayers[p.id] = (g.s.turnInfo.damageDealtToPlayers[p.id] ?? 0) + amt;
    { const tl = (g.s.turnInfo.tally ??= {}); const k = `${opts.combat ? 'cdmg' : 'ncdmg'}:${p.id}`; tl[k] = (tl[k] ?? 0) + amt; }
    if (opts.combat) (g.s.cdmgSince ??= {})[p.id] = true;
    if (srcObj) { const dt = (g.s.turnInfo.damageTo ??= {}); (dt[p.id] ??= []).push(srcObj.id); }
    if (srcObj) {
      const tl = (g.s.turnInfo.tally ??= {}); tl[`dmgto:${srcObj.id}:${p.id}`] = (tl[`dmgto:${srcObj.id}:${p.id}`] ?? 0) + amt;
      // Diseased Vermin, The Fallen
      const sp = (srcObj.special ??= {}); if (!String(sp.hitPlayers ?? '').split(',').includes(p.id)) sp.hitPlayers = sp.hitPlayers ? `${sp.hitPlayers},${p.id}` : p.id;
    }
    if (srcObj && opts.combat) { const tl = (g.s.turnInfo.tally ??= {}); tl[`cdmgby:${srcObj.id}:${p.id}`] = (tl[`cdmgby:${srcObj.id}:${p.id}`] ?? 0) + 1; }
    // CR 903.10a
    if (opts.combat && srcObj?.commanderKey) p.cmdrDamage[srcObj.commanderKey] = (p.cmdrDamage[srcObj.commanderKey] ?? 0) + amt;
    const toxic = srcChars?.keywords.filter((k) => keywordName(k) === 'Toxic') ?? [];
    if (opts.combat && toxic.length) yield* countersFromDamage(g, target, 'POISON', toxic.reduce((n, k) => n + (parseInt(keywordArg(k), 10) || 0), 0), srcObj?.controller);
    // CR 724.2
    if (opts.combat && g.s.monarch === p.id && srcObj && srcObj.controller !== p.id && srcChars?.types.includes('creature')) crown = srcObj.controller;
    // CR 725.2
    if (opts.combat && g.s.initiative === p.id && srcObj && srcObj.controller !== p.id && srcChars?.types.includes('creature')) yield* takeInitiative(g, srcObj.controller);
  }
  if (srcObj && srcChars && hasKeyword(srcChars, 'Lifelink')) {
    const got = yield* gainLifeOrInstead(g, srcObj.controller, amt, srcObj);
    if (got > 0) {
      if (opts.combat && g.lifelinkBuf) g.lifelinkBuf.push({ src: srcObj.id, player: srcObj.controller, amt: got });
      else g.log(`${g.pn(srcObj.controller)} gains ${got} life (lifelink from ${g.r(srcObj.id)}).`, { kind: 'game' });
    }
  }
  // The Fallen
  if (srcObj && target.kind === 'object') {
    const hit = g.obj(target.id);
    if (hit && chars(g, hit).types.includes('planeswalker')) {
      const sp = (srcObj.special ??= {}), had = String(sp.hitWalkers ?? '').split(',').filter(Boolean);
      if (!had.includes(hit.id)) sp.hitWalkers = [...had, hit.id].join(',');
    }
  }
  if (srcObj && target.kind === 'object') (g.s.turnInfo.damageRecv ??= []).push({ to: target.id as ObjectId, src: srcObj.id, amt });
  if (srcObj) { srcObj.flags['dealtDamage'] = true; const tl = (g.s.turnInfo.tally ??= {}); tl[`dmgby:${srcObj.id}`] = (tl[`dmgby:${srcObj.id}`] ?? 0) + amt; }
  if (srcObj && !opts.combat) { const tl = (g.s.turnInfo.tally ??= {}); tl[`ncdmgby:${srcObj.id}`] = (tl[`ncdmgby:${srcObj.id}`] ?? 0) + amt; }
  g.touch();
  emit(g, { type: 'DamageDone', source: srcObj?.id, sourceLki: opts.sourceLki, target, amount: amt, isCombat: !!opts.combat, player: target.kind === 'player' ? target.id : undefined });
  // Tamiyo, Upriser Crowned
  if (crown) becomeMonarch(g, crown);
  return amt;
}

export function protectedFromEverything(g: G, player: PlayerId): boolean {
  return g.s.effects.some((e) => e.protectsPlayer === player && !e.protectsFrom);
}

export function playerProtectedFrom(g: G, player: PlayerId, source: GameObject | undefined): boolean {
  if (!source) return false;
  const colors = new Set(g.s.effects.filter((e) => e.protectsPlayer === player).flatMap((e) => e.protectsFrom ?? []));
  if (!colors.size) return false;
  const names: Record<string, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };
  return chars(g, source).colors.some((c) => colors.has(names[c]));
}

export function becomeMonarch(g: G, player: PlayerId): void {
  if (g.s.monarch === player || g.player(player).status !== 'playing' || queryStatic(g, 'CantBecomeMonarch', player)) return;
  g.s.monarch = player;
  g.touch();
  g.log(`${g.pn(player)} becomes the monarch.`);
  emit(g, { type: 'BecomeMonarch', player });
}

// ------------------------------------------------------------------------------------------------ drawing etc.
export function* drawCards(g: G, player: PlayerId, n: number): Gen<GameObject[]> {
  const out: GameObject[] = [];
  const p = g.player(player);
  // Alms Collector
  if (n >= 1 && p.status === 'playing') {
    const whole = yield* applyReplacements(g, { type: 'DrawCards', player, amount: n });
    if (whole.prevented || whole.ev.extra?.replaced) return out;
  }
  for (let i = 0; i < n; i++) {
    if (p.status !== 'playing') break;
    const lib = g.s.lists[player].library;
    // Orcish Bowmasters
    let firstInDrawStep = false;
    if (g.s.step === 'draw' && g.s.activePlayer === player) {
      const t = (g.s.turnInfo.tally ??= {});
      firstInDrawStep = !t[`drawstep:${player}`];
      t[`drawstep:${player}`] = (t[`drawstep:${player}`] ?? 0) + 1;
    }
    if (queryStatic(g, 'CantDraw', player, { drawn: p.cardsDrawn })) break;
    // Laboratory Maniac, Underrealm Lich, Notion Thief
    const rep = yield* applyReplacements(g, { type: 'Draw', player, amount: 1, extra: { firstInDrawStep } });
    if (rep.prevented || rep.ev.extra?.replaced) continue;
    if (lib.length === 0) {
      p.triedDrawEmpty = true; // 704.5b
      continue;
    }
    // CR 702.52
    const dredgers = g.s.lists[player].graveyard.map((id) => g.s.objects[id]).filter((c): c is GameObject => {
      if (!c) return false;
      const k = chars(g, c).keywords.find((x) => /^Dredge:\d+/.test(x));
      return !!k && lib.length >= parseInt(k.split(':')[1], 10);
    });
    if (dredgers.length) {
      const resp = yield { kind: 'chooseCards', purpose: 'other', player, prompt: 'Dredge instead of drawing? Choose a card with dredge to return to your hand (or none to draw)', from: dredgers.map((c) => c.id), min: 0, max: 1, cancellable: false } as never;
      const pickId = (resp as { kind: string; cards?: string[] }).kind === 'cards' ? (resp as { cards: string[] }).cards[0] : undefined;
      const pick = pickId ? dredgers.find((c) => c.id === pickId) : undefined;
      if (pick) {
        const k = parseInt(chars(g, pick).keywords.find((x) => /^Dredge:\d+/.test(x))!.split(':')[1], 10);
        g.log(`${g.pn(player)} dredges ${g.r(pick)} (mills ${k}).`);
        yield* millCards(g, player, k);
        yield* moveObject(g, pick.id, 'hand', {});
        continue;
      }
    }
    const top = queryStatic(g, 'DrawFromBottom', player) ? lib[0] : lib[lib.length - 1];
    const o = yield* moveObject(g, top, 'hand', { cause: 'draw' });
    if (o) {
      o.drawnTurn = g.s.turn;
      if (firstInDrawStep) { const t = (g.s.turnInfo.tally ??= {}); t[`drawstep:${player}`] = 1; }
      o.drawnNo = ++p.cardsDrawn;
      out.push(o);
      emit(g, { type: 'Drawn', card: o.id, player, extra: { firstInDrawStep } });
    }
  }
  return out;
}

export function* millCards(g: G, player: PlayerId, n: number): Gen<GameObject[]> {
  const out: GameObject[] = [];
  if (n > 0) n = applyAmountReplacements(g, 'Mill', 'Number', player, n);
  for (let i = 0; i < n; i++) {
    const lib = g.s.lists[player].library;
    if (!lib.length) break;
    const o = yield* moveObject(g, lib[lib.length - 1], 'graveyard', { cause: 'mill' });
    if (o) { out.push(o); emit(g, { type: 'Milled', card: o.id, player }); }
  }
  if (out.length) emit(g, { type: 'MilledAll', player, card: out[0].id, amount: out.length, extra: { cards: out.map((o) => o.id) } });
  return out;
}

export function shuffleLibrary(g: G, player: PlayerId): void {
  const lib = g.s.lists[player].library;
  g.shuffleArr(lib);
  const inLib = new Set(lib);
  for (const r of g.s.revealed) if (r.cards.some((id) => inLib.has(id))) r.cards = r.cards.filter((id) => !inLib.has(id));
  g.touch();
  emit(g, { type: 'Shuffled', player });
}

export function attachTo(g: G, att: GameObject, to: GameObject | null): void {
  if (att.attachedTo !== undefined && att.attachedTo !== to?.id && g.s.objects[att.attachedTo]) unattached(g, att, att.attachedTo as ObjectId);
  att.attachedTo = to?.id;
  g.touch();
  if (to) emit(g, { type: 'Attached', card: att.id, target: { kind: 'object', id: to.id } });
}

export type { ScriptAbility };

// ------------------------------------------------------------------------------------------------ destroy / regenerate
/** CR 701.15a */
export function regenerate(g: G, o: GameObject): void {
  o.tapped = true;
  o.damage = 0;
  o.deathtouched = false;
  if (g.s.combat) {
    g.s.combat.attackers = g.s.combat.attackers.filter((a) => a.id !== o.id);
    delete g.s.combat.blocks[o.id];
  }
  g.touch();
  g.log(`${g.r(o)} regenerates.`);
  const tl = (g.s.turnInfo.tally ??= {}); tl[`regen:${o.id}`] = (tl[`regen:${o.id}`] ?? 0) + 1;
}

/** CR 701.7 */
export function* destroyObject(g: G, o: GameObject, opts: { noRegen?: boolean; causer?: PlayerId; indestructible?: boolean } = {}): Gen<GameObject | null> {
  const c = chars(g, o);
  if (opts.indestructible ?? hasKeyword(c, 'Indestructible')) return null;
  if ((yield* applyReplacements(g, { type: 'Destroy', card: o.id, player: o.controller, extra: { noRegen: !!opts.noRegen } })).prevented) return null;
  // CR 122.1c
  if ((o.counters['SHIELD'] ?? 0) > 0) { removeCounters(g, { kind: 'object', id: o.id }, 'SHIELD', 1); o.damage = 0; o.deathtouched = false; g.log(`${g.r(o)}'s shield counter is removed instead of it being destroyed.`); return null; }
  // CR 702.89
  const umbra = g.inZone('battlefield').find((a) => a.attachedTo === o.id && hasKeyword(chars(g, a), 'Umbra armor'));
  if (umbra) {
    o.damage = 0;
    o.deathtouched = false;
    g.log(`${g.r(umbra)}'s umbra armor saves ${g.r(o)}.`);
    yield* moveObject(g, umbra.id, 'graveyard', { cause: 'destroy' });
    g.touch();
    return null;
  }
  if (!opts.noRegen && !queryStatic(g, 'CantRegenerate', o) && (o.flags['regenShield'] as number | undefined)) {
    o.flags['regenShield'] = (o.flags['regenShield'] as number) - 1;
    regenerate(g, o);
    const [then, ...rest] = o.regenThen ?? [];
    o.regenThen = rest;
    if (then) g.s.pending.push({ id: ++g.s.nextMisc, source: then.source ?? o.id, controller: then.controller, ability: then.ability, svars: then.svars, trigger: { kind: 'T', api: 'Immediate', params: {}, raw: '' }, event: { type: 'Immediate', card: o.id }, isDelayed: true, remembered: then.remembered });
    return null;
  }
  const ctrl = o.controller;
  const moved = yield* moveObject(g, o.id, 'graveyard', { cause: 'destroy' });
  // Karmic Justice, Cobra Trap
  if (moved) emit(g, { type: 'Destroyed', card: moved.id, oldId: o.id, player: ctrl, cardLki: g.s.lki[o.id], extra: opts.causer ? { causer: opts.causer } : undefined });
  return moved;
}

/** Blood Artist */
export function* simultaneous<T>(g: G, body: () => Gen<T>): Gen<T> {
  if (g.simul) return yield* body();
  const batch: NonNullable<G['simul']> = { events: [], lkis: [] };
  g.simul = batch;
  let result: T;
  try { result = yield* body(); } finally { g.simul = null; }
  for (const ev of batch.events) emit(g, ev, batch.lkis);
  return result;
}

// Thousand-Faced Shadow, Arni Metalbrow
export function* arriving(g: G, attacking: boolean, arrive: () => Gen<GameObject | null>, attack: (o: GameObject) => Gen<void>): Gen<GameObject | null> {
  if (!attacking || g.held) return yield* arrive();
  const held: GameEvent[] = [];
  g.held = held;
  let o: GameObject | null;
  try { o = yield* arrive(); if (o?.zone === 'battlefield') yield* attack(o); } finally { g.held = null; }
  for (const ev of held) emit(g, ev);
  return o;
}

/** Mayhem Devil, Tergrid, God of Fright */
export function emitSacrificed(g: G, oldId: ObjectId, movedId: ObjectId | undefined, who: PlayerId): void {
  const ev = { type: 'Sacrificed' as const, card: movedId, oldId, player: who, cardLki: g.s.lki[oldId] };
  if (g.simul) g.simul.events.push(ev); else emit(g, ev);
}

/** CR 723.5 */
export function actorFor(g: G, player: PlayerId): PlayerId {
  const c = g.s.controlled;
  if (!c || c.player !== player || g.player(c.by).status !== 'playing') return player;
  if (c.combat && !['beginCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endCombat'].includes(g.s.step)) return player;
  return c.by;
}
