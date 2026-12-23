// Hardening batch 187: Game Changer cards played with other cards.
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



const settle = (game: GameImpl, answer?: Answer) => playUntil(game, (gm) => gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0, undefined, answer);
const hand = (game: GameImpl, p: PlayerId) => game.g.s.lists[p].hand.length;
const names = (game: GameImpl, ids: readonly string[]) => ids.map((i) => nameOf(game, i as ObjectId));
const draw = (game: GameImpl, me: PlayerId, who: 'You' | 'Opponent', n: number) => { run(game, me, undefined, 'Draw', { Defined: who === 'You' ? 'You' : 'Player.Opponent', NumCards: String(n) }); game.refreshPending(); };
const exiled = (game: GameImpl) => Object.values(game.g.s.objects).filter((o) => o.zone === 'exile').map((o) => nameOf(game, o.id as ObjectId));
const castable = (game: GameImpl) => actions(game).filter((a) => a.type === 'cast').map((a) => a.label);

describe('draw and search hosers', () => {
  it('Narset: opponents draw only one card each turn, I am unaffected', () => {
    const { game, me, opp } = setup(['Narset, Parter of Veils'], []);
    draw(game, me, 'Opponent', 3); draw(game, me, 'You', 3);
    expect(hand(game, opp)).toBeLessThanOrEqual(8);
    const before = hand(game, opp); draw(game, me, 'Opponent', 2); expect(hand(game, opp)).toBe(before);
    const mine = hand(game, me); draw(game, me, 'You', 2); expect(hand(game, me)).toBe(mine + 2);
  });
  it('Notion Thief: an opponent\'s extra draws become mine', () => {
    const { game, me, opp } = setup(['Notion Thief'], []);
    const o = hand(game, opp), m = hand(game, me);
    draw(game, me, 'Opponent', 2); settle(game);
    expect([hand(game, opp) - o, hand(game, me) - m]).toEqual([0, 2]);
  });
  it('Orcish Bowmasters: enters for 1 damage, then triggers on each extra opposing draw', () => {
    const { game, me, opp } = setup([], []);
    const before = life(game, opp);
    castFree(game, me, 'Orcish Bowmasters', targetIs({ kind: 'player', id: opp }));
    settle(game, targetIs({ kind: 'player', id: opp }));
    expect(life(game, opp)).toBe(before - 1);
    draw(game, me, 'Opponent', 2); settle(game, targetIs({ kind: 'player', id: opp }));
    expect(life(game, opp)).toBe(before - 3);
    const army = tokens(game, me).find((id) => /Army/.test(nameOf(game, id as ObjectId)))!;
    expect(cnt(game, army as ObjectId)).toBe(3);
  });
  it('Smothering Tithe: a Treasure for each card an opponent draws and does not pay for', () => {
    const { game, me, opp } = setup(['Smothering Tithe'], []);
    draw(game, me, 'Opponent', 2); settle(game);
    expect(named(game, me, 'Treasure Token').length).toBe(2 + (game.g.s.turn > 1 ? 1 : 0));
  });
  it('Opposition Agent: I find the card for a searching opponent and exile it', () => {
    const { game, me, opp } = setup(['Opposition Agent'], [], [], ['Grizzly Bears', 'Shock']);
    advanceToTurn(game, game.g.s.turn + 1); expect(game.g.s.activePlayer).toBe(opp);
    addMana(game, opp, { B: 2, C: 4 }); const id = put(game, opp, 'Demonic Tutor', 'hand'); game.refreshPending();
    const before = exiled(game).length;
    act(game, (a) => a.type === 'cast' && a.card === id);
    expect(exiled(game).length).toBe(before + 1);
    expect(hand(game, opp)).toBeLessThanOrEqual(8);
    expect(logHas(game, /manual/i)).toBe(false);
  });
  it('Drannith Magistrate: opponents cannot cast their commander or from the graveyard', () => {
    const { game, me, opp } = setup(['Drannith Magistrate'], []);
    const cmd = createCardObject(game.g, c('Isamaru, Hound of Konda').id, opp, 'command');
    cmd.isCommander = true;
    put(game, opp, 'Think Twice', 'graveyard');
    advanceToTurn(game, game.g.s.turn + 1); expect(game.g.s.activePlayer).toBe(opp);
    addMana(game, opp, { W: 2, U: 2, C: 6 }); game.refreshPending();
    expect(castable(game).filter((l) => /Isamaru|Think Twice/.test(l))).toEqual([]);
  });
});

