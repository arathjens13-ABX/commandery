import { tapObject } from '../src/ops.js';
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


// Batch 240: a set of single cards
const supported = ['Azor, the Lawbringer', "Sphinx's Decree", 'Airtight Alibi', 'Ancient Adamantoise', 'Archery Training', 'Battlefield Thaumaturge', "Amzu, Swarm's Hunger", 'Arcee, Sharpshooter', "Ashling's Prerogative", 'Drana and Linvala', 'Scheming Fence', 'Quistis Trepe', 'Tinybones, the Pickpocket', 'Aegis of the Legion', 'Agent Maria Hill', 'Arcanum Wings', 'Arwen, Mortal Queen'];
describe('Batch 240: cards are supported', () => {
  it.each(supported)('%s', (n) => { expect(cardSupport(c(n)).unsupported).toEqual([]); });
});

describe('Batch 240: behaviour', () => {
  const hand = (game: GameImpl, pid: PlayerId) => game.g.s.lists[pid].hand.map((id) => game.g.def(game.g.s.objects[id])!.name);
  it("Sphinx's Decree stops instants and sorceries during the opponent's next turn only", () => {
    const { game, me, opp } = bare(['Island', 'Plains'], ["Sphinx's Decree"], ['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest']);
    put(game, opp, 'Island'); put(game, opp, 'Lightning Bolt', 'hand'); put(game, opp, 'Mountain');
    addMana(game, me, { W: 1, C: 1 }); game.refreshPending();
    act(game, (x) => x.type === 'cast');
    settle(game);
    const banned = () => queryStatic(game.g, 'CantBeCast', objOf(game, game.g.s.lists[opp].hand.find((id) => game.g.def(game.g.s.objects[id])!.name === 'Lightning Bolt')!), { player: opp });
    expect(hand(game, opp)).toContain('Lightning Bolt');
    expect(banned()).toBe(false);
    advanceToTurn(game, game.g.s.turn + 1);
    expect([game.g.s.activePlayer, banned()]).toEqual([opp, true]);
    advanceToTurn(game, game.g.s.turn + 1);
    expect(banned()).toBe(false);
  });
  it('Ancient Adamantoise keeps its damage through cleanup', () => {
    const { game, me } = bare(['Ancient Adamantoise', 'Hill Giant'], [], ['Forest', 'Forest', 'Forest', 'Forest']);
    const t = find(game, 'Ancient Adamantoise', me), h = find(game, 'Hill Giant', me);
    objOf(game, t).damage = 5; objOf(game, h).damage = 2;
    advanceToTurn(game, game.g.s.turn + 1);
    expect([objOf(game, t).damage, objOf(game, h).damage]).toEqual([5, 0]);
  });
  it("Airtight Alibi: the creature can't become suspected", () => {
    const { game, me } = bare(['Hill Giant', 'Grizzly Bears'], ['Airtight Alibi'], ['Forest']);
    const h = find(game, 'Hill Giant', me), b = find(game, 'Grizzly Bears', me);
    addMana(game, me, { G: 1, C: 2 }); game.refreshPending();
    act(game, (x) => x.type === 'cast', targetIs({ kind: 'object', id: h }));
    settle(game);
    for (const id of [h, b]) run(game, me, id, 'AlterAttribute', { Attributes: 'Suspected', Defined: 'Self' }, {});
    expect([!!objOf(game, h).special?.suspected, !!objOf(game, b).special?.suspected]).toEqual([false, true]);
  });
  it('Arcanum Wings swaps with an Aura in hand', () => {
    const { game, me } = bare(['Hill Giant', 'Island', 'Island', 'Island'], ['Arcanum Wings', 'Holy Strength'], ['Forest']);
    const h = find(game, 'Hill Giant', me);
    addMana(game, me, { U: 1, C: 1 }); game.refreshPending();
    act(game, (x) => x.type === 'cast' && /Wings/.test(x.label), targetIs({ kind: 'object', id: h }));
    settle(game);
    addMana(game, me, { U: 1, C: 2 }); game.refreshPending();
    act(game, (x) => x.type === 'activate' && /Aura swap/i.test(x.label));
    settle(game);
    const on = game.g.battlefieldOf(me).filter((o) => o.attachedTo === h).map((o) => game.g.def(o)!.name);
    expect(on).toEqual(['Holy Strength']);
    expect(hand(game, me)).toEqual(['Arcanum Wings']);
  });
  it('Aegis of the Legion: a shield counter on the creature its wielder mentors', () => {
    const { game, me, opp } = bare(['Aegis of the Legion', 'Hill Giant', 'Grizzly Bears', 'Plains', 'Plains', 'Plains'], [], ['Forest', 'Forest']);
    const g = find(game, 'Hill Giant', me), b = find(game, 'Grizzly Bears', me), a = find(game, 'Aegis of the Legion', me);
    objOf(game, a).attachedTo = g; game.g.touch(); game.refreshPending();
    ready(game, g); ready(game, b);
    attackWith(game, me, opp, [g, b]);
    expect(objOf(game, b).counters).toMatchObject({ P1P1: 1, SHIELD: 1 });
  });
  it('Agent Maria Hill grows when tapped for teamwork, not when tapped another way', () => {
    const { game, me } = bare(['Agent Maria Hill'], [], ['Forest', 'Forest']);
    const m = find(game, 'Agent Maria Hill', me);
    tapObject(game.g, objOf(game, m), true);
    game.refreshPending(); settle(game);
    expect(objOf(game, m).counters.P1P1 ?? 0).toBe(0);
    tapObject(game.g, objOf(game, m), false);
    tapObject(game.g, objOf(game, m), true, { teamwork: true });
    act(game, (x) => x.type === 'pass'); settle(game);
    expect(objOf(game, m).counters.P1P1).toBe(1);
  });
  it('Archery Training: the damage is the arrow counters on the Training', () => {
    const { game, me, opp } = bare(['Serra Angel', 'Archery Training', 'Forest'], ['Giant Growth'], ['Forest', 'Forest']);
    const h = find(game, 'Serra Angel', me), t = find(game, 'Archery Training', me);
    objOf(game, t).attachedTo = h; objOf(game, t).counters.ARROW = 2; game.g.touch(); game.refreshPending();
    ready(game, h);
    // a combat with the Angel attacking
    game.g.s.combat = { attackers: [{ id: h, target: { kind: 'player', id: opp }, defender: opp, blockedBy: [], blocked: false }], attackersDeclared: true, blockersDeclared: false, blocks: {}, dealtFirstStrike: [] };
    game.g.touch(); game.refreshPending();
    act(game, (x) => x.type === 'activate' && x.card === h, targetIs({ kind: 'object', id: h }));
    playUntil(game, (gm) => gm.g.s.stack.length === 0);
    expect(objOf(game, h).damage).toBe(2);
  });
  it('Arwen gives indestructible and counters to herself and another creature', () => {
    const { game, me } = bare(['Arwen, Mortal Queen', 'Hill Giant', 'Forest'], [], ['Forest']);
    const a = find(game, 'Arwen, Mortal Queen', me), h = find(game, 'Hill Giant', me);
    objOf(game, a).counters.Indestructible = 1; objOf(game, a).counters.INDESTRUCTIBLE = 1; game.g.touch(); game.refreshPending();
    addMana(game, me, { C: 1 }); game.refreshPending();
    act(game, (x) => x.type === 'activate' && x.card === a, targetIs({ kind: 'object', id: h }));
    settle(game);
    for (const id of [a, h]) expect(objOf(game, id).counters).toMatchObject({ P1P1: 1, LIFELINK: 1 });
  });
});

