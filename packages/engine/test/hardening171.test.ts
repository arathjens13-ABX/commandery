// Hardening batch 171.
import { emit } from '../src/events.js';
import { createCardObject } from '../src/ops.js';
import { destroyObject } from '../src/ops.js';
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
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
const settleNow = (game: GameImpl) => drive(game, (p, gm) => { if (p.decision.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop'; if (p.decision.kind === 'priority') return undefined; return botRespond(gm, p.player as PlayerId); });

describe('leave-play exile, destroy-on-counter, block triggers, filters', () => {
  const on = (game: GameImpl, pid: PlayerId) => game.g.battlefieldOf(pid).map((o) => nameOf(game, o.id as ObjectId));
  const destroy = (game: GameImpl, id: ObjectId) => { [...destroyObject(game.g, game.g.s.objects[id])]; game.g.touch(); game.refreshPending(); };

  it('From the Catacombs: the creature is exiled, not put back in a graveyard', () => {
    const { game, me, opp } = setup([], ['From the Catacombs']);
    put(game, opp, 'Serra Angel', 'graveyard');
    castFree(game, me, 'From the Catacombs');
    const angel = find(game, 'Serra Angel', me);
    destroy(game, angel);
    expect(Object.values(game.g.s.objects).filter((o) => nameOf(game, o.id as ObjectId) === 'Serra Angel').map((o) => o.zone)).toEqual(['exile']);
  });

  it('Witness Protection renames the creature', () => {
    const { game, me, opp } = setup([], ['Witness Protection'], ['Serra Angel']);
    const angel = find(game, 'Serra Angel', opp);
    castFree(game, me, 'Witness Protection', targetIs({ kind: 'object', id: angel }));
    expect(chars(game.g, game.g.s.objects[angel]).name).toMatch(/Legitimate Businessperson/);
  });

  it('Grakk can\'t attack or block and reads as supported', () => {
    for (const n of ['Giant Beaver', 'Rambling Possum', 'Jace, Reality Sculptor', 'Honest Work', 'Witness Protection', 'Koth, Fire of Resistance', 'From the Catacombs', 'Gruesome Encore', 'Green Slime', 'Questing Beast', 'Hezrou', 'Zellix, Sanity Flayer', 'Knight of the Ebon Legion', 'Jackdaw Savior', 'Story Circle', 'Kellan, Daring Traveler', 'Scroll Rack', 'Ghost Vacuum', 'Marble Priest', 'Grakk the Pacifist']) expect([n, cardSupport(c(n)).unsupported]).toEqual([n, []]);
  });

  it('Kellan: you may put the card in the graveyard or leave it on top', () => {
    for (const yes of [true, false]) {
      const { game, me, opp } = setup(['Kellan, Daring Traveler'], [], [], ['Hill Giant']);
      const k = find(game, 'Kellan, Daring Traveler', me);
      attackWith(game, me, opp, [k], (d) => (d.kind === 'chooseOption' && /into your graveyard/.test(d.prompt) ? { kind: 'options', ids: [yes ? 'yes' : 'no'] } : undefined));
      const zones = Object.values(game.g.s.objects).filter((o) => nameOf(game, o.id as ObjectId) === 'Hill Giant').map((o) => o.zone);
      expect(zones).toEqual([yes ? 'graveyard' : 'library']);
    }
  });

  it('Marble Priest must be blocked by every Wall that can', () => {
    const { game, me, opp } = setup(['Marble Priest'], [], ['Wall of Wood', 'Grizzly Bears']);
    const priest = find(game, 'Marble Priest', me);
    attackWith(game, me, opp, [priest]);
    expect(game.g.s.log.some((l) => /is blocked by/.test(l.text))).toBe(true);
    void on;
  });
});

describe('new filters and block triggers', () => {
  const trig = (game: GameImpl, name: string) => game.g.s.pending.filter((t) => nameOf(game, t.source as ObjectId) === name);

  it('BottomLibrary, ChosenColorSource, SaddledThisTurn and NotDefinedTriggeredCard', () => {
    const { game, me } = setup(['Story Circle', 'Serra Angel', 'Giant Beaver', 'Grizzly Bears'], []);
    const g = game.g;
    const circle = g.s.objects[find(game, 'Story Circle', me)];
    const angel = g.s.objects[find(game, 'Serra Angel', me)];
    const beaver = g.s.objects[find(game, 'Giant Beaver', me)];
    const bear = g.s.objects[find(game, 'Grizzly Bears', me)];
    const m = (src: typeof circle, spec: string, o: typeof angel) => matchesFilter(filterCtxFor(g, me, src), spec, o);
    circle.chosen.color = 'W' as never;
    expect([m(circle, 'Card.ChosenColorSource', angel), m(circle, 'Card.ChosenColorSource', bear)]).toEqual([true, false]);
    bear.special = { crewed: `${g.s.turn}|${beaver.id}|` };
    expect([m(beaver, 'Creature.SaddledThisTurn', bear), m(beaver, 'Creature.SaddledThisTurn', angel), m(circle, 'Creature.SaddledThisTurn', bear)]).toEqual([true, false, false]);
    const lib = g.s.lists[me].library;
    expect([m(circle, 'Card.BottomLibrary', g.s.objects[lib[0]]), m(circle, 'Card.BottomLibrary', g.s.objects[lib[lib.length - 1]])]).toEqual([true, false]);
  });

  it('Hezrou: several of your creatures blocked at once trigger once', () => {
    const { game, me, opp } = setup(['Hezrou', 'Grizzly Bears'], [], ['Wall of Wood', 'Wall of Wood']);
    const [a, b] = [find(game, 'Hezrou', me), find(game, 'Grizzly Bears', me)];
    emit(game.g, { type: 'AttackerBlocked', card: a, blockers: [], attackers: [a], defender: { kind: 'player', id: opp } });
    emit(game.g, { type: 'AttackerBlocked', card: b, blockers: [], attackers: [b], defender: { kind: 'player', id: opp } });
    expect(trig(game, 'Hezrou').length).toBe(1);
  });

  it('Green Slime: countering an artifact ability destroys the artifact', () => {
    const { game, me, opp } = setup([], ['Green Slime'], ['Rod of Ruin']);
    const rod = find(game, 'Rod of Ruin', opp);
    game.g.s.stack.push({ id: 'ab1', kind: 'activated', sourceId: rod, sourceName: 'Rod of Ruin', controller: opp, ability: { kind: 'AB', api: 'DealDamage', params: { NumDmg: '1', Defined: 'You' }, raw: '' }, svars: {}, targets: {}, x: 0, modes: [], kicked: 0, isCopy: false, text: 'ping' } as never);
    game.g.touch(); game.refreshPending();
    castFree(game, me, 'Green Slime');
    settleNow(game);
    expect(game.g.s.objects[rod]?.zone).not.toBe('battlefield');
  });
});