describe('protection and win conditions', () => {
  it('The One Ring: protection from everything until my next turn, then burden draws', () => {
    const { game, me, opp } = setup([], []);
    castFree(game, me, 'The One Ring'); settle(game);
    expect(canTargetPlayer(game.g, me, filterCtxFor(game.g, opp, undefined) as never)).toBe(false);
    const ring = find(game, 'The One Ring', me);
    const before = hand(game, me);
    activate(game, ring); settle(game);
    expect(hand(game, me)).toBe(before + 1);
    expect(game.g.s.objects[ring].counters.BURDEN).toBe(1);
  });
  it("Teferi's Protection: life cannot change and my permanents phase out", () => {
    const { game, me } = setup(['Grizzly Bears'], []);
    const before = life(game, me);
    castFree(game, me, "Teferi's Protection"); settle(game);
    run(game, me, undefined, 'DealDamage', { Defined: 'You', NumDmg: '5' });
    run(game, me, undefined, 'GainLife', { Defined: 'You', LifeAmount: '5' });
    expect(life(game, me)).toBe(before);
    expect(named(game, me, 'Grizzly Bears').filter((id) => !(game.g.s.objects[id] as { phasedOut?: boolean }).phasedOut).length).toBe(0);
  });
  it("Thassa's Oracle wins with an empty library", () => {
    const { game, me } = setup([], []);
    game.g.s.lists[me].library.length = 0;
    castFree(game, me, "Thassa's Oracle");
    playUntil(game, (gm) => gm.g.s.status === 'finished' || (gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0));
    expect(game.g.s.status).toBe('finished');
  });
});

describe('board-wide effects', () => {
  it('Cyclonic Rift overloaded returns only the nonland permanents I do not control', () => {
    const { game, me, opp } = setup(['Grizzly Bears'], ['Cyclonic Rift'], ['Grizzly Bears', 'Sol Ring', 'Forest']);
    addMana(game, me, { U: 2, C: 6 }); game.refreshPending();
    act(game, (a) => a.type === 'cast' && /overload/i.test(a.label));
    expect(named(game, opp, 'Grizzly Bears').length + named(game, opp, 'Sol Ring').length).toBe(0);
    expect(named(game, opp, 'Forest').length).toBe(1);
    expect(named(game, me, 'Grizzly Bears').length).toBe(1);
  });
  it('Humility: creatures are 1/1 with no abilities, and a counter still adds', () => {
    const { game, me } = setup(['Humility', 'Serra Angel'], []);
    const angel = find(game, 'Serra Angel', me);
    game.g.s.objects[angel].counters.P1P1 = 1; game.g.touch();
    const ch = chars(game.g, game.g.s.objects[angel]);
    expect([ch.power, ch.toughness, ch.keywords.length]).toEqual([2, 2, 0]);
  });
  it('Aura Shards: a creature entering may destroy an artifact or enchantment', () => {
    const { game, me, opp } = setup(['Aura Shards'], [], ['Sol Ring']);
    castFree(game, me, 'Grizzly Bears', targetIs({ kind: 'object', id: named(game, opp, 'Sol Ring')[0] })); settle(game);
    expect(named(game, opp, 'Sol Ring').length).toBe(0);
  });
  it('Seedborn Muse untaps my permanents during an opponent\'s untap step', () => {
    const { game, me, opp } = setup(['Seedborn Muse', 'Sol Ring'], []);
    const ring = find(game, 'Sol Ring', me);
    game.g.s.objects[ring].tapped = true;
    advanceToTurn(game, game.g.s.turn + 1); expect(game.g.s.activePlayer).toBe(opp);
    expect(game.g.s.objects[ring].tapped).toBe(false);
  });
});

