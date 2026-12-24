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


// Batch 233: banding (702.22).
const sup = (n: string) => cardSupport(c(n)).unsupported;
/** My turn: attack with `ids`, answering the band prompt with `band` and damage prompts with `deal`; stops after combat damage. */
function swing(game: GameImpl, me: PlayerId, opp: PlayerId, ids: ObjectId[], opts: { band?: ObjectId[]; blocks?: [ObjectId, ObjectId][]; deal?: (targets: ObjectId[], total: number) => [ObjectId, number][] }) {
  const asked: { kind: string; player: string; from?: string[] }[] = [];
  let done = false;
  drive(game, (p, gm) => {
    const d = p.decision;
    if (gm.g.s.activePlayer !== me) return 'stop';
    if (done && d.kind === 'priority' && gm.g.s.turnInfo.combatDamageDealtBy.length && gm.g.s.stack.length === 0) return 'stop';
    if (d.kind === 'declareAttackers') { done = true; return { kind: 'attackers', attacks: ids.map((a) => ({ attacker: a, target: { kind: 'player' as const, id: opp } })) }; }
    if (d.kind === 'chooseCards' && /^Banding:/.test(d.prompt)) { asked.push({ kind: 'band', player: d.player, from: d.from }); return { kind: 'cards', cards: opts.band ?? [] }; }
    if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks: (opts.blocks ?? []).map(([blocker, attacker]) => ({ blocker, attacker })) };
    if (d.kind === 'distribute') {
      asked.push({ kind: 'distribute', player: d.player });
      const ts = d.targets.map((t) => t.ref.id as ObjectId);
      if (opts.deal) return { kind: 'distribute', amounts: opts.deal(ts, d.total).map(([id, amount]) => ({ ref: { kind: 'object' as const, id }, amount })) };
    }
    return botRespond(gm, p.player as PlayerId) as never;
  });
  return asked;
}
const table = (mine: string[], theirs: string[]) => {
  const { game, me, opp } = bare(mine, [], ['Forest', 'Forest', 'Forest']);
  const a = mine.map((n) => ready(game, find(game, n, me)));
  const b = theirs.map((n) => put(game, opp, n));
  return { game, me, opp, a, b };
};
const onField = (game: GameImpl, id: ObjectId) => game.g.s.battlefield.includes(id);

describe('Batch 233: banding', () => {
  it('cards with "bands with other" or granted banding are marked supported', () => {
    for (const n of ['Helm of Chatzuk', 'Fortified Area', "Adventurers' Guildhouse", 'Master of the Hunt', 'Benalish Hero', 'Mesa Pegasus', 'Camel', 'Icatian Skirmishers']) expect([n, sup(n)]).toEqual([n, []]);
  });
  it('a blocker of one creature in a band blocks the whole band, and the attacker assigns its damage', () => {
    const { game, me, opp, a: [hero, bear], b: [giant] } = table(['Benalish Hero', 'Grizzly Bears'], ['Hill Giant']);
    const asked = swing(game, me, opp, [hero, bear], { band: [bear], blocks: [[giant, bear]], deal: (ts, total) => [[ts.includes(hero) ? hero : ts[0], total]] });
    expect(asked[0]).toEqual({ kind: 'band', player: me, from: [bear] });
    expect(logHas(game, /attack in a band/)).toBe(true);
    // the Giant's 3 damage was assigned by me, all on the Hero; the Bears live, and the Giant takes 3 and dies
    expect(asked.filter((x) => x.kind === 'distribute').map((x) => x.player)).toContain(me);
    expect([onField(game, hero), onField(game, bear), onField(game, giant)]).toEqual([false, true, false]);
    expect(life(game, opp)).toBe(40);
  });
  it('without forming the band the other creature gets through', () => {
    const { game, me, opp, a: [hero, bear], b: [giant] } = table(['Benalish Hero', 'Grizzly Bears'], ['Hill Giant']);
    swing(game, me, opp, [hero, bear], { band: [], blocks: [[giant, hero]] });
    expect(life(game, opp)).toBe(38);
  });
  it('a band takes at most one creature without banding', () => {
    const { game, me, opp, a: [hero, bear, other] } = table(['Benalish Hero', 'Grizzly Bears', 'Runeclaw Bear'], []);
    swing(game, me, opp, [hero, bear, other], { band: [bear, other] });
    const line = game.g.s.log.find((l) => /attack in a band/.test(l.text))!.text;
    expect([line.includes(`[[${hero}]]`), line.includes(`[[${bear}]]`), line.includes(`[[${other}]]`)]).toEqual([true, true, false]);
  });
  it('a blocker with banding lets the defending player assign the damage', () => {
    const { game, me, opp, a: [giant], b: [hero, bear] } = table(['Hill Giant'], ['Benalish Hero', 'Grizzly Bears']);
    const asked = swing(game, me, opp, [giant], { blocks: [[hero, giant], [bear, giant]], deal: (_ts, total) => [[hero, total]] });
    expect(asked.filter((x) => x.kind === 'distribute').map((x) => x.player)).toEqual([opp]);
    expect([onField(game, hero), onField(game, bear)]).toEqual([false, true]);
  });
  it('a bot defender with banding keeps the damage on one creature', () => {
    const { game, me, opp, a: [giant], b: [hero, bear] } = table(['Hill Giant'], ['Benalish Hero', 'Grizzly Bears']);
    swing(game, me, opp, [giant], { blocks: [[hero, giant], [bear, giant]] });
    expect([onField(game, hero), onField(game, bear)].filter(Boolean).length).toBe(1);
  });
  it('bands with other legendary creatures lets two legends band, one of them without it', () => {
    const { game, me, opp } = table(["Adventurers' Guildhouse", 'Jerrard of the Closed Fist', 'Barktooth Warbeard'], []);
    const jerrard = find(game, 'Jerrard of the Closed Fist', me), bark = find(game, 'Barktooth Warbeard', me);
    const asked = swing(game, me, opp, [jerrard, bark], { band: [bark] });
    expect(asked.filter((x) => x.kind === 'band').length).toBe(1);
    expect(logHas(game, /attack in a band/)).toBe(true);
  });
  it('two legends with no "bands with other" are not asked', () => {
    const { game, me, opp, a: [j, b] } = table(['Jerrard of the Closed Fist', 'Barktooth Warbeard'], []);
    expect(swing(game, me, opp, [j, b], {}).length).toBe(0);
  });
  it('two Wolves of the Hunt band with each other', () => {
    const { game, me, opp } = bare(['Master of the Hunt'], [], ['Forest', 'Forest']);
    const master = ready(game, find(game, 'Master of the Hunt', me));
    for (let i = 0; i < 2; i++) run(game, me, master, 'Token', { TokenScript: 'wolves_of_the_hunt', TokenOwner: 'You' });
    const wolves = tokens(game, me).map((id) => { game.g.s.objects[id].ctrlTs = 0; return ready(game, id as ObjectId); });
    expect(wolves.length).toBe(2);
    const asked = swing(game, me, opp, wolves, { band: [wolves[1]] });
    expect(asked.filter((x) => x.kind === 'band').length).toBe(1);
    expect(logHas(game, /attack in a band/)).toBe(true);
  });
});

