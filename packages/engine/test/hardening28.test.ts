// Hardening pass batch 27: damage redirection, attack costs and more.
import { fitPicks } from '@commandery/shared';
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject, dealDamage } from '../src/ops.js';
import { evalNum } from '../src/values.js';
import { buildView } from '../src/view.js';
import { performSBA } from '../src/sba.js';
import { queryStatic } from '../src/statics.js';
import { matchesFilter, filterCtxFor } from '../src/filters.js';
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
import { canBlock, canAttackAtAll } from '../src/combat.js';

const life = (game: GameImpl, pid: PlayerId) => game.g.player(pid).life;
const named = (game: GameImpl, pid: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === pid && nameOf(game, id as ObjectId) === name);
const actions = (game: GameImpl) => { const d = pend(game).decision; return d.kind === 'priority' ? d.actions : []; };

describe('batch 29', () => {
  it('Duress: the caster chooses the discarded card from the revealed hand', () => {
    const { game, me, opp } = setup([], ['Duress']);
    for (const n of ['Lightning Bolt', 'Giant Growth']) createCardObject(game.g, c(n).id, opp, 'hand');
    game.g.touch();
    addMana(game, me, { B: 1 }); game.refreshPending();
    let asked: string | undefined;
    castName(game, 'Duress', both(targetIs({ kind: 'player', id: opp }), (d) => { if (d.kind !== 'chooseCards') return undefined; asked = pend(game).player as string; const gg = d.from.find((id) => nameOf(game, id as ObjectId) === 'Giant Growth'); return { kind: 'cards', cards: [gg!] }; }));
    expect(asked).toBe(me);
    expect(namesIn(game, 'graveyard', opp)).toContain('Giant Growth');
  });
  it('NoPrevention: damage that can\'t be prevented gets through protection', () => {
    const { game, me, opp } = setup([], ['Skullcrack'], ['Grizzly Bears']);
    addMana(game, me, { R: 2, C: 1 }); game.refreshPending();
    castName(game, 'Skullcrack', targetIs({ kind: 'player', id: opp }));
    expect(life(game, opp)).toBe(37);
  });
});

describe('batch 29 blocks', () => {
  it('"must be blocked if able": an unblocked Inescapable Brute gets a required blocker', () => {
    const { game, me, opp } = setup(['Inescapable Brute'], [], ['Grizzly Bears']);
    const br = find(game, 'Inescapable Brute', me);
    game.g.s.objects[br].sick = false; game.g.touch();
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => (pid === me ? [{ attacker: br, target: { kind: 'player', id: opp } }] : []));
    expect(game.g.s.log.some((l) => /\(required\)/.test(l.text))).toBe(true);
    expect(life(game, opp)).toBe(40);
  });
});

describe('batch 29 more', () => {
  it('Prototype: Boulderbranch Golem cast prototyped is a green 3/3', () => {
    const { game, me } = setup([], ['Boulderbranch Golem']);
    addMana(game, me, { G: 1, C: 3 }); game.refreshPending();
    act(game, (a) => a.type === 'cast' && /prototype/i.test(a.label));
    const id = find(game, 'Boulderbranch Golem', me);
    const ch = chars(game.g, game.g.s.objects[id]);
    expect([ch.power, ch.toughness]).toEqual([3, 3]);
    expect(ch.colors).toEqual(['G']);
    expect(life(game, me)).toBe(43);
  });
  it('Awaken: Ondu Rising awakened makes a land a 4/4 creature', () => {
    const { game, me } = setup(['Plains'], ['Ondu Rising']);
    addMana(game, me, { W: 1, C: 4 }); game.refreshPending();
    act(game, (a) => a.type === 'cast' && /awaken/i.test(a.label));
    const pl = find(game, 'Plains', me);
    const ch = chars(game.g, game.g.s.objects[pl]);
    expect(ch.types).toContain('creature');
    expect([ch.power, ch.toughness]).toEqual([4, 4]);
  });
  it('Learn: Igneous Inspiration lets you discard a card to draw one', () => {
    const { game, me, opp } = setup([], ['Igneous Inspiration', 'Forest']);
    addMana(game, me, { R: 1, C: 2 }); game.refreshPending();
    const lib = game.g.s.lists[me].library.length;
    castName(game, 'Igneous Inspiration', both(targetIs({ kind: 'player', id: opp }), (d) => d.kind === 'chooseCards' && /learn/i.test(d.prompt) ? { kind: 'cards', cards: d.from.filter((id) => nameOf(game, id as ObjectId) === 'Forest').slice(0, 1) } : undefined));
    expect(namesIn(game, 'graveyard', me)).toContain('Forest');
    expect(game.g.s.lists[me].library.length).toBe(lib - 1);
  });
});