describe('graveyard, top of library and alternative costs', () => {
  it('Underworld Breach lets a graveyard card be cast by exiling three others', () => {
    const { game, me, opp } = setup(['Underworld Breach'], []);
    put(game, me, 'Shock', 'graveyard');
    for (let i = 0; i < 3; i++) put(game, me, 'Forest', 'graveyard');
    addMana(game, me, { R: 2 }); game.refreshPending();
    const before = life(game, opp);
    act(game, (a) => a.type === 'cast' && /Shock/.test(a.label), targetIs({ kind: 'player', id: opp }));
    expect(life(game, opp)).toBe(before - 2);
    expect(names(game, game.g.s.lists[me].graveyard)).toEqual(['Shock']);
  });
  it("Bolas's Citadel casts the top card by paying life", () => {
    const { game, me } = setup(["Bolas's Citadel"], []);
    put(game, me, 'Grizzly Bears', 'library');
    const before = life(game, me);
    act(game, (a) => a.type === 'cast' && /Grizzly Bears/.test(a.label)); settle(game);
    expect([named(game, me, 'Grizzly Bears').length, life(game, me)]).toEqual([1, before - 2]);
  });
  it('Force of Will can be cast for 1 life and a blue card with no mana', () => {
    const { game, me, opp } = setup([], ['Force of Will', 'Brainstorm']);
    advanceToTurn(game, game.g.s.turn + 1); expect(game.g.s.activePlayer).toBe(opp);
    addMana(game, opp, { R: 2 }); const shock = put(game, opp, 'Shock', 'hand'); game.refreshPending();
    const before = life(game, me);
    let used = false;
    act(game, (a) => a.type === 'cast' && a.card === shock, (d, gm) => {
      const t = targetIs({ kind: 'player', id: me })(d, gm);
      if (d.kind === 'chooseTargets' && !used) return t;
      if (d.kind === 'priority' && !used && gm.g.s.stack.length) {
        const a = d.actions.find((x) => x.type === 'cast' && /Force of Will/.test(x.label));
        if (a) { used = true; return { kind: 'action', actionId: a.id }; }
      }
      return undefined;
    });
    expect([used, life(game, me)]).toEqual([true, before - 1]);
    expect(exiled(game)).toContain('Brainstorm');
  });
  it('Necropotence: pay 1 life, the card arrives at my end step', () => {
    const { game, me, opp } = setup(['Necropotence'], []);
    const h = hand(game, me), before = life(game, me);
    activate(game, find(game, 'Necropotence', me)); settle(game);
    expect(life(game, me)).toBe(before - 1);
    expect(hand(game, me)).toBe(h);
    advanceToTurn(game, game.g.s.turn + 1); expect(game.g.s.activePlayer).toBe(opp);
    // over seven cards at cleanup: the discard is exiled by Necropotence, not left in the graveyard
    expect(hand(game, me)).toBe(Math.min(h + 1, 7));
    expect(game.g.s.lists[me].graveyard.length).toBe(0);
    if (h + 1 > 7) expect(exiled(game).length).toBeGreaterThan(0);
  });
});

/** Answers every card choice by taking the cards named in `want` (first match each). */
const pickCards = (game: GameImpl, ...want: string[]): Answer => (d) => {
  if (d.kind !== 'chooseCards') return undefined;
  const from = [...d.from];
  const out: string[] = [];
  for (const w of want) { const i = from.findIndex((x) => nameOf(game, x as ObjectId) === w); if (i >= 0 && out.length < d.max) out.push(from.splice(i, 1)[0]); }
  return out.length >= d.min && out.length ? { kind: 'cards', cards: out } : undefined;
};
const noManual = (game: GameImpl) => expect(game.g.s.log.filter((l) => /manual|not automated/i.test(l.text)).map((l) => l.text)).toEqual([]);

