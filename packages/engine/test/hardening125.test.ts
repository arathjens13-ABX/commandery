// Batch 125: "who / which card" words and counts the nightly bot games found missing
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { canTargetPlayer } from '../src/targeting.js';
import { hasProtectionFrom, moveObject, drawCards, removeCounters } from '../src/ops.js';
import { createCardObject, dealDamage, loseLife, tapObject, destroyObject } from '../src/ops.js';
import { evalNum, ctxForSource } from '../src/values.js';
import { getEffect } from '../src/registry.js';
import { buildView } from '../src/view.js';
import { performSBA } from '../src/sba.js';
import { queryStatic } from '../src/statics.js';
import { matchesFilter, filterCtxFor } from '../src/filters.js';
import { announceTargets } from '../src/targeting.js';
import { emptyPools } from '../src/turn.js';
import { goaders, canBlock } from '../src/combat.js';
import { pend, respond, drive, nameOf, namesIn, stopAt } from './helpers.js';
import { setup, c } from './boardSetup.js';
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
import { canActivate, activatedAbilities } from '../src/cast.js';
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
const dump = (game: GameImpl, n = 20) => require('fs').writeFileSync('/tmp/ur-dbg.txt', JSON.stringify(game.g.s.log.slice(-n).map((l) => l.text), null, 1));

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
const tapObjectDirect = (game: GameImpl, id: ObjectId, untapFirst: boolean, attacker = false) => { const o = objOf(game, id); if (untapFirst || o.tapped) o.tapped = false; tapObject(game.g, o, true, { attacker }); game.g.touch(); game.refreshPending(); };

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
const settleNow = (game: GameImpl) => drive(game, (p, gm) => { if (p.decision.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop'; if (p.decision.kind === 'priority') return undefined; return botRespond(gm, p.player as PlayerId); });
import { resolveDefined } from '../src/defined.js';
import { emit } from '../src/events.js';

const ctxOf = (game: GameImpl, me: PlayerId, src?: ObjectId, over: Record<string, unknown> = {}) => ({ g: game.g, controller: me, source: src ? objOf(game, src) : undefined, sourceName: 'test', svars: {}, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0, strict: true, ...over }) as never;
const names = (game: GameImpl, r: { objects: { id: string }[] }) => r.objects.map((o) => nameOf(game, o.id as ObjectId)).sort();

describe('card words', () => {
  it('a bare card type narrows the battlefield, and "Player.controlsX,controlsY" takes each player once', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Sol Ring'], [], ['Glorious Anthem', 'Sol Ring']);
    expect(names(game, resolveDefined(ctxOf(game, me), 'Creature'))).toEqual(['Grizzly Bears']);
    expect(resolveDefined(ctxOf(game, me), 'Player.controlsEnchantment,controlsArtifact').players.sort()).toEqual([me, opp].sort());
  });
  it('the trigger words: target controller, card opponents, the other players', () => {
    const { game, me, opp } = setup(['Grizzly Bears'], [], ['Runeclaw Bear']);
    const theirs = find(game, 'Runeclaw Bear', opp);
    const ev = { type: 'x', card: theirs, target: { kind: 'object', id: theirs } };
    expect(resolveDefined(ctxOf(game, me, undefined, { event: ev }), 'TriggeredTargetController').players).toEqual([opp]);
    expect(resolveDefined(ctxOf(game, me, undefined, { event: ev }), 'TriggeredCardOpponent').players).toEqual([me]);
    expect(resolveDefined(ctxOf(game, me, undefined, { event: ev }), 'NonTriggeredCardController').players).toEqual([me]);
  });
});

describe('Kira: counter the spell or ability that targeted it', () => {
  it('counters the first spell that targets your creature', () => {
    const { game, me } = setup(['Kira, Great Glass-Spinner', 'Grizzly Bears'], []);
    const bears = find(game, 'Grizzly Bears', me);
    castFree(game, me, 'Giant Growth', targetIs({ kind: 'object', id: bears }));
    settleNow(game);
    expect(chars(game.g, objOf(game, bears)).power).toBe(2);
    expect(game.g.s.lists[me].graveyard.some((id) => nameOf(game, id as ObjectId) === 'Giant Growth')).toBe(true);
  });
});

describe("Glen Elendra's Answer: everything your opponents have on the stack", () => {
  it('counters opposing spells and abilities only, and makes one Faerie for each', () => {
    const { game, me, opp } = setup([], []);
    const mine = put(game, me, 'Sol Ring');
    for (const [id, controller, kind] of [['a1', opp, 'activated'], ['t1', opp, 'triggered'], ['a2', me, 'activated']] as const) game.g.s.stack.push({ id, kind, sourceId: mine, sourceName: id, controller, ability: { kind: 'AB', api: 'Draw', params: {}, raw: '' }, svars: {}, targets: {}, x: 0, modes: [], kicked: 0, isCopy: false, text: '' } as never);
    const ctx = run(game, me, undefined, 'Counter', { Defined: 'ValidStack Spell.OppCtrl,Activated.OppCtrl,Triggered.OppCtrl', RememberCounteredSA: 'True' });
    expect(game.g.s.stack.map((i) => i.id)).toEqual(['a2']);
    expect(ctx.remembered).toEqual(['a1', 't1']);
  });
});

describe('counts from this turn', () => {
  const n = (game: GameImpl, me: PlayerId, expr: string, src?: ObjectId) => evalNum(ctxOf(game, me, src), expr);
  it('scries, counters you put, damage taken, damage dealt to opponents', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Sol Ring'], [], ['Runeclaw Bear']);
    const bears = find(game, 'Grizzly Bears', me), ring = find(game, 'Sol Ring', me), theirs = find(game, 'Runeclaw Bear', opp);
    emit(game.g, { type: 'Scry', player: me, amount: 1 });
    expect(n(game, me, 'Count$YouScryThisTurn')).toBe(1);
    run(game, me, bears, 'PutCounter', { Defined: 'Self', CounterType: 'P1P1', CounterNum: '2' });
    expect(n(game, me, 'Count$CountersAddedThisTurn P1P1 You Creature.YouCtrl')).toBe(2);
    expect(n(game, opp, 'Count$CountersAddedThisTurn P1P1 You Creature.YouCtrl')).toBe(0);
    const hurt = dealDamage(game.g, objOf(game, ring), { kind: 'player', id: opp }, 3);
    while (!hurt.next().done);
    expect(n(game, opp, 'Count$DamageThisTurn Artifact You')).toBe(3);
    expect(n(game, me, 'PlayerCountOpponents$DamageToOppsThisTurn')).toBe(0);
    expect(evalNum(ctxOf(game, me, undefined, { event: { type: 'x', player: me } }), 'TriggeredPlayer$DamageToOppsThisTurn')).toBe(3);
    const bite = dealDamage(game.g, objOf(game, ring), { kind: 'object', id: theirs }, 1);
    while (!bite.next().done);
    expect(evalNum(ctxOf(game, me, undefined, { targets: [{ kind: 'object', id: theirs }] }), 'Targeted$TotalDamageReceivedThisTurn')).toBe(1);
  });
  it('descended, spells this game, poison, mana in pool, abilities, colors, base power', () => {
    const { game, me, opp } = setup(['Serra Angel', 'Grizzly Bears'], []);
    expect(n(game, me, 'Count$AbilityYouCtrl Flying,Vigilance,Trample')).toBe(2);
    expect(n(game, me, 'Count$YouDescendedThisTurn')).toBe(0);
    run(game, me, find(game, 'Grizzly Bears', me), 'Destroy', { Defined: 'Self' });
    expect(n(game, me, 'Count$YouDescendedThisTurn')).toBe(1);
    game.g.player(opp).poison = 4;
    expect(n(game, me, 'Count$TotalOppPoisonCounters')).toBe(4);
    addMana(game, me, { G: 2, C: 1 });
    expect(n(game, me, 'Count$ManaPool:All')).toBe(3);
    const angel = find(game, 'Serra Angel', me);
    expect(n(game, me, 'Count$CardNumColors', angel)).toBe(1);
    expect(n(game, me, 'Count$CardBasePower', angel)).toBe(4);
    castFree(game, me, 'Giant Growth', targetIs({ kind: 'object', id: angel }));
    settleNow(game);
    expect(n(game, me, 'Count$YouCastThisGame')).toBe(1);
  });
  it('a Dragon on the battlefield or in hand counts as present', () => {
    for (const [board, hand, want] of [[[], [], 0], [['Shivan Dragon'], [], 1], [[], ['Shivan Dragon'], 1]] as const) {
      const { game, me } = setup([...board], [...hand]);
      expect(n(game, me, 'Count$Presence_Dragon.1.0')).toBe(want);
    }
  });
});

describe('coin flips counted before acting (Yusri)', () => {
  it('runs the win half once with the wins and the lose half once with the losses', () => {
    for (let k = 0; k < 4; k++) {
      const { game, me } = setup([], []);
      const before = life(game, me), hand = game.g.s.lists[me].hand.length;
      for (let i = 0; i < k; i++) game.g.coin();
      run(game, me, undefined, 'FlipCoin', { Amount: '4', RememberNumber: 'Wins', WinSubAbility: 'W', LoseSubAbility: 'L' }, { W: 'DB$ Draw | NumCards$ Wins', L: 'DB$ LoseLife | Defined$ You | LifeAmount$ Losses' });
      const wins = game.g.s.lists[me].hand.length - hand;
      expect(before - life(game, me)).toBe(4 - wins);
    }
  });
});