describe('batch 30', () => {
  it('Detain: Inaction Injunction stops the creature attacking and activating', () => {
    const { game, me, opp } = setup([], ['Inaction Injunction'], ['Grizzly Bears']);
    const gb = find(game, 'Grizzly Bears', opp);
    addMana(game, me, { U: 1, C: 1 }); game.refreshPending();
    castName(game, 'Inaction Injunction', targetIs({ kind: 'object', id: gb }));
    expect(canAttackAtAll(game.g, gb)).toBe(false);
  });
  it('Rule of Law: a second spell in a turn cannot be cast', () => {
    const { game, me } = setup(['Rule of Law'], ['Lightning Bolt', 'Shock']);
    addMana(game, me, { R: 2 }); game.refreshPending();
    castName(game, 'Lightning Bolt', (d) => d.kind === 'chooseTargets' ? { kind: 'targets', targets: Object.fromEntries(d.specs.map((sp) => [sp.id, sp.legal.filter((t) => t.kind === 'player').slice(0, 1)])) } : undefined);
    game.refreshPending();
    expect(actions(game).some((a) => a.type === 'cast' && !!a.card && nameOf(game, a.card as ObjectId) === 'Shock')).toBe(false);
  });
  it('Phasing: Breezekeeper phases out in its controller\'s untap step', () => {
    const { game, me } = setup(['Breezekeeper'], []);
    const bk = find(game, 'Breezekeeper', me);
    playUntil(game, (gm) => gm.g.s.activePlayer !== me);
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.step === 'main1');
    expect(game.g.s.objects[bk].phasedOut).toBe(true);
  });
});

describe('batch 30 effects', () => {
  it("ForgetCounter: Aquitect's Will makes a land an Island only while it has a flood counter", () => {
    const { game, me } = setup(['Mountain'], ["Aquitect's Will"]);
    const mt = find(game, 'Mountain', me);
    addMana(game, me, { U: 1 }); game.refreshPending();
    castName(game, "Aquitect's Will", targetIs({ kind: 'object', id: mt }));
    expect(chars(game.g, game.g.s.objects[mt]).subtypes).toContain('Island');
    game.g.s.objects[mt].counters.FLOOD = 0; game.g.touch();
    const it = performSBA(game.g); let r = it.next(); while (!r.done) r = it.next();
    expect(chars(game.g, game.g.s.objects[mt]).subtypes).not.toContain('Island');
  });
});

describe('batch 31', () => {
  it('CheckDefinedPlayer: Queen Marchesa makes no Assassin while you are the monarch', () => {
    const { game, me } = setup(['Queen Marchesa'], []);
    game.g.s.monarch = me; game.g.touch();
    playUntil(game, (gm) => gm.g.s.activePlayer !== me);
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.step === 'main1');
    expect(named(game, me, 'Assassin Token')).toHaveLength(0);
  });
  it('UntapOtherPlayer: Seedborn Muse untaps your permanents in other players\' untap steps', () => {
    const { game, me } = setup(['Seedborn Muse', 'Grizzly Bears'], []);
    const gb = find(game, 'Grizzly Bears', me);
    game.g.s.objects[gb].tapped = true; game.g.touch();
    playUntil(game, (gm) => gm.g.s.activePlayer !== me);
    expect(game.g.s.objects[gb].tapped).toBe(false);
  });
});

describe('batch 32 rooms', () => {
  it('Rooms: cast one door (its unlock trigger fires), then unlock the other as a special action', () => {
    const { game, me, opp } = setup([], ['Bottomless Pool // Locker Room'], ['Grizzly Bears']);
    const gb = find(game, 'Grizzly Bears', opp);
    addMana(game, me, { U: 1 }); game.refreshPending();
    act(game, (a) => a.type === 'cast' && /Bottomless Pool/.test(a.label), targetIs({ kind: 'object', id: gb }));
    expect(namesIn(game, 'hand', opp)).toContain('Grizzly Bears');
    const room = game.g.s.battlefield.find((id) => /Bottomless/.test(nameOf(game, id as ObjectId))) as ObjectId;
    expect(chars(game.g, game.g.s.objects[room]).triggers.some((t) => t.api === 'DamageDoneOnce')).toBe(false);
    addMana(game, me, { U: 1, C: 4 }); game.refreshPending();
    act(game, (a) => a.type === 'activate' && a.card === room);
    const ch = chars(game.g, game.g.s.objects[room]);
    expect(ch.name).toBe('Bottomless Pool // Locker Room');
    expect(ch.triggers.some((t) => t.api === 'DamageDoneOnce')).toBe(true);
  });
});