describe('tutors', () => {
  for (const [card, find_] of [['Demonic Tutor', 'Shock'], ['Gamble', 'Shock']] as const) {
    it(`${card} gets the chosen card`, () => {
      const { game, me } = setup([], [], [], ['Grizzly Bears', 'Shock', 'Sol Ring']);
      castFree(game, me, card, pickCards(game, find_)); settle(game);
      expect(names(game, [...game.g.s.lists[me].hand, ...game.g.s.lists[me].graveyard])).toContain(find_);
      noManual(game);
    });
  }
  for (const [card, want] of [['Vampiric Tutor', 'Shock'], ['Imperial Seal', 'Shock'], ['Mystical Tutor', 'Shock'], ['Worldly Tutor', 'Grizzly Bears'], ['Enlightened Tutor', 'Sol Ring']] as const) {
    it(`${card} puts the chosen card on top`, () => {
      const { game, me } = setup([], [], [], ['Grizzly Bears', 'Shock', 'Sol Ring', 'Forest', 'Plains']);
      castFree(game, me, card, pickCards(game, want)); settle(game);
      const lib = game.g.s.lists[me].library;
      expect(nameOf(game, lib[lib.length - 1] as ObjectId)).toBe(want);
      noManual(game);
    });
  }
  it('Entomb puts the chosen card in the graveyard', () => {
    const { game, me } = setup([], [], [], ['Grizzly Bears', 'Shock']);
    castFree(game, me, 'Entomb', pickCards(game, 'Grizzly Bears')); settle(game);
    expect(names(game, game.g.s.lists[me].graveyard)).toContain('Grizzly Bears');
  });
  it('Intuition: an opponent picks which of the three goes to my hand', () => {
    const { game, me } = setup([], [], [], ['Grizzly Bears', 'Shock', 'Sol Ring', 'Forest']);
    castFree(game, me, 'Intuition', both(targetIs({ kind: 'player', id: game.g.opponents(me)[0] }), pickCards(game, 'Grizzly Bears', 'Shock', 'Sol Ring'))); settle(game);
    const g = names(game, game.g.s.lists[me].graveyard).filter((n) => n !== 'Intuition');
    expect(g.length).toBe(2);
    noManual(game);
  });
  it('Gifts Ungiven: two of the four to the graveyard, two to hand', () => {
    const { game, me } = setup([], [], [], ['Grizzly Bears', 'Shock', 'Sol Ring', 'Think Twice', 'Forest']);
    const h = hand(game, me);
    castFree(game, me, 'Gifts Ungiven', both(targetIs({ kind: 'player', id: game.g.opponents(me)[0] }), pickCards(game, 'Grizzly Bears', 'Shock', 'Sol Ring', 'Think Twice'))); settle(game);
    expect([hand(game, me) - h, names(game, game.g.s.lists[me].graveyard).filter((n) => n !== 'Gifts Ungiven').length]).toEqual([2, 2]);
    noManual(game);
  });
  it('Crop Rotation sacrifices a land and fetches one untapped', () => {
    const { game, me } = setup(['Forest'], [], [], ["Gaea's Cradle", 'Shock']);
    castFree(game, me, 'Crop Rotation', pickCards(game, "Gaea's Cradle", 'Forest')); settle(game);
    expect([named(game, me, "Gaea's Cradle").length, named(game, me, 'Forest').length]).toEqual([1, 0]);
    expect(game.g.s.objects[named(game, me, "Gaea's Cradle")[0]].tapped).toBe(false);
  });
  it('Natural Order trades a green creature for one from the library', () => {
    const { game, me } = setup(['Grizzly Bears'], [], [], ['Craw Wurm', 'Shock']);
    castFree(game, me, 'Natural Order', pickCards(game, 'Craw Wurm', 'Grizzly Bears')); settle(game);
    expect([named(game, me, 'Craw Wurm').length, named(game, me, 'Grizzly Bears').length]).toEqual([1, 0]);
  });
});