describe('Batch 233: cards that read the band, deck limits, Vesuvan Shapeshifter', () => {
  it('are marked supported', () => {
    for (const n of ["Urza's Engine", 'Wall of Caltrops', 'Nazgûl', 'Seven Dwarves', 'Vesuvan Shapeshifter']) expect([n, sup(n)]).toEqual([n, []]);
  });
  it("Urza's Engine gives trample to the creatures banded with it, not to others", () => {
    const { game, me, opp, a: [engine, bear, other] } = table(["Urza's Engine", 'Grizzly Bears', 'Runeclaw Bear'], []);
    const g = game.g;
    const t = { kind: 'player' as const, id: opp };
    g.s.combat = { attackers: [engine, bear, other].map((id) => ({ id, target: t, defender: opp, blockedBy: [], blocked: false, ...(id === other ? {} : { band: 1 }) })), attackersDeclared: true, blockersDeclared: false, blocks: {}, dealtFirstStrike: [] };
    const fc = filterCtxFor(g, me, objOf(game, engine));
    expect([engine, bear, other].map((id) => matchesFilter(fc, 'Creature.attackersBandedWith', objOf(game, id)))).toEqual([false, true, false]);
  });
  it('blockers of the same attacker share a blocking assignment', () => {
    const { game, me, opp, a: [giant], b: [wall, bear, spare] } = table(['Hill Giant'], ['Wall of Caltrops', 'Grizzly Bears', 'Runeclaw Bear']);
    game.g.s.combat = { attackers: [], attackersDeclared: true, blockersDeclared: true, blocks: { [wall]: [giant], [bear]: [giant] }, dealtFirstStrike: [] };
    const fc = filterCtxFor(game.g, opp, objOf(game, wall));
    expect([bear, spare].map((id) => matchesFilter(fc, 'Creature.sharesBlockingAssignmentWith', objOf(game, id)))).toEqual([true, false]);
  });
  it('Tolaria takes banding and "bands with other" away', () => {
    const { game, me, a: [wolf] } = table(['Benalish Hero'], []);
    put(game, me, "Adventurers' Guildhouse");
    run(game, me, wolf, 'Debuff', { Defined: 'Self', Keywords: 'Banding & Bands with other' });
    expect(chars(game.g, objOf(game, wolf)).keywords.filter((k) => /band/i.test(k))).toEqual([]);
  });
  it('Vesuvan Shapeshifter copies a creature as it is turned face up and can turn face down again', () => {
    const { game, me } = bare(['Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Hill Giant'], ['Vesuvan Shapeshifter'], ['Island', 'Island', 'Island', 'Island']);
    const giant = find(game, 'Hill Giant', me);
    const answer: Answer = (d) => d.kind === 'chooseCards' && d.from.includes(giant) ? { kind: 'cards', cards: [giant] } : d.kind === 'chooseOption' && d.options.some((o) => o.id === 'yes') ? { kind: 'options', ids: ['yes'] } : undefined;
    act(game, (x) => x.type === 'cast' && /face-down/i.test(x.label), answer);
    const ves = game.g.s.battlefield.find((id) => objOf(game, id as ObjectId).faceDown) as ObjectId;
    expect(!!ves).toBe(true);
    act(game, (x) => x.type === 'special', answer);
    expect(chars(game.g, objOf(game, ves)).name).toBe('Hill Giant');
    playUntil(game, (gm) => !!objOf(game, ves).faceDown || gm.g.s.turn > 4, undefined, answer);
    expect(objOf(game, ves).faceDown).toBeTruthy();
    expect(chars(game.g, objOf(game, ves)).name).not.toBe('Hill Giant');
  });
});