describe('batch 32 prepare', () => {
  it('Prepared: cast a copy of the prepare spell, which unprepares the creature', () => {
    const { game, me, opp } = setup(['Bloodline Recollector'], []);
    const br = find(game, 'Bloodline Recollector', me);
    (game.g.s.objects[br].special ??= {}).prepared = true; game.g.touch();
    addMana(game, me, { B: 1 }); game.refreshPending();
    const hand = game.g.s.lists[opp].hand.length;
    act(game, (a) => a.type === 'activate' && a.card === br, targetIs({ kind: 'player', id: opp }));
    expect(game.g.s.lists[opp].hand.length).toBe(hand + 3);
    expect(game.g.s.objects[br].special?.prepared).toBeFalsy();
    expect(namesIn(game, 'graveyard', me)).not.toContain('Ancestral Craving');
  });
});

describe('batch 32 sneak', () => {
  it('Sneak: cast for the sneak cost by returning an unblocked attacker; it enters tapped and attacking', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Forest', 'Forest', 'Forest', 'Forest'], ['Michelangelo, Improviser']);
    stopAt(game, me, ['declareBlockers']);
    const bears = find(game, 'Grizzly Bears', me);
    game.g.s.objects[bears].sick = false; game.g.touch();
    drive(game, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'declareAttackers') return { kind: 'attackers', attacks: p.player === me ? [{ attacker: bears, target: { kind: 'player', id: opp } }] : [] };
      if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks: [] };
      if (d.kind === 'priority' && gm.g.s.step === 'declareBlockers' && p.player === me) return 'stop';
      return undefined;
    });
    const life0 = life(game, opp);
    act(game, (a) => a.type === 'cast' && /sneak/i.test(a.label));
    // the returned attacker can come straight back: his combat damage lets you put a creature and/or a land from your hand
    expect(namesIn(game, 'battlefield', me)).toContain('Grizzly Bears');
    const m = find(game, 'Michelangelo, Improviser', me);
    expect(m).toBeTruthy();
    expect(game.g.s.log.some((l) => /enters attacking P2/.test(l.text))).toBe(true);
    expect(life0 - life(game, opp)).toBe(4);
  });
});
describe('batch 32 splice', () => {
  it('Splice onto Arcane: the spliced card adds its effect with its own target and stays in hand', () => {
    const { game, me, opp } = setup([], ['Glacial Ray', 'Glacial Ray']);
    addMana(game, me, { R: 3, C: 1 }); game.refreshPending();
    const before = life(game, opp);
    castName(game, 'Glacial Ray', both(targetIs({ kind: 'player', id: opp }), (d) => d.kind === 'chooseOption' && /^Splice/.test(d.prompt) ? { kind: 'options', ids: ['yes'] } : undefined));
    expect(before - life(game, opp)).toBe(4);
    expect(namesIn(game, 'hand', me)).toContain('Glacial Ray');
  });
});
describe('batch 32 gains abilities', () => {
  it('GainsAbilitiesOf: Myr Welder has the activated abilities of the artifact it exiled', () => {
    const { game, me } = setup(['Myr Welder'], []);
    const w = find(game, 'Myr Welder', me);
    game.g.s.objects[w].sick = false;
    const ms = createCardObject(game.g, c('Mind Stone').id, me, 'graveyard');
    game.g.touch(); game.refreshPending();
    act(game, (a) => a.type === 'activate' && a.card === w && /exile/i.test(a.label), targetIs({ kind: 'object', id: ms.id }));
    expect(game.g.s.objects[ms.id]?.zone ?? 'exile').toBe('exile');
    expect(chars(game.g, game.g.s.objects[w]).abilities.some((a) => a.api === 'Draw')).toBe(true);
  });
});
describe('batch 32 misc', () => {
  it('SkipTurn: Meditate draws four and skips your next turn', () => {
    const { game, me } = setup([], ['Meditate']);
    addMana(game, me, { U: 1, C: 2 }); game.refreshPending();
    castName(game, 'Meditate');
    expect(game.g.s.skipTurn[me]).toBe(1);
  });
  it('ProtectionAll: Brave the Elements gives white creatures protection from the chosen color', () => {
    const { game, me } = setup(['Savannah Lions', 'Grizzly Bears'], ['Brave the Elements']);
    addMana(game, me, { W: 1 }); game.refreshPending();
    castName(game, 'Brave the Elements', (d) => d.kind === 'chooseOption' && /color/.test(d.prompt) ? { kind: 'options', ids: ['R'] } : undefined);
    expect(chars(game.g, game.g.s.objects[find(game, 'Savannah Lions', me)]).keywords).toContain('Protection from red');
    expect(chars(game.g, game.g.s.objects[find(game, 'Grizzly Bears', me)]).keywords).not.toContain('Protection from red');
  });
  it('AddOrRemoveCounter: Plague Boiler adds or removes a plague counter', () => {
    const { game, me } = setup(['Plague Boiler'], []);
    const pb = find(game, 'Plague Boiler', me);
    addMana(game, me, { B: 1, G: 1, C: 1 }); game.refreshPending();
    act(game, (a) => a.type === 'activate' && a.card === pb, (d) => d.kind === 'chooseOption' && /put or remove/.test(d.prompt) ? { kind: 'options', ids: ['add'] } : undefined);
    expect(game.g.s.objects[pb].counters.PLAGUE).toBe(1);
  });
  it('Lure: all creatures able to block it do so', () => {
    const { game, me, opp } = setup(['Taunting Elf'], []);
    for (const n of ['Grizzly Bears', 'Savannah Lions']) createCardObject(game.g, c(n).id, opp, 'battlefield');
    const elf = find(game, 'Taunting Elf', me);
    game.g.s.objects[elf].sick = false; game.g.touch();
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => (pid === me ? [{ attacker: elf, target: { kind: 'player', id: opp } }] : []));
    expect(game.g.s.log.filter((l) => /blocks .* \(required\)/.test(l.text)).length).toBe(2);
  });
});
describe('batch 32 sacrifice and cost', () => {
  it('CantSacrifice: Sigarda stops opponents making you sacrifice, but not your own sacrifice costs', () => {
    const { game, me, opp } = setup(['Sigarda, Host of Herons', 'Grizzly Bears'], []);
    const bears = game.g.s.objects[find(game, 'Grizzly Bears', me)];
    expect(queryStatic(game.g, 'CantSacrifice', bears, { causeController: opp })).toBe(true);
    expect(queryStatic(game.g, 'CantSacrifice', bears, { causeController: me })).toBe(false);
    expect(queryStatic(game.g, 'CantSacrifice', bears, { forCost: true })).toBe(false);
  });
  it('ReduceCost on an ability: Waterbending Scroll costs {1} less per Island', () => {
    const { game, me } = setup(['Waterbending Scroll', 'Island', 'Island', 'Island', 'Island', 'Island'], []);
    const ws = find(game, 'Waterbending Scroll', me);
    const hand = game.g.s.lists[me].hand.length;
    act(game, (a) => a.type === 'activate' && a.card === ws);
    expect(game.g.s.lists[me].hand.length).toBe(hand + 1);
    expect(game.g.battlefieldOf(me).filter((o) => o.tapped && nameOf(game, o.id as ObjectId) === 'Island')).toHaveLength(1);
  });
});
describe('batch 28', () => {
  it('DiscardedAll: Marauding Mako gets a counter per card discarded in one batch', () => {
    const { game, me } = setup(['Marauding Mako'], ['Faithless Looting']);
    addMana(game, me, { R: 1 }); game.refreshPending();
    castName(game, 'Faithless Looting');
    const mako = find(game, 'Marauding Mako', me);
    expect(game.g.s.objects[mako].counters.P1P1 ?? 0).toBe(2);
  });
  it('ExcessSVar: Bottle-Cap Blast on a 2/2 makes three Treasures', () => {
    const { game, me, opp } = setup([], ['Bottle-Cap Blast'], ['Grizzly Bears']);
    const bears = find(game, 'Grizzly Bears', opp);
    addMana(game, me, { R: 5 }); game.refreshPending();
    castName(game, 'Bottle-Cap Blast', targetIs({ kind: 'object', id: bears }));
    expect(named(game, me, 'Treasure Token')).toHaveLength(3);
  });
  it('EachFromSource: Iron Apprentice passes its counters on when it dies', () => {
    const { game, me } = setup(['Iron Apprentice', 'Grizzly Bears'], ['Lightning Bolt']);
    const ia = find(game, 'Iron Apprentice', me);
    game.g.s.objects[ia].counters.P1P1 = 2; game.g.touch();
    const bears = find(game, 'Grizzly Bears', me);
    addMana(game, me, { R: 1 }); game.refreshPending();
    castName(game, 'Lightning Bolt', both(targetIs({ kind: 'object', id: ia }), targetIs({ kind: 'object', id: bears })));
    expect(game.g.s.objects[bears].counters.P1P1 ?? 0).toBe(2);
  });
  it('Exhaust: Boom Scholar can activate its exhaust ability only once', () => {
    const { game, me } = setup(['Boom Scholar'], []);
    const bs = find(game, 'Boom Scholar', me);
    addMana(game, me, { R: 2, G: 2, C: 8 }); game.refreshPending();
    expect(actions(game).some((a) => a.type === 'activate' && a.card === bs)).toBe(true);
    activate(game, bs);
    expect(game.g.s.objects[bs].counters.P1P1 ?? 0).toBe(2);
    game.refreshPending();
    expect(actions(game).some((a) => a.type === 'activate' && a.card === bs)).toBe(false);
  });
  it('Scry trigger: Knowledge and Power triggers when you scry', () => {
    const { game, me, opp } = setup(['Knowledge and Power'], ['Opt']);
    addMana(game, me, { U: 1, C: 2 }); game.refreshPending();
    const before = life(game, opp);
    castName(game, 'Opt', targetIs({ kind: 'player', id: opp }));
    expect(life(game, opp)).toBe(before - 2);
  });
  it('Untap up to N lands: Frantic Search untaps three lands', () => {
    const { game, me } = setup(['Island', 'Island', 'Island', 'Island'], ['Frantic Search', 'Lightning Bolt', 'Shock']);
    for (const id of game.g.battlefieldOf(me).map((o) => o.id)) game.g.s.objects[id].tapped = true;
    addMana(game, me, { U: 1, C: 2 }); game.refreshPending();
    castName(game, 'Frantic Search', (d) => d.kind === 'chooseCards' && /untap/i.test(d.prompt) ? { kind: 'cards', cards: d.from.slice(0, 3) } : undefined);
    expect(game.g.battlefieldOf(me).filter((o) => !o.tapped)).toHaveLength(3);
  });
  it('AdjustLandPlays: Exploration lets you play two lands', () => {
    const { game, me } = setup(['Exploration'], ['Forest', 'Island']);
    const isLand = (n: string) => (a: { type: string; card?: string }) => a.type !== 'cast' && a.type !== 'activate' && !!a.card && nameOf(game, a.card as ObjectId) === n;
    act(game, isLand('Forest'));
    act(game, isLand('Island'));
    expect(named(game, me, 'Forest').length + named(game, me, 'Island').length).toBe(2);
  });
  it('CommitCrime: Blood Hustler grows when you target an opponent', () => {
    const { game, me, opp } = setup(['Blood Hustler'], ['Lightning Bolt']);
    addMana(game, me, { R: 1 }); game.refreshPending();
    castName(game, 'Lightning Bolt', targetIs({ kind: 'player', id: opp }));
    expect(game.g.s.objects[find(game, 'Blood Hustler', me)].counters.P1P1 ?? 0).toBe(1);
  });
  it('CommitCrime: targeting your own stuff is not a crime', () => {
    const { game, me } = setup(['Blood Hustler', 'Grizzly Bears'], ['Giant Growth']);
    addMana(game, me, { G: 1 }); game.refreshPending();
    castName(game, 'Giant Growth', targetIs({ kind: 'object', id: find(game, 'Grizzly Bears', me) }));
    expect(game.g.s.objects[find(game, 'Blood Hustler', me)].counters.P1P1 ?? 0).toBe(0);
  });
  it('CombatDamageToughness: Doran makes creatures deal damage equal to toughness', () => {
    const { game, me, opp } = setup(['Doran, the Siege Tower'], []);
    const d = find(game, 'Doran, the Siege Tower', me);
    game.g.s.objects[d].sick = false; game.g.touch();
    const before = life(game, opp);
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => (pid === me ? [{ attacker: d, target: { kind: 'player', id: opp } }] : []));
    expect(before - life(game, opp)).toBe(5);
  });
});