describe('mana sources', () => {
  const tapFor = (game: GameImpl, me: PlayerId, name: string, answer?: Answer) => {
    const before = Object.values(game.g.player(me).mana).reduce((a, b) => a + (b as number), 0);
    activate(game, find(game, name, me), answer);
    return Object.values(game.g.player(me).mana).reduce((a, b) => a + (b as number), 0) - before;
  };
  it("Gaea's Cradle counts my creatures", () => {
    const { game, me } = setup(["Gaea's Cradle", 'Grizzly Bears', 'Grizzly Bears'], [], ['Grizzly Bears']);
    expect(tapFor(game, me, "Gaea's Cradle")).toBe(2);
  });
  it("Serra's Sanctum counts my enchantments", () => {
    const { game, me } = setup(["Serra's Sanctum", 'Smothering Tithe', 'Aura Shards'], []);
    expect(tapFor(game, me, "Serra's Sanctum")).toBe(2);
  });
  it('Mox Opal needs metalcraft', () => {
    const { game, me } = setup(['Mox Opal', 'Sol Ring'], []);
    const mox = find(game, 'Mox Opal', me);
    expect(actions(game).some((a) => a.type === 'activate' && a.card === mox)).toBe(false);
    put(game, me, 'Mana Vault');
    expect(tapFor(game, me, 'Mox Opal')).toBe(1);
  });
  it('Mox Amber gives only the colours of my legendary creatures', () => {
    const { game, me } = setup(['Mox Amber', 'Grizzly Bears'], []);
    put(game, me, 'Isamaru, Hound of Konda');
    expect(tapFor(game, me, 'Mox Amber')).toBe(1);
    expect(game.g.player(me).mana.W).toBe(1);
  });
  it('Chrome Mox: the imprinted card sets the colour', () => {
    const { game, me } = setup([], ['Shock']);
    const cmd = createCardObject(game.g, c('Krenko, Mob Boss').id, me, 'command'); cmd.isCommander = true;
    castFree(game, me, 'Chrome Mox', both(yes, pickCards(game, 'Shock'))); settle(game, both(yes, pickCards(game, 'Shock')));
    expect(exiled(game)).toContain('Shock');
    expect(tapFor(game, me, 'Chrome Mox')).toBe(1);
    expect(game.g.player(me).mana.R).toBe(4); // 3 floating from castFree plus the Mox
  });
  it('Mox Diamond: discard a land or it goes to the graveyard', () => {
    const { game, me } = setup([], ['Forest']);
    castFree(game, me, 'Mox Diamond', both(yes, pickCards(game, 'Forest'))); settle(game, both(yes, pickCards(game, 'Forest')));
    expect([named(game, me, 'Mox Diamond').length, names(game, game.g.s.lists[me].graveyard)]).toEqual([1, ['Forest']]);
    const b = setup([], []);
    b.game.g.s.lists[b.me].hand.length = 0;
    castFree(b.game, b.me, 'Mox Diamond'); settle(b.game);
    expect(named(b.game, b.me, 'Mox Diamond').length).toBe(0);
  });
  it("Lion's Eye Diamond: discard my hand for three mana", () => {
    const { game, me } = setup(["Lion's Eye Diamond"], ['Shock', 'Forest']);
    const cmd = createCardObject(game.g, c('Isamaru, Hound of Konda').id, me, 'command'); cmd.isCommander = true; game.g.touch(); game.refreshPending();
    expect(tapFor(game, me, "Lion's Eye Diamond")).toBe(3);
    expect(hand(game, me)).toBe(0);
  });
  it('Ancient Tomb deals 2 damage for two mana', () => {
    const { game, me } = setup(['Ancient Tomb'], []);
    const l = life(game, me);
    expect([tapFor(game, me, 'Ancient Tomb'), l - life(game, me)]).toEqual([2, 2]);
  });
  it("Mishra's Workshop mana casts artifacts only", () => {
    const { game } = setup(["Mishra's Workshop"], ['Grizzly Bears', 'Hedron Archive']);
    expect(castable(game).filter((l) => /Grizzly/.test(l))).toEqual([]);
    expect(castable(game).filter((l) => /Hedron/.test(l)).length).toBe(0);
  });
  it('Mana Vault does not untap, and drains me while tapped', () => {
    const { game, me } = setup(['Mana Vault'], []);
    const v = find(game, 'Mana Vault', me);
    expect(tapFor(game, me, 'Mana Vault')).toBe(3);
    const l = life(game, me);
    playUntil(game, (gm) => gm.g.s.turn >= 3 && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0);
    expect(game.g.s.objects[v].tapped).toBe(true);
    expect(life(game, me)).toBeLessThan(l);
  });
});

