import { chars } from '../src/characteristics.js';
// Hardening batch 188: cards the bot games still handed to the player.
import { emit } from '../src/events.js';
import { createCardObject } from '../src/ops.js';
import { destroyObject } from '../src/ops.js';
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { canTargetPlayer } from '../src/targeting.js';
import { hasProtectionFrom, moveObject, drawCards, removeCounters } from '../src/ops.js';
import { cardSupport } from '../src/support.js';
import { filterCtxFor, matchesFilter } from '../src/filters.js';
import { evalNum, ctxForSource } from '../src/values.js';
import { getEffect } from '../src/registry.js';
import { buildView } from '../src/view.js';
import { performSBA } from '../src/sba.js';
import { queryStatic } from '../src/statics.js';
import { announceTargets } from '../src/targeting.js';
import { emptyPools } from '../src/turn.js';
import { pend, respond, drive, nameOf, namesIn, stopAt } from './helpers.js';
import { setup, c } from './boardSetup.js';
import { mayPlayGrants } from '../src/cast.js';
import { advanceToTurn, combat } from './helpers.js';
import { cleanupEffects } from '../src/priority.js';
const find = (game: GameImpl, name: string, pid?: PlayerId) => game.g.s.battlefield.find((id) => game.g.s.objects[id].cardId === c(name).id && (!pid || game.g.s.objects[id].controller === pid)) as ObjectId;
type Answer = (d: ReturnType<typeof pend>['decision'], gm: GameImpl) => unknown;
function act(game: GameImpl, pick: (a: { type: string; card?: string; label: string }) => boolean, answer?: Answer) {
  const d = pend(game).decision;
  if (d.kind !== 'priority') throw new Error('not priority');
  const a = d.actions.find((x) => pick(x as never));
  if (!a) throw new Error('no such action; have ' + d.actions.map((x) => x.label).join(' | '));
  respond(game, { kind: 'action', actionId: a.id });
  drive(game, (p, gm) => {
    const st = gm.g.s;
    if (p.decision.kind === 'priority' && st.stack.length === 0 && st.pending.length === 0) return 'stop';
    if (p.decision.kind === 'payMana') return { kind: 'payMana', auto: true };
    const r = answer?.(p.decision, gm);
    if (r) return r as never;
    if (p.decision.kind === 'priority') return undefined;
    return botRespond(gm, p.player as PlayerId);
  });
}
const castName = (game: GameImpl, name: string, answer?: Answer) => act(game, (a) => a.type === 'cast' && !!a.card && nameOf(game, a.card as ObjectId) === name, answer);
const activate = (game: GameImpl, id: ObjectId, answer?: Answer) => act(game, (a) => a.type === 'activate' && a.card === id, answer);
const targetIs = (want: { kind: 'object' | 'player'; id: string }): Answer => (d) => {
  if (d.kind !== 'chooseTargets') return undefined;
  const out: Record<string, { kind: 'object' | 'player'; id: string }[]> = {};
  for (const sp of d.specs) out[sp.id] = sp.legal.filter((t) => t.kind === want.kind && t.id === want.id).slice(0, 1);
  return { kind: 'targets', targets: out };
};
const both = (...fs: Answer[]): Answer => (d, gm) => { for (const f of fs) { const r = f(d, gm); if (r) return r; } return undefined; };
const pickOpt = (want: RegExp): Answer => (d) => {
  if (d.kind !== 'chooseOption') return undefined;
  const o = d.options.find((x) => want.test(x.label));
  return o ? { kind: 'options', ids: [o.id] } : undefined;
};
/** Play on (bots answer everything, no attacks unless `attack`) until `stop` says so. */
function playUntil(game: GameImpl, stop: (gm: GameImpl) => boolean, attack?: (gm: GameImpl, pid: PlayerId) => { attacker: ObjectId; target: { kind: 'player'; id: string } }[], answer?: Answer) {
  drive(game, (p, gm) => {
    if (p.decision.kind === 'priority' && stop(gm)) return 'stop';
    const r = answer?.(p.decision, gm);
    if (r) return r as never;
    if (p.decision.kind === 'declareAttackers') return { kind: 'attackers', attacks: attack?.(gm, p.player as PlayerId) ?? [] };
    if (p.decision.kind === 'declareBlockers') return { kind: 'blockers', blocks: [] };
    return botRespond(gm, p.player as PlayerId) as never;
  });
}
import { addMana } from './helpers.js';
import { becomeMonarch } from '../src/ops.js';
import { parseCosts, costCandidates, canPayParts } from '../src/costs.js';
const life = (game: GameImpl, pid: PlayerId) => game.g.player(pid).life;
const named = (game: GameImpl, pid: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === pid && nameOf(game, id as ObjectId) === name);
const ready = (game: GameImpl, id: ObjectId) => { game.g.s.objects[id].sick = false; game.g.touch(); game.refreshPending(); return id; };
const put = (game: GameImpl, pid: PlayerId, name: string, zone: 'battlefield' | 'hand' | 'graveyard' | 'library' = 'battlefield') => { const o = createCardObject(game.g, c(name).id, pid, zone); o.sick = false; o.ctrlTs = 0; game.g.touch(); game.refreshPending(); return o.id as ObjectId; };
const yes: Answer = (d) => d.kind === 'chooseOption' && d.options.some((o) => /^(yes|pay)$/i.test(o.id)) ? { kind: 'options', ids: [d.options.find((o) => /^(yes|pay)$/i.test(o.id))!.id] } : undefined;
/** Attack `opp` with `ids` this turn and play on until my turn ends. */
function attackWith(game: GameImpl, me: PlayerId, opp: PlayerId, ids: ObjectId[], answer?: Answer) {
  let done = false;
  playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => { if (pid !== me || done) return []; done = true; return ids.map((a) => ({ attacker: a, target: { kind: 'player' as const, id: opp } })); }, answer);
}
const actions = (game: GameImpl) => { const d = pend(game).decision; return d.kind === 'priority' ? d.actions : []; };
const logHas = (game: GameImpl, re: RegExp) => game.g.s.log.some((l) => re.test(l.text));