describe('batch 33', () => {
  it('Fuse: Far // Away cast fused bounces one creature and makes the player sacrifice another', () => {
    const { game, me, opp } = setup([], ['Far // Away']);
    const a = createCardObject(game.g, c('Grizzly Bears').id, opp, 'battlefield');
    createCardObject(game.g, c('Savannah Lions').id, opp, 'battlefield');
    game.g.touch();
    addMana(game, me, { U: 1, B: 1, C: 3 }); game.refreshPending();
    act(game, (x) => x.type === 'cast' && /fused/.test(x.label));
    expect(game.g.battlefieldOf(opp).filter((o) => chars(game.g, o).types.includes('creature'))).toHaveLength(0);
    expect(namesIn(game, 'hand', opp).length + namesIn(game, 'graveyard', opp).length).toBeGreaterThanOrEqual(2);
    expect(a).toBeTruthy();
  });
  it('Cipher: Shadow Slice is encoded on a creature and recast when it deals combat damage', () => {
    const { game, me, opp } = setup(['Grizzly Bears'], ['Shadow Slice']);
    const bears = find(game, 'Grizzly Bears', me);
    game.g.s.objects[bears].sick = false; game.g.touch();
    addMana(game, me, { B: 1, C: 4 }); game.refreshPending();
    const life0 = life(game, opp);
    castName(game, 'Shadow Slice', both(targetIs({ kind: 'player', id: opp }), (d) => d.kind === 'chooseCards' && /Cipher/.test(d.prompt) ? { kind: 'cards', cards: [bears] } : undefined));
    expect(life0 - life(game, opp)).toBe(3);
    expect(namesIn(game, 'exile', me)).toContain('Shadow Slice');
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => (pid === me ? [{ attacker: bears, target: { kind: 'player', id: opp } }] : []), (d) => {
      if (d.kind === 'chooseOption' && d.options.some((o) => /yes|cast/i.test(o.id + o.label))) return { kind: 'options', ids: [d.options.find((o) => /yes|cast/i.test(o.id + o.label))!.id] };
      return targetIs({ kind: 'player', id: opp })(d);
    });
    expect(life0 - life(game, opp)).toBe(3 + 2 + 3);
  });
  it('Champion: Boggart Mob exiles a Goblin, which returns when the Mob leaves', () => {
    const { game, me } = setup(['Goblin Guide'], ['Boggart Mob', 'Unsummon']);
    addMana(game, me, { B: 1, C: 3 }); game.refreshPending();
    castName(game, 'Boggart Mob', (d) => d.kind === 'chooseCards' && /Champion/.test(d.prompt) ? { kind: 'cards', cards: [d.from[0]] } : undefined);
    expect(named(game, me, 'Boggart Mob')).toHaveLength(1);
    expect(namesIn(game, 'exile', me)).toContain('Goblin Guide');
    addMana(game, me, { U: 1 }); game.refreshPending();
    castName(game, 'Unsummon', targetIs({ kind: 'object', id: find(game, 'Boggart Mob', me) }));
    expect(named(game, me, 'Goblin Guide')).toHaveLength(1);
  });
  it('Champion: with nothing to champion, the creature is sacrificed', () => {
    const { game, me } = setup([], ['Boggart Mob']);
    addMana(game, me, { B: 1, C: 3 }); game.refreshPending();
    castName(game, 'Boggart Mob');
    expect(namesIn(game, 'graveyard', me)).toContain('Boggart Mob');
  });
  it('Conspire: Burn Trail taps two red creatures and is copied', () => {
    const { game, me, opp } = setup(['Goblin Guide', 'Raging Goblin'], ['Burn Trail']);
    addMana(game, me, { R: 1, C: 3 }); game.refreshPending();
    const life0 = life(game, opp);
    castName(game, 'Burn Trail', both(targetIs({ kind: 'player', id: opp }), (d) => d.kind === 'chooseOption' && /Conspire/.test(d.prompt) ? { kind: 'options', ids: ['yes'] } : undefined));
    expect(life0 - life(game, opp)).toBe(6);
    expect(game.g.battlefieldOf(me).filter((o) => o.tapped)).toHaveLength(2);
  });
  it('DigMultiple: Benefaction of Rhonas takes a creature and an enchantment, the rest go to the graveyard', () => {
    const { game, me } = setup([], ['Benefaction of Rhonas']);
    for (const n of ['Forest', 'Forest', 'Pacifism', 'Grizzly Bears', 'Island']) createCardObject(game.g, c(n).id, me, 'library');
    game.g.touch();
    addMana(game, me, { G: 1, C: 2 }); game.refreshPending();
    const gy = game.g.s.lists[me].graveyard.length;
    castName(game, 'Benefaction of Rhonas', (d) => d.kind === 'chooseCards' && d.min === 0 ? { kind: 'cards', cards: fitPicks(d.rule, d.from, 2) } : undefined);
    expect(namesIn(game, 'hand', me)).toEqual(expect.arrayContaining(['Grizzly Bears', 'Pacifism']));
    expect(game.g.s.lists[me].graveyard.length - gy).toBe(4);
  });
});

