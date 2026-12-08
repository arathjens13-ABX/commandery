// Casual variants: Planechase (901) and Archenemy (904).
//
// Planechase: one shared planar deck. The face-up plane sits in the active player's command zone and that player is its
// controller (the planar controller, 901.6). The active player may roll the planar die as a special action any time they
// could cast a sorcery (901.9); each extra roll in the same turn costs {1} more. Chaos (1 in 6) makes "whenever chaos
// ensues" abilities trigger; planeswalk (1 in 6) puts the plane on the bottom and turns the next one face up.
//
// Archenemy: one player (the archenemy) has a scheme deck, takes the first turn and starts with more life. At the start of
// their precombat main phase they set the top scheme in motion (904.9). A non-ongoing scheme goes to the bottom once its
// abilities have left the stack; an ongoing scheme stays face up until it is abandoned. If the archenemy loses, every other
// player still in the game wins together.
//
// Plane and scheme cards are kept as card ids in the deck; the face-up one is a real object in a command list so the
// ordinary trigger and static scans find it. A plane or scheme that leaves the command zone stays in `objects` (out of
// every list) so abilities it already triggered can still read it, as with last-known information.
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';
import type { Gen } from './util.js';
import { newObject } from './ops.js';
import { emit } from './events.js';
import { registerTrigger, registerEffect } from './registry.js';
import { validCard, validPlayer } from './triggers/common.js';
import { cardSupport } from './support.js';

export type VariantKind = 'planechase' | 'archenemy';
export interface VariantConfig {
  kind: VariantKind;
  /** Archenemy: the archenemy's seat (default: the first seat). */
  archenemy?: PlayerId;
  /** Card ids for the planar or scheme deck (default: picked at random from the card database). */
  deck?: string[];
}

export interface VariantState {
  kind: VariantKind;
  /** Card ids, top first. */
  deck: string[];
  /** The face-up plane (planechase). */
  plane?: ObjectId;
  /** Planar die rolls this turn (each roll after the first costs {N}). */
  rolls: number;
  rollsTurn: number;
  lastRoll?: 'chaos' | 'planeswalk' | 'blank';
  archenemy?: PlayerId;
  /** Face-up schemes (archenemy). */
  schemes: ObjectId[];
  /** The scheme most recently set in motion (card id). */
  lastScheme?: string;
}

export const PLANAR_DECK_SIZE = 10;
export const SCHEME_DECK_SIZE = 20;

function cardTypesOf(g: G, cardId: string): string[] {
  return g.db.byId.get(cardId)?.faces[0]?.types.cardTypes ?? [];
}
function isOngoing(g: G, o: GameObject): boolean {
  return !!g.def(o)?.faces[0]?.types.supertypes.includes('Ongoing');
}

/** Pick `n` distinct cards of a card type from the database, using the game's RNG (replays stay identical). */
function randomDeck(g: G, type: 'Plane' | 'Scheme', n: number): string[] {
  const pool: string[] = [];
  // only cards the rules engine fully automates, so nobody has to resolve a plane or scheme by hand
  for (const [id, c] of g.db.byId) {
    if (!c.faces[0]?.types.cardTypes.includes(type) || c.faces[0].types.cardTypes.includes('Phenomenon')) continue;
    if (cardSupport(c).level === 'full') pool.push(id);
  }
  pool.sort();
  const out: string[] = [];
  while (out.length < n && pool.length) out.push(pool.splice(g.int(pool.length), 1)[0]);
  return out;
}