const castFree = (game: GameImpl, me: PlayerId, name: string, answer?: Answer) => { const id = put(game, me, name, 'hand'); void id; addMana(game, me, { W: 3, U: 3, B: 3, R: 3, G: 3, C: 6 }); game.refreshPending(); castName(game, name, answer); };
const tokens = (game: GameImpl, pid: PlayerId) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].isToken && game.g.s.objects[id].controller === pid);
const objOf = (game: GameImpl, id: ObjectId) => game.g.s.objects[id];
const sba = (game: GameImpl) => { const gen = performSBA(game.g); let r = gen.next(); while (!r.done) r = gen.next(undefined as never); };
const run = (game: GameImpl, me: PlayerId, src: ObjectId | undefined, api: string, params: Record<string, string>, svars: Record<string, string> = {}) => {
  const ctx = { g: game.g, controller: me, source: src ? objOf(game, src) : undefined, sourceName: 'test', svars, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
  const gen = getEffect(api)!.resolve(ctx, { kind: 'DB', api, params, raw: '' });
  let r = gen.next();
  while (!r.done) { const d = r.value as { kind: string; from?: string[]; options?: { id: string }[] }; r = gen.next((d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from } : d.kind === 'chooseOption' ? { kind: 'options', ids: [d.options![0].id] } : undefined) as never); }
  return ctx as { remembered: string[]; scratch: Record<string, unknown> };
};