describe('batch 34', () => {
  it('Endure: Inspirited Vanguard puts counters or makes a Spirit token', () => {
    const { game, me } = setup([], ['Inspirited Vanguard', 'Inspirited Vanguard']);
    addMana(game, me, { G: 1, C: 4 }); game.refreshPending();
    castName(game, 'Inspirited Vanguard', (d) => d.kind === 'chooseOption' && /endures/.test(d.prompt) ? { kind: 'options', ids: ['counters'] } : undefined);
    expect(game.g.s.objects[find(game, 'Inspirited Vanguard', me)].counters.P1P1).toBe(2);
    addMana(game, me, { G: 1, C: 4 }); game.refreshPending();
    castName(game, 'Inspirited Vanguard', (d) => d.kind === 'chooseOption' && /endures/.test(d.prompt) ? { kind: 'options', ids: ['token'] } : undefined);
    const spirit = game.g.battlefieldOf(me).find((o) => chars(game.g, o).subtypes.includes('Spirit'));
    expect(spirit && chars(game.g, spirit).power).toBe(2);
  });
  it('descended: Broodrage Mycoid makes a Fungus only if a permanent card hit your graveyard', () => {
    const { game, me } = setup(['Broodrage Mycoid', 'Grizzly Bears'], []);
    const fungi = () => game.g.battlefieldOf(me).filter((o) => chars(game.g, o).name.includes('Fungus') && o.isToken).length;
    playUntil(game, (gm) => gm.g.s.activePlayer !== me);
    expect(fungi()).toBe(0);
    playUntil(game, (gm) => gm.g.s.activePlayer === me);
    const bears = find(game, 'Grizzly Bears', me);
    game.g.s.objects[bears].damage = 5; performSBA(game.g); game.g.touch(); game.refreshPending();
    playUntil(game, (gm) => gm.g.s.activePlayer !== me);
    expect(fungi()).toBe(1);
  });
  it('Read ahead: The Cruelty of Gix entering on chapter III skips I and II', () => {
    const { game, me, opp } = setup([], ['The Cruelty of Gix']);
    createCardObject(game.g, c('Grizzly Bears').id, opp, 'graveyard'); game.g.touch();
    addMana(game, me, { B: 2, C: 3 }); game.refreshPending();
    const life0 = life(game, me);
    castName(game, 'The Cruelty of Gix', (d) => d.kind === 'chooseOption' && /Read ahead/.test(d.prompt) ? { kind: 'options', ids: ['3'] } : undefined);
    expect(named(game, me, 'Grizzly Bears')).toHaveLength(1);
    expect(life(game, me)).toBe(life0);
  });
  it('Tribute: Ornitharch makes birds when tribute is refused', () => {
    const { game, me } = setup([], ['Ornitharch']);
    addMana(game, me, { W: 2, C: 3 }); game.refreshPending();
    castName(game, 'Ornitharch', (d) => d.kind === 'chooseOption' && /Tribute/.test(d.prompt) ? { kind: 'options', ids: ['no'] } : undefined);
    expect(game.g.battlefieldOf(me).filter((o) => o.isToken)).toHaveLength(2);
  });
  it('Tribute: paid tribute gives counters and no birds', () => {
    const { game, me } = setup([], ['Ornitharch']);
    addMana(game, me, { W: 2, C: 3 }); game.refreshPending();
    castName(game, 'Ornitharch', (d) => d.kind === 'chooseOption' && /Tribute/.test(d.prompt) ? { kind: 'options', ids: ['yes'] } : undefined);
    expect(game.g.battlefieldOf(me).filter((o) => o.isToken)).toHaveLength(0);
    expect(game.g.s.objects[find(game, 'Ornitharch', me)].counters.P1P1).toBe(2);
  });
});

