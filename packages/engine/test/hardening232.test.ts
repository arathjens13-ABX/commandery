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


// Batch 232: more cards that skipped part of their text.
const sup = (n: string) => cardSupport(c(n)).unsupported;
const script = (game: GameImpl, id: ObjectId, name: string) => chars(game.g, objOf(game, id)).svars[name];
const params = (line: string) => Object.fromEntries(line.split('|').map((x) => x.trim()).map((x) => { const i = x.indexOf('$'); return [x.slice(0, i), x.slice(i + 1).trim()]; }));
const runSvar = (game: GameImpl, me: PlayerId, id: ObjectId, name: string) => { const p = params(script(game, id, name)); const api = p.DB; delete p.DB; delete p.SubAbility; return run(game, me, id, api, p, chars(game.g, objOf(game, id)).svars); };

describe('Batch 232', () => {
  it('are all marked supported', () => {
    for (const n of ['Dyadrine, Synthesis Amalgam', 'Goldberry, River-Daughter', 'All-Out Assault', 'Flying Drone', 'Foul Emissary', "Brago's Representative", 'Elspeth Resplendent', 'Bronze Horse', 'Aura Barbs', 'Commander Liara Portyr', 'Aragorn, Company Leader', 'Frozen Solid']) expect([n, sup(n)]).toEqual([n, []]);
  });
  it('Dyadrine takes a counter from each of two creatures, and from none with only one', () => {
    const { game, me } = bare(['Dyadrine, Synthesis Amalgam', 'Grizzly Bears', 'Runeclaw Bear'], [], []);
    const dy = find(game, 'Dyadrine, Synthesis Amalgam', me), a = find(game, 'Grizzly Bears', me), b = find(game, 'Runeclaw Bear', me);
    objOf(game, a).counters.P1P1 = 2;
    objOf(game, dy).counters.P1P1 = 0;
    runSvar(game, me, dy, 'TrigCounters');
    expect(cnt(game, a)).toBe(2);
    objOf(game, b).counters.P1P1 = 1;
    runSvar(game, me, dy, 'TrigCounters');
    expect([cnt(game, a), cnt(game, b)]).toEqual([1, 0]);
  });
  it('Goldberry cannot move zero counters', () => {
    const { game, me } = bare(['Goldberry, River-Daughter', 'Grizzly Bears'], [], ['Forest', 'Forest']);
    const gb = ready(game, find(game, 'Goldberry, River-Daughter', me)), a = find(game, 'Grizzly Bears', me);
    objOf(game, gb).counters.P1P1 = 2;
    let offered: string[] = [];
    addMana(game, me, { U: 1 }); game.refreshPending();
    act(game, (x) => x.type === 'activate' && x.card === gb && /one or more/i.test(x.label), both(targetIs({ kind: 'object', id: a }), (d) => { if (d.kind === 'chooseOption' && /Move how many/.test(d.prompt)) offered = d.options.map((o) => o.id); return undefined; }));
    expect(offered).toEqual(['1', '2']);
  });
  it('All-Out Assault untaps your creatures when you next attack', () => {
    const { game, me, opp } = bare(['Grizzly Bears'], [], ['Forest', 'Forest']);
    const bear = ready(game, find(game, 'Grizzly Bears', me));
    const as = put(game, me, 'All-Out Assault');
    runSvar(game, me, as, 'DBDelTrig');
    playUntil(game, () => logHas(game, /untap/i) || game.g.s.activePlayer !== me, (_gm, pid) => pid === me && !objOf(game, bear).tapped ? [{ attacker: bear, target: { kind: 'player', id: opp } }] : []);
    playUntil(game, (gm) => gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0);
    expect(objOf(game, bear).tapped).toBe(false);
  });
  it("Brago's Representative votes twice", () => {
    const { game, me } = bare(["Brago's Representative"], [], []);
    const asked: string[] = [];
    const ctx = { g: game.g, controller: me, source: objOf(game, find(game, "Brago's Representative", me)), sourceName: 'vote', svars: { A: 'DB$ Cleanup', B: 'DB$ Cleanup' }, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const gen = getEffect('Vote')!.resolve(ctx, { kind: 'DB', api: 'Vote', params: { Choices: 'A,B' }, raw: '' });
    let r = gen.next();
    while (!r.done) { const d = r.value as { kind: string; player: string; options: { id: string }[] }; asked.push(d.player); r = gen.next({ kind: 'options', ids: [d.options[0].id] } as never); }
    expect(asked.filter((p) => p === me).length).toBe(2);
    expect(asked.filter((p) => p !== me).length).toBe(game.g.s.players.length - 1);
  });
  it('Elspeth gives a +1/+1 counter and the chosen keyword counter', () => {
    const { game, me } = bare(['Elspeth Resplendent', 'Grizzly Bears'], [], []);
    const el = find(game, 'Elspeth Resplendent', me), bear = find(game, 'Grizzly Bears', me);
    objOf(game, el).counters.LOYALTY = 5; game.g.touch(); game.refreshPending();
    act(game, (x) => x.type === 'activate' && x.card === el && /\+1\/\+1/.test(x.label), both(targetIs({ kind: 'object', id: bear }), pickOpt(/lifelink/i)));
    expect(cnt(game, bear)).toBe(1);
    expect(chars(game.g, objOf(game, bear)).keywords.map((k) => k.toLowerCase())).toContain('lifelink');
  });
  it('Bronze Horse shrugs off a spell that targets it only with another creature', () => {
    for (const [others, damage] of [[['Grizzly Bears'], 0], [[], 3]] as const) {
      const { game, me } = bare(['Bronze Horse', ...others], [], []);
      const horse = find(game, 'Bronze Horse', me);
      castFree(game, me, 'Lightning Bolt', targetIs({ kind: 'object', id: horse }));
      expect(objOf(game, horse).damage).toBe(damage);
    }
  });
  it('Aura Barbs: enchantments hit their controllers, Auras hit what they enchant', () => {
    const { game, me, opp } = bare(['Grizzly Bears'], [], []);
    const bear = find(game, 'Grizzly Bears', me);
    const aura = put(game, opp, 'Holy Strength');
    objOf(game, aura).attachedTo = bear; game.g.touch(); game.refreshPending();
    const [mine, theirs] = [life(game, me), life(game, opp)];
    castFree(game, me, 'Aura Barbs');
    expect([mine - life(game, me), theirs - life(game, opp)]).toEqual([0, 2]);
    expect(game.g.s.objects[bear]?.damage ?? 'died').toBe(2);
  });
  it('Liara counts the players being attacked', () => {
    const { game, me, opp } = bare(['Commander Liara Portyr', 'Grizzly Bears'], [], ['Forest', 'Forest', 'Forest']);
    const liara = ready(game, find(game, 'Commander Liara Portyr', me)), bear = ready(game, find(game, 'Grizzly Bears', me));
    attackWith(game, me, opp, [liara, bear]);
    expect(Object.values(game.g.s.objects).filter((o) => o.zone === 'exile' && o.owner === me).length).toBe(1);
  });
  it('Aragorn copies one of each counter to another creature, however many arrived', () => {
    const { game, me } = bare(['Aragorn, Company Leader', 'Grizzly Bears'], [], []);
    const ar = find(game, 'Aragorn, Company Leader', me), bear = find(game, 'Grizzly Bears', me);
    run(game, me, ar, 'PutCounter', { Defined: 'Self', CounterType: 'P1P1', CounterNum: '3' });
    settle(game, targetIs({ kind: 'object', id: bear }));
    expect([cnt(game, ar), cnt(game, bear)]).toEqual([3, 1]);
  });
  it('Flying Drone costs {1}{U} less after another flier arrives', () => {
    const { game, me } = bare(['Flying Drone'], [], ['Forest', 'Forest']);
    const drone = ready(game, find(game, 'Flying Drone', me));
    const can = () => actions(game).some((x) => x.type === 'activate' && x.card === drone);
    expect(can()).toBe(false);
    castFree(game, me, 'Wind Drake');
    emptyPools(game.g); game.refreshPending();
    expect(can()).toBe(true);
  });
  it('Foul Emissary leaves a token when sacrificed for emerge', () => {
    const { game, me } = bare(['Foul Emissary', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island'], ['Wretched Gryff'], ['Forest', 'Forest']);
    const fe = find(game, 'Foul Emissary', me);
    act(game, (x) => x.type === 'cast' && /emerge/i.test(x.label), (d) => d.kind === 'chooseCards' && /Emerge/.test(d.prompt) ? { kind: 'cards', cards: [fe] } : undefined);
    settle(game);
    expect(tokens(game, me).length).toBe(1);
  });
});

describe('Batch 232: moving counters of any or every kind', () => {
  const move = (game: GameImpl, me: PlayerId, from: ObjectId, to: ObjectId, type: string, num?: string) => {
    const ctx = { g: game.g, controller: me, source: objOf(game, from), sourceName: 'move', svars: {}, targets: [{ kind: 'object', id: to }], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const gen = getEffect('MoveCounter')!.resolve(ctx, { kind: 'DB', api: 'MoveCounter', params: { Source: 'Self', CounterType: type, ...(num ? { CounterNum: num } : {}) }, raw: '' });
    let r = gen.next();
    while (!r.done) { const d = r.value as { options: { id: string }[] }; r = gen.next({ kind: 'options', ids: [d.options[d.options.length - 1].id] } as never); }
  };
  const two = () => {
    const { game, me } = bare(['Grizzly Bears', 'Runeclaw Bear'], [], []);
    const a = find(game, 'Grizzly Bears', me), b = find(game, 'Runeclaw Bear', me);
    objOf(game, a).counters = { P1P1: 2, FLYING: 1 };
    return { game, me, a, b };
  };
  it('All moves every kind', () => {
    const { game, me, a, b } = two();
    move(game, me, a, b, 'All', 'All');
    expect([objOf(game, b).counters.P1P1, objOf(game, b).counters.FLYING]).toEqual([2, 1]);
  });
  it('Any with any number asks for each kind', () => {
    const { game, me, a, b } = two();
    move(game, me, a, b, 'Any', 'Any');
    expect([objOf(game, b).counters.P1P1, objOf(game, b).counters.FLYING]).toEqual([2, 1]);
  });
  it('Any with one counter moves one kind', () => {
    const { game, me, a, b } = two();
    move(game, me, a, b, 'Any', '1');
    expect(Object.values(objOf(game, b).counters).reduce((x, y) => x + y, 0)).toBe(1);
  });
  it('EachNotOn skips kinds the destination already has', () => {
    const { game, me, a, b } = two();
    objOf(game, b).counters = { P1P1: 1 };
    move(game, me, a, b, 'EachNotOn', '1');
    expect([objOf(game, b).counters.P1P1, objOf(game, b).counters.FLYING]).toEqual([1, 1]);
  });
});