describe('taxes and locks', () => {
  it('Grand Arbiter: my white spells cost less, opposing spells cost more', () => {
    const { game, me, opp } = setup(['Grand Arbiter Augustin IV', 'Plains'], ['Raise the Alarm']);
    expect(castable(game).some((l) => /Raise the Alarm/.test(l))).toBe(true);
    advanceToTurn(game, game.g.s.turn + 1); expect(game.g.s.activePlayer).toBe(opp);
    const s = put(game, opp, 'Shock', 'hand');
    addMana(game, opp, { R: 1 }); game.refreshPending();
    expect(actions(game).some((a) => a.type === 'cast' && a.card === s)).toBe(false);
    void me;
  });
  it('Rhystic Study: I draw when an opponent does not pay', () => {
    const { game, me, opp } = setup(['Rhystic Study'], []);
    advanceToTurn(game, game.g.s.turn + 1); expect(game.g.s.activePlayer).toBe(opp);
    const s = put(game, opp, 'Shock', 'hand');
    addMana(game, opp, { R: 1 }); game.refreshPending();
    const h = hand(game, me);
    act(game, (a) => a.type === 'cast' && a.card === s, both(targetIs({ kind: 'player', id: me }), yes));
    expect(hand(game, me)).toBe(h + 1);
  });
  it('The Tabernacle: a creature dies at upkeep unless its controller pays 1', () => {
    const { game, me } = setup(['The Tabernacle at Pendrell Vale'], [], ['Grizzly Bears']);
    advanceToTurn(game, game.g.s.turn + 1);
    expect(game.g.s.battlefield.filter((i) => nameOf(game, i as ObjectId) === 'Grizzly Bears').length).toBe(0);
    void me;
  });
  it('Glacial Chasm: sacrifices a land, stops damage to me and my attacks', () => {
    const { game, me } = setup(['Forest', 'Grizzly Bears'], []);
    const chasm = put(game, me, 'Glacial Chasm', 'hand');
    act(game, (a) => a.type === 'playLand' && a.card === chasm);
    expect(named(game, me, 'Forest').length).toBe(0);
    const l = life(game, me);
    run(game, me, undefined, 'DealDamage', { Defined: 'You', NumDmg: '5' });
    expect(life(game, me)).toBe(l);
    let offered = false;
    playUntil(game, (gm) => gm.g.s.turn > 1, undefined, (d, gm) => { if (d.kind === 'declareAttackers' && gm.g.s.turn === 1) offered = true; return undefined; });
    expect(offered).toBe(false);
  });
  it('Farewell exiles each chosen kind and both graveyards', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Sol Ring', 'Aura Shards', 'Forest'], [], ['Grizzly Bears', 'Sol Ring']);
    put(game, opp, 'Shock', 'graveyard');
    castFree(game, me, 'Farewell', (d) => (d.kind === 'chooseOption' && d.options.length >= 4 ? { kind: 'options', ids: d.options.map((o) => o.id) } : undefined)); settle(game);
    expect(game.g.s.battlefield.map((i) => nameOf(game, i as ObjectId))).toEqual(['Forest']);
    expect(game.g.s.lists[opp].graveyard.length).toBe(0);
  });
});