describe('batch 35', () => {
  it('AddsCounters: mana from Biophagus makes the creature enter with an extra +1/+1 counter', () => {
    const { game, me } = setup(['Biophagus', 'Forest'], ['Grizzly Bears']);
    game.g.s.objects[find(game, 'Biophagus', me)].sick = false; game.g.touch(); game.refreshPending();
    castName(game, 'Grizzly Bears', (d) => d.kind === 'chooseOption' && /color|mana/i.test(d.prompt) ? { kind: 'options', ids: [d.options.find((o) => /G|green/i.test(o.id + o.label))?.id ?? d.options[0].id] } : undefined);
    expect(game.g.s.objects[find(game, 'Grizzly Bears', me)].counters.P1P1).toBe(1);
  });
  it('Count$ThisTurnEntered: Idol of Oblivion draws only after you created a token this turn', () => {
    const { game, me } = setup(['Idol of Oblivion'], ['Raise the Alarm']);
    const idol = find(game, 'Idol of Oblivion', me);
    const canDraw = () => actions(game).some((a) => a.type === 'activate' && a.card === idol && /Draw/i.test(a.label));
    expect(canDraw()).toBe(false);
    addMana(game, me, { W: 1, C: 1 }); game.refreshPending();
    castName(game, 'Raise the Alarm');
    expect(canDraw()).toBe(true);
  });
  it('Demonstrate: you and a chosen opponent each get a copy', () => {
    const { game, me, opp } = setup([], ['Incarnation Technique']);
    for (let i = 0; i < 12; i++) { createCardObject(game.g, c('Island').id, me, 'library'); createCardObject(game.g, c('Island').id, opp, 'library'); }
    game.g.touch();
    addMana(game, me, { B: 1, C: 4 }); game.refreshPending();
    const oppGy = game.g.s.lists[opp].graveyard.length;
    castName(game, 'Incarnation Technique', (d) => d.kind === 'chooseOption' && /Demonstrate: copy/.test(d.prompt) ? { kind: 'options', ids: ['yes'] } : undefined);
    expect(game.g.s.lists[opp].graveyard.length - oppGy).toBe(5);
    expect(game.g.s.lists[me].graveyard.filter((id) => nameOf(game, id as ObjectId) === 'Island').length).toBe(10);
  });
  it('wasDealtCombatDamageThisTurnBySource: Steel Hellkite only hits the player it damaged', () => {
    const { game, me, opp } = setup(['Steel Hellkite'], []);
    const hk = game.g.s.objects[find(game, 'Steel Hellkite', me)];
    const sol = createCardObject(game.g, c('Sol Ring').id, opp, 'battlefield');
    const spec = 'Permanent.nonLand+ControlledBy Player.wasDealtCombatDamageThisTurnBySource';
    expect(matchesFilter(filterCtxFor(game.g, me, hk), spec, sol)).toBe(false);
    (game.g.s.turnInfo.tally ??= {})[`cdmgby:${hk.id}:${opp}`] = 1;
    expect(matchesFilter(filterCtxFor(game.g, me, hk), spec, sol)).toBe(true);
  });
  it('GainControlVariant: Homeward Path returns creatures to their owners', () => {
    const { game, me, opp } = setup(['Homeward Path'], []);
    const bear = createCardObject(game.g, c('Grizzly Bears').id, opp, 'battlefield');
    bear.controller = me; game.g.touch(); game.refreshPending();
    const hp = find(game, 'Homeward Path', me);
    act(game, (a) => a.type === 'activate' && a.card === hp && /control/i.test(a.label));
    expect(game.g.s.objects[bear.id].controller).toBe(opp);
  });
  it('Fog Bank: combat damage to and from it is prevented, other damage is not', () => {
    const { game, me } = setup(['Fog Bank'], []);
    const fb = find(game, 'Fog Bank', me);
    const run = (combat: boolean) => { const it = dealDamage(game.g, null, { kind: 'object', id: fb }, 1, { combat }); let r = it.next(); while (!r.done) r = it.next(undefined as never); return r.value; };
    expect(run(true)).toBe(0);
    expect(run(false)).toBe(1);
  });
  it('Count$UrzaLands: Urza\'s Tower makes 3 only with Mine and Power-Plant', () => {
    const { game, me } = setup(["Urza's Tower", "Urza's Mine"], []);
    const tower = game.g.s.objects[find(game, "Urza's Tower", me)];
    const ctx = { g: game.g, controller: me, source: tower } as never;
    expect(evalNum(ctx, 'Count$UrzaLands.3.1')).toBe(1);
    createCardObject(game.g, c("Urza's Power Plant").id, me, 'battlefield');
    expect(evalNum(ctx, 'Count$UrzaLands.3.1')).toBe(3);
  });
  it('Count$MostCardName counts the largest group of same-named permanents', () => {
    const { game, me } = setup(['Island', 'Island', 'Forest'], []);
    const ctx = { g: game.g, controller: me, source: game.g.s.objects[find(game, 'Forest', me)] } as never;
    expect(evalNum(ctx, 'Count$MostCardName Land.YouCtrl')).toBe(2);
  });
  it('Count$DevotionDual counts hybrid symbols once', () => {
    const { game, me } = setup(['Kitchen Finks', 'Grizzly Bears', 'Savannah Lions'], []);
    const ctx = { g: game.g, controller: me, source: game.g.s.objects[find(game, 'Grizzly Bears', me)] } as never;
    expect(evalNum(ctx, 'Count$DevotionDual.Green.White')).toBe(4);
  });
  it('Count$ThisTurnActivated counts abilities activated this turn by matching sources', () => {
    const { game, me } = setup(['Sol Ring'], []);
    const ring = find(game, 'Sol Ring', me);
    const ctx = { g: game.g, controller: me, source: game.g.s.objects[ring] } as never;
    expect(evalNum(ctx, 'Count$ThisTurnActivated_Activated.Artifact+YouCtrl+inZoneBattlefield')).toBe(0);
    game.g.s.turnInfo.activatedLog = [{ id: ring, controller: me, loyalty: false, equip: false }];
    expect(evalNum(ctx, 'Count$ThisTurnActivated_Activated.Artifact+YouCtrl+inZoneBattlefield')).toBe(1);
    expect(evalNum(ctx, 'Count$ThisTurnActivated_Activated.Equip+YouCtrl')).toBe(0);
  });
});