const cnt = (game: GameImpl, id: ObjectId) => game.g.s.objects[id]?.counters?.P1P1 ?? 0;
function castBeast(opts: { board: string[]; yes: boolean }) {
  const { game, me } = setup(['Forest', 'Forest', ...opts.board], ['Beast Mode']);
  for (const n of opts.board) ready(game, find(game, n, me));
  const target = find(game, opts.board[0] ?? 'Forest', me);
  const alt = actions(game).find((a) => a.type === 'cast' && /beast mode/i.test(a.label));
  expect(!!alt).toBe(true);
  respond(game, { kind: 'action', actionId: (alt as { id: string }).id });
  let asked = false;
  drive(game, (p, gm) => {
    const d = p.decision as { kind: string; purpose?: string; prompt?: string; options?: { id: string }[]; from?: string[]; targets?: string[] };
    if (d.kind === 'chooseOption' && /Teamwork/.test(d.prompt ?? '')) { asked = true; return { kind: 'options', ids: [opts.yes ? 'yes' : 'no'] }; }
    if (d.kind === 'chooseCards' && /Tap any number/.test(d.prompt ?? '')) return { kind: 'cards', cards: [d.from![0]] };
    if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
    if (d.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop';
    if (d.kind === 'priority') return undefined;
    return botRespond(gm, p.player as PlayerId);
  });
  return { game, me, target, asked };
}
const settle = (game: GameImpl, answer?: Answer) => playUntil(game, (gm) => gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0, undefined, answer);
const bare = (perms: string[], hand: string[], lib: string[]) => {
  const s = setup(perms, [], []);
  s.game.g.s.lists[s.me].hand = [];
  s.game.g.s.lists[s.me].library = [];
  for (const n of hand) createCardObject(s.game.g, c(n).id, s.me, 'hand');
  for (const n of lib) createCardObject(s.game.g, c(n).id, s.me, 'library');
  s.game.g.touch(); s.game.refreshPending();
  return s;
};
const noManual = (game: GameImpl) => expect(game.g.manualReasons.map((m) => `${m.source}: ${m.why}`)).toEqual([]);


import { dealDamage, addCounters } from '../src/ops.js';
// Batch 235: card types of spells cast this turn (Hurkyl), and piles counted for The Celestial Toymaker
describe('Batch 235: Hurkyl and The Celestial Toymaker', () => {
  it('Hurkyl puts one card of each type you cast into your hand', () => {
    const { game, me } = bare(['Hurkyl, Master Wizard', 'Mountain'], ['Lightning Bolt'], ['Forest', 'Forest', 'Shock', 'Sol Ring', 'Grizzly Bears']);
    game.g.s.turnInfo.cast[me] = [{ id: 'x1' as ObjectId, cardId: 'lightning-bolt', types: ['instant'], cmc: 1, colors: ['R'] }];
    const hurkyl = find(game, 'Hurkyl, Master Wizard', me);
    const before = game.g.s.lists[me].hand.length;
    playUntil(game, (gm) => gm.g.s.step === 'cleanup' || gm.g.s.activePlayer !== me);
    expect(logHas(game, /manually/)).toBe(false);
    expect(game.g.s.lists[me].hand.length).toBe(before + 1);
    expect(game.g.s.lists[me].hand.some((id) => game.g.def(objOf(game, id))?.faces[0]?.name === 'Shock')).toBe(true);
    void hurkyl;
  });
  it('the Toymaker sees each spell or ability that made a pile', () => {
    const { game, me, opp } = bare(['The Celestial Toymaker'], [], ['Forest', 'Shock', 'Sol Ring', 'Grizzly Bears']);
    const toy = ready(game, find(game, 'The Celestial Toymaker', me));
    const life = game.g.player(opp).life;
    attackWith(game, me, opp, [toy]);
    playUntil(game, (gm) => gm.g.s.activePlayer !== me);
    expect(logHas(game, /manually/)).toBe(false);
    // the defending player picked the first pile (all three exiled face down, the bot default): it goes to hand
    expect(game.g.s.lists[me].hand.length + game.g.s.lists[me].exile.length).toBe(3);
    expect(game.g.s.lists[me].hand.length).toBeGreaterThan(0);
    expect(life - game.g.player(opp).life).toBe(2 + 2);
  });
});

describe('Batch 235: counts that left a card to be resolved by hand', () => {
  const ctxOf = (game: GameImpl, me: PlayerId, src: ObjectId, extra: Record<string, unknown> = {}) => ({ g: game.g, controller: me, source: objOf(game, src), sourceName: 'test', svars: {}, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0, ...extra }) as never;
  const move = (game: GameImpl, id: ObjectId, to: 'graveyard' | 'exile' | 'hand') => { const gen = moveObject(game.g, id, to, {}); let r = gen.next(); while (!r.done) r = gen.next(); return r.value!.id as ObjectId; };
  const drain = (gen: Generator<unknown, unknown>) => { while (!gen.next().done); };

  it('zone and board counts', () => {
    const { game, me, opp } = bare(['Grizzly Bears'], ['Forest', 'Shock'], []);
    const bear = find(game, 'Grizzly Bears', me), ctx = ctxOf(game, me, bear);
    expect(evalNum(ctx, 'Count$LastStateBattlefield Creature.YouCtrl+Other/Plus.1')).toBe(1);
    put(game, me, 'Hill Giant');
    expect(evalNum(ctx, 'Count$LastStateBattlefield Creature.YouCtrl+Other/Plus.1')).toBe(2);
    expect(evalNum(ctx, 'Count$NumInAllHands')).toBe(game.g.s.lists[me].hand.length + game.g.s.lists[opp].hand.length);
    move(game, put(game, me, 'Hill Giant'), 'graveyard');
    move(game, put(game, me, 'Runeclaw Bear'), 'graveyard');
    move(game, put(game, me, 'Grizzly Bears'), 'graveyard');
    expect(evalNum(ctx, 'Count$LastStateGraveyard Creature.YouCtrl')).toBe(3);
    // Hill Giant {3}{R}; Runeclaw Bear and Grizzly Bears are both {1}{G}
    expect(evalNum(ctx, 'Count$ExactManaCostGraveyard Card.nonLand+YouOwn')).toBe(2);
    expect(evalNum(ctx, 'Count$ChromaInGrave.Green')).toBe(2);
    expect(evalNum(ctx, 'Count$ChromaSource.Green')).toBe(1);
    expect(evalNum(ctx, 'Count$TotalTurns')).toBeGreaterThan(0);
    expect(evalNum(ctx, 'Count$YourStartingLibrarySize')).toBeGreaterThanOrEqual(0);
  });
  it('life, damage and counter history', () => {
    const { game, me, opp } = bare(['Grizzly Bears', 'Hill Giant'], [], ['Forest', 'Forest', 'Forest']);
    const bear = find(game, 'Grizzly Bears', me), giant = find(game, 'Hill Giant', me), theirs = put(game, opp, 'Craw Wurm');
    const ctx = ctxOf(game, me, bear), their = ctxOf(game, opp, theirs);
    expect(evalNum(ctx, 'Count$NumDamageThisTurn Card.YouCtrl,Emblem.YouCtrl Player,Permanent')).toBe(0);
    drain(dealDamage(game.g, objOf(game, bear), { kind: 'player', id: opp }, 1) as never);
    drain(dealDamage(game.g, objOf(game, giant), { kind: 'object', id: theirs }, 2) as never);
    expect(evalNum(ctx, 'Count$NumDamageThisTurn Card.YouCtrl,Emblem.YouCtrl Player,Permanent')).toBe(2);
    expect(evalNum(ctx, 'Count$NumDamageThisTurn Card.Self Creature.Other')).toBe(0);
    expect(evalNum(ctxOf(game, me, giant), 'Count$NumDamageThisTurn Card.Self Creature.Other')).toBe(1);
    expect(evalNum(their, 'Count$NumDamageThisTurn Creature You')).toBe(1);
    expect(evalNum(ctx, 'PlayerCountRegisteredOpponents$NonCombatDamageDealtThisTurn')).toBe(1);
    expect(evalNum(ctx, 'Count$NonCombatDamageThisTurn Card.Green+YouCtrl Any')).toBe(1);
    expect(evalNum(ctx, 'Count$MaxCombatDamageThisTurn')).toBe(0);
    addCounters(game.g, { kind: 'object', id: bear }, 'OIL', 3, me);
    removeCounters(game.g, { kind: 'object', id: bear }, 'OIL', 2);
    expect(evalNum(ctx, 'Count$CountersRemovedThisTurn OIL Card.YouCtrl+inRealZoneBattlefield')).toBe(2);
  });
  it('last-turn counts carry over one turn', () => {
    const { game, me, opp } = bare(['Grizzly Bears'], [], ['Forest', 'Forest', 'Forest', 'Forest']);
    const bear = find(game, 'Grizzly Bears', me);
    put(game, me, 'Hill Giant');
    game.g.player(me).lifeLost = 4;
    game.g.s.turnInfo.entered.push({ id: 'zz' as ObjectId, owner: me, controller: me, types: ['creature'], from: 'stack', to: 'battlefield', cardId: null });
    drain(dealDamage(game.g, objOf(game, bear), { kind: 'player', id: opp }, 1) as never);
    playUntil(game, (gm) => gm.g.s.activePlayer !== me);
    const ctx = ctxOf(game, me, bear), their = ctxOf(game, opp, bear);
    expect(evalNum(ctx, 'PlayerCountPropertyYou$LifeLostLastTurn')).toBe(4);
    expect(evalNum(their, 'PlayerCountOpponents$LifeLostLastTurn')).toBeGreaterThanOrEqual(4);
    expect(evalNum(ctx, 'Count$LastTurnEntered_Battlefield_Creature.YouCtrl+Other')).toBe(1);
    expect(evalNum(ctx, 'PlayerCountOpponents$HasPropertywasDealtNonCombatDamageLastTurn')).toBe(1);
  });
  it('War Room asks for life equal to your commander colours and draws', () => {
    const { game, me } = bare(['War Room', 'Mountain', 'Mountain', 'Mountain'], [], ['Forest', 'Forest']);
    const room = find(game, 'War Room', me);
    const colors = evalNum(ctxOf(game, me, room), 'Count$ColorsColorIdentity');
    const life = game.g.player(me).life, hand = game.g.s.lists[me].hand.length;
    addMana(game, me, { C: 3 }); game.refreshPending();
    act(game, (x) => x.type === 'activate' && !x.isManaAbility);
    settle(game);
    expect(game.g.s.lists[me].hand.length).toBe(hand + 1);
    expect(life - game.g.player(me).life).toBe(colors);
  });
  it('Omnath, Light from Within and Moraug size creatures from the new counts', () => {
    const { game, me } = bare(['Omnath, Locus of Mana', 'Grizzly Bears'], [], []);
    const omnath = find(game, 'Omnath, Locus of Mana', me), bear = find(game, 'Grizzly Bears', me);
    addMana(game, me, { G: 3 }); game.g.touch();
    expect(chars(game.g, objOf(game, omnath)).power).toBe(4);
    const knight = put(game, me, 'White Knight');
    put(game, me, 'Light from Within');
    // +1/+1 for each white symbol in the creature's own cost: none on the bear, two on White Knight
    expect([chars(game.g, objOf(game, bear)).power, chars(game.g, objOf(game, knight)).power]).toEqual([2, 4]);
    put(game, me, 'Moraug, Fury of Akoum');
    game.g.s.turnInfo.tally = { ...game.g.s.turnInfo.tally, [`atkcount:${bear}`]: 2 }; game.g.touch();
    expect(chars(game.g, objOf(game, bear)).power).toBe(4);
  });
  it('Cemetery Prowler discounts a spell that shares a type with an exiled card', () => {
    const { game, me } = bare(['Cemetery Prowler'], ['Grizzly Bears'], []);
    const prowler = find(game, 'Cemetery Prowler', me);
    const canCast = () => { game.refreshPending(); return actions(game).some((x) => x.type === 'cast'); };
    addMana(game, me, { G: 1 });
    expect(canCast()).toBe(false);
    const gone = move(game, put(game, me, 'Hill Giant'), 'exile');
    objOf(game, prowler).linked = [gone]; game.g.touch();
    expect(canCast()).toBe(true);
  });
});