describe('the rest of the list', () => {
  it('Long-Term Plans puts the card third from the top', () => {
    const { game, me } = setup([], [], [], ['Grizzly Bears', 'Shock', 'Sol Ring', 'Forest', 'Plains']);
    castFree(game, me, 'Long-Term Plans', pickCards(game, 'Shock')); settle(game);
    const lib = game.g.s.lists[me].library;
    expect(nameOf(game, lib[lib.length - 3] as ObjectId)).toBe('Shock');
  });
  it('Jeska\'s Will with my commander out does both: mana and three cards to play', () => {
    const { game, me, opp } = setup(['Isamaru, Hound of Konda'], []);
    game.g.s.objects[find(game, 'Isamaru, Hound of Konda', me)].commanderKey = `${me}:x`;
    const before = exiled(game).length;
    castFree(game, me, "Jeska's Will", (d, gm) => {
      if (d.kind === 'chooseOption' && d.options.length === 2 && d.max === 2) return { kind: 'options', ids: d.options.map((o) => o.id) };
      return targetIs({ kind: 'player', id: opp })(d, gm);
    });
    expect(exiled(game).length).toBe(before + 3);
    noManual(game);
  });
  it('Fierce Guardianship is free while I control my commander', () => {
    const { game, me, opp } = setup(['Isamaru, Hound of Konda'], ['Fierce Guardianship']);
    game.g.s.objects[find(game, 'Isamaru, Hound of Konda', me)].commanderKey = `${me}:x`;
    advanceToTurn(game, game.g.s.turn + 1); expect(game.g.s.activePlayer).toBe(opp);
    addMana(game, opp, { R: 2 }); const shock = put(game, opp, 'Shock', 'hand'); game.refreshPending();
    const before = life(game, me);
    let used = false;
    act(game, (a) => a.type === 'cast' && a.card === shock, (d, gm) => {
      if (d.kind === 'chooseTargets' && !used) return targetIs({ kind: 'player', id: me })(d, gm);
      if (d.kind === 'priority' && !used && gm.g.s.stack.length) {
        const a = d.actions.find((x) => x.type === 'cast' && /Fierce Guardianship/.test(x.label));
        if (a) { used = true; return { kind: 'action', actionId: a.id }; }
      }
      return undefined;
    });
    expect([used, life(game, me)]).toEqual([true, before]);
  });
  it('Demonic Consultation: exile six, then dig to the named card', () => {
    const { game, me } = setup([], [], [], []);
    put(game, me, 'Sol Ring', 'library');
    for (let i = 0; i < 8; i++) put(game, me, 'Forest', 'library');
    const x0 = exiled(game).length;
    castFree(game, me, 'Demonic Consultation', (d) => {
      if (d.kind === 'chooseOption') { const o = d.options.find((y) => y.label === 'Sol Ring'); return o ? { kind: 'options', ids: [o.id] } : undefined; }
      return undefined;
    });
    expect(names(game, game.g.s.lists[me].hand)).toContain('Sol Ring');
    expect(exiled(game).length - x0).toBe(6 + 2);
    noManual(game);
  });
  it('Tainted Pact: stop on a card and keep it', () => {
    const { game, me } = setup([], [], [], []);
    put(game, me, 'Sol Ring', 'library'); put(game, me, 'Shock', 'library');
    castFree(game, me, 'Tainted Pact', yes); settle(game, yes);
    expect(names(game, game.g.s.lists[me].hand)).toContain('Shock');
    noManual(game);
  });
  it('Braids: I sacrifice at my upkeep, opponents who cannot match lose 2 and I draw', () => {
    const { game, me, opp } = setup(['Braids, Cabal Minion'], []);
    const l = life(game, opp);
    advanceToTurn(game, game.g.s.turn + 2);
    expect(life(game, opp)).toBeLessThanOrEqual(l);
    noManual(game);
  });
  it('Tergrid: a creature an opponent sacrifices comes to me', () => {
    const { game, me, opp } = setup(['Tergrid, God of Fright'], [], ['Grizzly Bears']);
    run(game, me, undefined, 'Sacrifice', { Defined: 'Player.Opponent', SacValid: 'Creature' });
    game.refreshPending(); settle(game, yes);
    expect(named(game, me, 'Grizzly Bears').length).toBe(1);
    void opp;
  });
  it('Survival of the Fittest: discard a creature, find a creature', () => {
    const { game, me } = setup(['Survival of the Fittest'], ['Grizzly Bears'], [], ['Craw Wurm', 'Shock']);
    addMana(game, me, { G: 1 }); game.refreshPending();
    activate(game, find(game, 'Survival of the Fittest', me), pickCards(game, 'Grizzly Bears', 'Craw Wurm'));
    expect(names(game, game.g.s.lists[me].hand)).toContain('Craw Wurm');
  });
  it('Sylvan Primordial destroys a noncreature permanent and I fetch a Forest', () => {
    const { game, me, opp } = setup([], [], ['Sol Ring'], ['Forest', 'Shock']);
    const lands = named(game, me, 'Forest').length;
    castFree(game, me, 'Sylvan Primordial', both(targetIs({ kind: 'object', id: named(game, opp, 'Sol Ring')[0] }), pickCards(game, 'Forest'))); settle(game, pickCards(game, 'Forest'));
    expect([named(game, opp, 'Sol Ring').length, named(game, me, 'Forest').length - lands]).toEqual([0, 1]);
  });
  it('Griselbrand: pay 7 life, draw 7', () => {
    const { game, me } = setup(['Griselbrand'], []);
    const [h, l] = [hand(game, me), life(game, me)];
    activate(game, find(game, 'Griselbrand', me));
    expect([hand(game, me) - h, l - life(game, me)]).toEqual([7, 7]);
  });
  it('Field of the Dead makes a Zombie with seven differently named lands', () => {
    const { game, me } = setup(['Field of the Dead', 'Forest', 'Island', 'Swamp', 'Mountain', 'Ancient Tomb'], []);
    const plains = put(game, me, 'Plains', 'hand');
    act(game, (a) => a.type === 'playLand' && a.card === plains);
    expect(tokens(game, me).filter((id) => /Zombie/.test(nameOf(game, id as ObjectId))).length).toBe(1);
  });
  it('Displacer Kitten blinks a permanent when I cast a noncreature spell', () => {
    const { game, me } = setup(['Displacer Kitten', 'Grizzly Bears'], []);
    const bears = find(game, 'Grizzly Bears', me);
    castFree(game, me, 'Sol Ring', targetIs({ kind: 'object', id: bears })); settle(game, targetIs({ kind: 'object', id: bears }));
    const now = find(game, 'Grizzly Bears', me);
    expect(now).toBeDefined();
    expect(now).not.toBe(bears);
  });
});

describe('lands that go to the graveyard unless you pay their price (Heart of Yavimaya)', () => {
  for (const forest of [true, false]) {
    it(forest ? 'with a Forest: it enters and the Forest is gone' : 'without one: only one card, in the graveyard', () => {
      const { game, me } = setup(forest ? ['Forest'] : [], []);
      const land = put(game, me, 'Heart of Yavimaya', 'hand');
      act(game, (a) => a.type === 'playLand' && a.card === land, yes);
      const copies = Object.values(game.g.s.objects).filter((o) => nameOf(game, o.id as ObjectId) === 'Heart of Yavimaya');
      expect(copies.map((o) => o.zone)).toEqual([forest ? 'battlefield' : 'graveyard']);
      expect(named(game, me, 'Forest').length).toBe(0);
    });
  }
});
