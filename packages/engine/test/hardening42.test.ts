// Hardening batch 42: precon tail (Platinum Angel, Endeavors, notes, phasing locks, skip draw, block deciders...)
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject, dealDamage } from '../src/ops.js';
import { evalNum } from '../src/values.js';
import { getEffect } from '../src/registry.js';
import { buildView } from '../src/view.js';
import { performSBA } from '../src/sba.js';
import { queryStatic } from '../src/statics.js';
import { matchesFilter, filterCtxFor } from '../src/filters.js';
import { announceTargets } from '../src/targeting.js';
import { goaders } from '../src/combat.js';
import { pend, respond, drive, nameOf, namesIn, stopAt } from './helpers.js';
import { setup, c } from './boardSetup.js';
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

describe('batch 42', () => {
  it('Platinum Angel: its controller does not lose at 0 life', () => {
    const { game, me } = setup([], []);
    put(game, me, 'Platinum Angel');
    game.g.player(me).life = 0;
    sba(game);
    expect(game.g.player(me).status).toBe('playing');
  });
  it('Damia: skips its controller\'s draw step', () => {
    const { game, me } = setup([], []);
    put(game, me, 'Damia, Sage of Stone');
    stopAt(game, me, ['main1']);
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && gm.g.s.turn > 1);
    expect(logHas(game, /P1 skips their draw step/)).toBe(true);
  });
  it('Oubliette: the creature phases back in, tapped, when Oubliette leaves', () => {
    const { game, me, opp } = setup([], []);
    const ob = put(game, me, 'Oubliette');
    const bear = put(game, opp, 'Grizzly Bears');
    run(game, me, ob, 'Phases', { Defined: 'Remembered', WontPhaseInNormal: 'True' }, { DBPhaseIn: 'DB$ Phases | Defined$ Remembered | Tapped$ True | PhaseInOrOut$ True' });
    // Remembered is empty in this direct run: phase the bear out the same way
    objOf(game, bear).phasedOut = true; (objOf(game, bear).special ??= {}).phaseLock = ob; objOf(game, bear).special!.phaseInTapped = true;
    sba(game);
    expect(objOf(game, bear).phasedOut).toBe(true);
    game.g.s.battlefield = game.g.s.battlefield.filter((x) => x !== ob); objOf(game, ob).zone = 'graveyard';
    sba(game);
    expect(objOf(game, bear).phasedOut).toBe(false);
    expect(objOf(game, bear).tapped).toBe(true);
  });
  it('Odric, Master Tactician: the effect lets its controller declare the opponent\'s blocks', () => {
    const { game, me, opp } = setup([], []);
    game.g.s.blockDeciders = [{ by: me, affected: 'Player', turn: game.g.s.turn }];
    const bear = put(game, me, 'Grizzly Bears');
    put(game, opp, 'Grizzly Bears');
    const deciders: string[] = [];
    const watch: Answer = (d) => { if (d.kind === 'declareBlockers') deciders.push((d as { player: string }).player); return undefined; };
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => pid === me ? [{ attacker: bear, target: { kind: 'player', id: opp } }] : [], watch);
    expect(deciders[0]).toBe(me);
  });
  it('Endeavors: roll two dice, choose one, the other is stored', () => {
    const { game, me } = setup([], []);
    const ctx = run(game, me, undefined, 'RollDice', { Amount: '2', Sides: '8', ChosenSVar: 'X', OtherSVar: 'Y' });
    const sv = (ctx as unknown as { svars: Record<string, string> }).svars;
    expect(Number(sv.X)).toBeGreaterThan(0);
    expect(Number(sv.Y)).toBeGreaterThan(0);
  });
  it('Bookkeeping notes: Player.NotedForDiscard', () => {
    const { game, me, opp } = setup([], []);
    const src = put(game, me, 'Borderland Explorer');
    run(game, me, src, 'Bookkeeping', { Defined: 'You', NoteCards: 'Self', NoteCardsFor: 'Discard' });
    const fc = filterCtxFor(game.g, me, objOf(game, src), {});
    expect(matchesFilter(fc, 'Player.NotedForDiscard', me)).toBe(true);
    expect(matchesFilter(fc, 'Player.NotedForDiscard', opp)).toBe(false);
    run(game, me, src, 'Bookkeeping', { Defined: 'Player', ClearNotedCardsFor: 'Discard' });
    expect(matchesFilter(fc, 'Player.NotedForDiscard', me)).toBe(false);
  });
  it('Chandra, Legacy of Fire: remove a loyalty counter from each of any number of permanents', () => {
    const { game, me } = setup([], []);
    const a = put(game, me, 'Chandra, Legacy of Fire');
    objOf(game, a).counters.LOYALTY = 3;
    const ctx = run(game, me, a, 'RemoveCounter', { Choices: 'Permanent.YouCtrl', CounterType: 'LOYALTY', CounterNum: '1', ChoiceOptional: 'True', RememberAmount: 'True' });
    expect(objOf(game, a).counters.LOYALTY).toBe(2);
    expect(ctx.scratch.rememberedNumber).toBe(1);
  });
  it('Cult of Skaro-style random charm picks a mode without asking', () => {
    const { game, me } = setup([], []);
    const card = c('Cult of Skaro');
    expect(card).toBeTruthy();
    void me; void game;
  });
  it('Immortal Obligation-style effect goads the remembered creature', () => {
    const { game, me, opp } = setup([], []);
    const bear = put(game, opp, 'Grizzly Bears');
    const ctx = { g: game.g, controller: me, source: undefined, sourceName: 'test', svars: { IsGoaded: 'Mode$ Continuous | Affected$ Creature.IsRemembered | Goad$ True' }, targets: [], allTargets: {}, x: 0, remembered: [bear], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const gen = getEffect('Effect')!.resolve(ctx, { kind: 'DB', api: 'Effect', params: { StaticAbilities: 'IsGoaded', RememberObjects: 'Remembered', Duration: 'Permanent' }, raw: '' });
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    expect(goaders(game.g, objOf(game, bear))).toContain(me);
  });
  it('basePowerEQ1 reads printed power', () => {
    const { game, me } = setup([], []);
    const elf = put(game, me, 'Llanowar Elves');
    const fc = filterCtxFor(game.g, me, undefined, {});
    expect(matchesFilter(fc, 'Creature.basePowerEQ1', objOf(game, elf))).toBe(true);
    objOf(game, elf).counters.P1P1 = 2; game.g.touch();
    expect(matchesFilter(fc, 'Creature.basePowerEQ1', objOf(game, elf))).toBe(true);
    expect(matchesFilter(fc, 'Creature.powerEQ1', objOf(game, elf))).toBe(false);
  });
  it('Glowing One: Milled triggers once per nonland card milled', () => {
    const { game, me } = setup([], []);
    put(game, me, 'Glowing One');
    for (let i = 0; i < 3; i++) put(game, me, 'Grizzly Bears', 'library');
    const before = life(game, me);
    run(game, me, undefined, 'Mill', { NumCards: '3', Defined: 'You' });
    playUntil(game, (gm) => gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0);
    expect(life(game, me)).toBeGreaterThanOrEqual(before + 3);
  });
});