describe('Batch 240: more behaviour', () => {
  const activations = (game: GameImpl, id: ObjectId) => actions(game).filter((x) => x.type === 'activate' && x.card === id).map((x) => x.label);
  it("Ashling's Prerogative: the chosen quality gets haste, the other enters tapped", () => {
    const { game, me } = bare(["Ashling's Prerogative"], [], ['Forest']);
    objOf(game, find(game, "Ashling's Prerogative", me)).special = { evenOdd: 'Even' };
    game.g.touch(); game.refreshPending();
    const even = put(game, me, 'Grizzly Bears', 'hand'), odd = put(game, me, 'Craw Wurm', 'hand'), three = put(game, me, 'Gray Ogre', 'hand');
    const enter = (id: ObjectId) => { const gen = moveObject(game.g, id, 'battlefield'); let r = gen.next(); while (!r.done) r = gen.next(undefined as never); return r.value!; };
    const a = enter(even), b = enter(three);
    void odd;
    expect([a.tapped, chars(game.g, a).keywords.includes('Haste')]).toEqual([false, true]);
    expect([b.tapped, chars(game.g, b).keywords.includes('Haste')]).toEqual([true, false]);
  });
  it('Battlefield Thaumaturge discounts each creature targeted', () => {
    for (const thaum of [false, true]) {
      const { game, me, opp } = bare([...(thaum ? ['Battlefield Thaumaturge'] : []), 'Swamp', 'Swamp'], ['Murder'], ['Forest']);
      put(game, opp, 'Grizzly Bears');
      game.g.touch(); game.refreshPending();
      expect(actions(game).some((x) => x.type === 'cast')).toBe(thaum);
      if (!thaum) continue;
      act(game, (x) => x.type === 'cast');
      settle(game);
      expect(game.g.battlefieldOf(opp).filter((o) => !o.isToken && game.g.def(o)!.name === 'Grizzly Bears')).toEqual([]);
    }
  });
  it('Arcee counts the creatures the spell targets', () => {
    const { game, me } = bare(['Arcee, Sharpshooter', 'Hill Giant', 'Forest'], ['Giant Growth'], ['Forest']);
    const a = find(game, 'Arcee, Sharpshooter', me), h = find(game, 'Hill Giant', me);
    objOf(game, a).faceIndex = 1; game.g.touch(); game.refreshPending();
    addMana(game, me, { G: 1 }); game.refreshPending();
    act(game, (x) => x.type === 'cast', targetIs({ kind: 'object', id: h }));
    settle(game);
    expect(objOf(game, a).counters.P1P1).toBe(1);
  });
  it('Amzu: the new Insect gets counters for the greatest mana value that left the graveyard', () => {
    const { game, me } = bare(["Amzu, Swarm's Hunger"], [], ['Forest']);
    const wurm = put(game, me, 'Craw Wurm', 'graveyard');
    const gen = moveObject(game.g, wurm, 'exile'); let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    game.refreshPending();
    act(game, (x) => x.type === 'pass', yes); settle(game, yes);
    const bug = game.g.battlefieldOf(me).find((o) => o.isToken)!;
    expect(bug.counters.P1P1).toBe(6);
  });
  it('Scheming Fence pays a borrowed ability with any colour', () => {
    const { game, me, opp } = bare(['Scheming Fence', 'Plains', 'Plains'], [], ['Forest']);
    const f = find(game, 'Scheming Fence', me);
    const src = put(game, opp, 'Prodigal Pyromancer');
    const shade = put(game, opp, 'Frozen Shade'); // {B}: +1/+1
    objOf(game, f).chosen.card = shade; void src;
    game.g.touch(); game.refreshPending();
    addMana(game, me, { W: 1 }); game.refreshPending();
    act(game, (x) => x.type === 'activate' && x.card === f);
    settle(game);
    expect(chars(game.g, objOf(game, f)).power).toBe(3);
  });
  it('Quistis Trepe casts the spell from a graveyard with mana of any type', () => {
    const { game, me, opp } = bare(['Island', 'Island', 'Island'], ['Quistis Trepe'], ['Forest', 'Forest']);
    put(game, opp, 'Lightning Bolt', 'graveyard');
    addMana(game, me, { U: 3 }); game.refreshPending();
    const life = game.g.player(opp).life;
    const answer: Answer = (d) => d.kind === 'chooseTargets' ? undefined : yes(d, game);
    act(game, (x) => x.type === 'cast', answer);
    settle(game, answer);
    expect(life - game.g.player(opp).life).toBe(3);
  });
  void activations;
});

it('batch 240: ManaConvert cards stay supported', () => {
  for (const n of ['Chromatic Orrery', 'Celestial Dawn', 'Mycosynth Lattice', 'Oath of Nissa', 'Vizier of the Menagerie']) expect([n, cardSupport(c(n)).unsupported]).toEqual([n, []]);
});