/** Game setup (after seats and libraries, before the starting player is announced). Returns the life bonus map. */
export function setupVariant(g: G, v: VariantConfig): void {
  const s = g.s;
  const type = v.kind === 'planechase' ? 'Plane' : 'Scheme';
  let deck = (v.deck ?? []).filter((id) => cardTypesOf(g, id).includes(type));
  if (!deck.length) deck = randomDeck(g, type, v.kind === 'planechase' ? PLANAR_DECK_SIZE : SCHEME_DECK_SIZE);
  else {
    // shuffle the given deck
    for (let i = deck.length - 1; i > 0; i--) { const j = g.int(i + 1); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  }
  s.variant = { kind: v.kind, deck, rolls: 0, rollsTurn: 0, schemes: [] };
  if (v.kind === 'archenemy') {
    const ae = v.archenemy && s.players.some((p) => p.id === v.archenemy) ? v.archenemy : s.players[0].id;
    s.variant.archenemy = ae;
    // 904.5 (adapted for Commander pods): the archenemy goes first and starts with half again as much life
    const p = g.player(ae);
    p.life = Math.round(p.life * 1.5);
    s.startingPlayer = ae;
  }
}

/** 901.5: the starting player turns the top plane face up (no planeswalk trigger). */
export function revealFirstPlane(g: G): void {
  const v = g.s.variant;
  if (!v || v.kind !== 'planechase' || v.plane) return;
  const o = planeUp(g, g.s.startingPlayer);
  if (o) g.log(`The game begins on ${g.nameOf(o)}.`, { kind: 'game' });
}

function planeUp(g: G, controller: PlayerId): GameObject | null {
  const v = g.s.variant!;
  const cardId = v.deck.shift();
  if (!cardId) return null;
  const o = newObject(g, { owner: controller, controller, zone: 'command', cardId, variant: 'plane' });
  g.s.lists[controller].command.push(o.id);
  v.plane = o.id;
  g.touch();
  return o;
}

function detach(g: G, o: GameObject): void {
  for (const p of g.s.seatOrder) {
    const l = g.s.lists[p].command;
    const i = l.indexOf(o.id);
    if (i >= 0) l.splice(i, 1);
  }
}

/** Start of each turn: the active player becomes the planar controller (901.6). */
export function variantTurnStart(g: G): void {
  const s = g.s;
  const v = s.variant;
  if (!v) return;
  v.rolls = 0;
  v.rollsTurn = s.turn;
  if (v.kind !== 'planechase') return;
  const o = v.plane ? s.objects[v.plane] : undefined;
  if (!o || o.zone !== 'command') { v.plane = undefined; planeUp(g, s.activePlayer); return; }
  if (o.controller === s.activePlayer && s.lists[s.activePlayer].command.includes(o.id)) return;
  detach(g, o);
  o.owner = o.controller = o.zoneOwner = s.activePlayer;
  o.ctrlTs = g.ts();
  s.lists[s.activePlayer].command.push(o.id);
  g.touch();
}

/** 701.31: planeswalk. The current plane goes to the bottom of the planar deck and the next one is turned face up. */
export function* planeswalk(g: G, player: PlayerId): Gen<void> {
  const s = g.s;
  const v = s.variant;
  if (!v || v.kind !== 'planechase') { g.log(`${g.pn(player)} would planeswalk, but this game has no planar deck.`); return; }
  const old = v.plane ? s.objects[v.plane] : undefined;
  if (old) {
    emit(g, { type: 'PlaneswalkedFrom', card: old.id, player });
    detach(g, old);
    if (old.cardId) v.deck.push(old.cardId);
    v.plane = undefined;
  }
  const ctrl = g.player(s.activePlayer).status === 'playing' ? s.activePlayer : player;
  const o = planeUp(g, ctrl);
  if (!o) return;
  g.log(`${g.pn(player)} planeswalks${old ? ` from ${g.nameOf(old)}` : ''} to ${g.nameOf(o)}.`, { kind: 'game', player });
  emit(g, { type: 'PlaneswalkedTo', card: o.id, player });
  yield* [];
}

/** Rolling the planar die is a special action for the active player at sorcery speed. */
export function canRollPlanarDie(g: G, player: PlayerId): boolean {
  const s = g.s;
  const v = s.variant;
  return !!v && v.kind === 'planechase' && !!v.plane && s.activePlayer === player && (s.step === 'main1' || s.step === 'main2') && s.stack.length === 0;
}
export function planarDieCost(g: G): number {
  const v = g.s.variant;
  return v && v.rollsTurn === g.s.turn ? v.rolls : 0;
}

/** 901.9: roll the planar die (mana already paid). */
export function* rollPlanarDie(g: G, player: PlayerId): Gen<void> {
  const s = g.s;
  const v = s.variant!;
  if (v.rollsTurn !== s.turn) { v.rollsTurn = s.turn; v.rolls = 0; }
  v.rolls++;
  const face = g.int(6);
  const result = face === 0 ? 'chaos' : face === 1 ? 'planeswalk' : 'blank';
  v.lastRoll = result;
  g.log(`${g.pn(player)} rolls the planar die: ${result === 'chaos' ? 'CHAOS' : result === 'planeswalk' ? 'PLANESWALK' : 'blank'}.`, { kind: 'action', player });
  g.touch();
  emit(g, { type: 'PlanarDice', player, extra: { result } });
  if (result === 'chaos') chaosEnsues(g, player);
  else if (result === 'planeswalk') yield* planeswalk(g, player);
}

export function chaosEnsues(g: G, player: PlayerId): void {
  const v = g.s.variant;
  emit(g, { type: 'ChaosEnsues', player, card: v?.plane });
}

/** 904.9: set the top scheme in motion. */
export function setSchemeInMotion(g: G, player: PlayerId): void {
  const s = g.s;
  const v = s.variant;
  if (!v || v.kind !== 'archenemy' || v.archenemy !== player) return;
  const cardId = v.deck.shift();
  if (!cardId) return;
  const o = newObject(g, { owner: player, controller: player, zone: 'command', cardId, variant: 'scheme' });
  s.lists[player].command.push(o.id);
  v.schemes.push(o.id);
  v.lastScheme = cardId;
  g.log(`${g.pn(player)} sets ${g.nameOf(o)} in motion.`, { kind: 'game', player });
  g.touch();
  emit(g, { type: 'SetInMotion', card: o.id, player });
}

function schemeToBottom(g: G, o: GameObject): void {
  const v = g.s.variant!;
  detach(g, o);
  v.schemes = v.schemes.filter((id) => id !== o.id);
  if (o.cardId) v.deck.push(o.cardId);
  g.touch();
}

/** 701.32: abandon an ongoing scheme. */
export function abandonScheme(g: G, o: GameObject): void {
  const v = g.s.variant;
  if (!v || !v.schemes.includes(o.id)) return;
  schemeToBottom(g, o);
  g.log(`${g.pn(o.controller)} abandons ${g.nameOf(o)}.`, { kind: 'game', player: o.controller });
  emit(g, { type: 'Abandoned', card: o.id, player: o.controller });
}

/** 904.6 state-based action: a face-up non-ongoing scheme whose abilities have all left the stack goes to the bottom. */
export function variantSBA(g: G): boolean {
  const s = g.s;
  const v = s.variant;
  if (!v || v.kind !== 'archenemy') return false;
  let changed = false;
  for (const id of [...v.schemes]) {
    const o = s.objects[id];
    if (!o) { v.schemes = v.schemes.filter((x) => x !== id); changed = true; continue; }
    if (isOngoing(g, o)) continue;
    if (s.stack.some((it) => it.sourceId === id) || s.pending.some((t) => t.source === id)) continue;
    schemeToBottom(g, o);
    changed = true;
  }
  return changed;
}

/** Archenemy team result: when the archenemy is out, everyone still playing wins together. */
export function archenemyDefeated(g: G): PlayerId[] | null {
  const s = g.s;
  const v = s.variant;
  if (!v || v.kind !== 'archenemy' || !v.archenemy) return null;
  if (g.player(v.archenemy).status === 'playing') return null;
  const alive = g.alivePlayers().map((p) => p.id);
  return alive.length ? alive : null;
}

// ------------------------------------------------------------------------------------------------ triggers and effects
registerTrigger('ChaosEnsues', {
  handledParams: [],
  events: ['ChaosEnsues'],
  matches(tc) { return tc.source.variant !== 'plane' || tc.g.s.variant?.plane === tc.source.id; },
});
registerTrigger('PlanarDice', {
  handledParams: ['Result', 'ValidPlayer'],
  events: ['PlanarDice'],
  matches(tc, ev) {
    const want = tc.trig.params.Result;
    if (want && want.toLowerCase() !== String(ev.extra?.result ?? '')) return false;
    if (tc.trig.params.ValidPlayer) return validPlayer(tc, ev, 'ValidPlayer', ev.player);
    return ev.player === tc.controller;
  },
});
registerTrigger('PlaneswalkedTo', {
  handledParams: ['ValidCard'],
  events: ['PlaneswalkedTo'],
  matches(tc, ev) { return validCard(tc, ev); },
});
registerTrigger('PlaneswalkedFrom', {
  handledParams: ['ValidCard'],
  events: ['PlaneswalkedFrom'],
  matches(tc, ev) { return validCard(tc, ev); },
});
registerTrigger('SetInMotion', {
  handledParams: ['ValidCard'],
  events: ['SetInMotion'],
  matches(tc, ev) { return validCard(tc, ev); },
});
registerTrigger('Abandoned', {
  handledParams: ['ValidCard'],
  events: ['Abandoned'],
  matches(tc, ev) { return validCard(tc, ev); },
});

registerEffect('Planeswalk', {
  handledParams: ['Defined'],
  *resolve(ctx) { yield* planeswalk(ctx.g, ctx.controller); },
});
registerEffect('ChaosEnsues', {
  handledParams: ['Defined'],
  *resolve(ctx) { chaosEnsues(ctx.g, ctx.controller); },
});
registerEffect('Abandon', {
  handledParams: ['Defined'],
  *resolve(ctx) {
    const src = ctx.source ? ctx.g.s.objects[ctx.source.id] : undefined;
    if (src) abandonScheme(ctx.g, src);
  },
});
registerEffect('RollPlanarDice', {
  handledParams: ['Defined'],
  *resolve(ctx) { if (ctx.g.s.variant?.kind === 'planechase') yield* rollPlanarDie(ctx.g, ctx.controller); },
});
