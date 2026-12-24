// Hardening batch 188: cards the bot games still handed to the player.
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
const settle = (game: GameImpl, answer?: Answer) => playUntil(game, (gm) => gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0, undefined, answer);
const names = (game: GameImpl, ids: readonly string[]) => ids.map((i) => nameOf(game, i as ObjectId));
const noManual = (game: GameImpl) => expect(game.g.manualReasons.map((m) => `${m.source}: ${m.why}`)).toEqual([]);

describe('Halana, Kessig Ranger', () => {
  it('the entering creature deals damage equal to its power', () => {
    const { game, me, opp } = setup(['Halana, Kessig Ranger', 'Forest', 'Forest'], [], ['Craw Wurm']);
    const wurm = named(game, opp, 'Craw Wurm')[0];
    castFree(game, me, 'Grizzly Bears', both(yes, targetIs({ kind: 'object', id: wurm }))); settle(game, both(yes, targetIs({ kind: 'object', id: wurm })));
    noManual(game);
    expect(game.g.s.objects[wurm].damage).toBe(2);
  });
});

describe('Contempt', () => {
  it('returns itself and the attacking creature at end of combat', () => {
    const { game, me, opp } = setup(['Grizzly Bears'], []);
    const bears = ready(game, find(game, 'Grizzly Bears', me));
    castFree(game, me, 'Contempt', targetIs({ kind: 'object', id: bears })); settle(game);
    attackWith(game, me, opp, [bears]);
    noManual(game);
    expect(named(game, me, 'Grizzly Bears').length + named(game, me, 'Contempt').length).toBe(0);
    expect(names(game, game.g.s.lists[me].hand)).toEqual(expect.arrayContaining(['Contempt']));
  });
});

describe('Infinite Authority', () => {
  it('destroys a small blocker at end of combat and grows the enchanted creature', () => {
    const { game, me, opp } = setup(['Llanowar Elves'], [], ['Wall of Wood']);
    const elf = ready(game, find(game, 'Llanowar Elves', me));
    castFree(game, me, 'Infinite Authority', targetIs({ kind: 'object', id: elf })); settle(game);
    const wall = named(game, opp, 'Wall of Wood')[0];
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (_gm, pid) => (pid === me ? [{ attacker: elf, target: { kind: 'player', id: opp } }] : []), (d) => (d.kind === 'declareBlockers' ? ({ kind: 'blockers', blocks: [{ blocker: wall, attacker: elf }] } as never) : undefined));
    noManual(game);
    expect(named(game, opp, 'Wall of Wood').length).toBe(0);
    expect(game.g.s.objects[elf].counters.P1P1).toBe(1);
  });
});

const manual = noManual;
describe('World War Hulk', () => {
  it('makes exactly one red or green creature spell free', () => {
    const { game, me } = setup([], ['World War Hulk', 'Craw Wurm', 'Craw Wurm']);
    addMana(game, me, { G: 2, C: 3 }); game.refreshPending();
    castName(game, 'World War Hulk'); settle(game);
    manual(game);
    const free = () => actions(game).filter((a) => a.type === 'cast' && /Craw Wurm/.test(a.label)).length;
    expect(free()).toBeGreaterThan(0);
    castName(game, 'Craw Wurm'); settle(game);
    expect(named(game, me, 'Craw Wurm').length).toBe(1);
    expect(free()).toBe(0);
  });
});

describe('Chiss-Goria, Forge Tyrant', () => {
  it('the artifact cast from among the exiled cards has affinity', () => {
    const { game, me, opp } = setup(['Chiss-Goria, Forge Tyrant', 'Sol Ring', 'Mind Stone'], [], [], ['Forest', 'Forest', 'Forest', 'Forest', 'Hedron Archive']);
    const g1 = ready(game, find(game, 'Chiss-Goria, Forge Tyrant', me));
    let cast = false;
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (_gm, pid) => (pid === me ? [{ attacker: g1, target: { kind: 'player', id: opp } }] : []), (d, gm) => {
      if (d.kind !== 'priority' || cast) return undefined;
      const a = d.actions.find((x) => x.type === 'cast' && /Hedron Archive/.test(x.label));
      if (!a || gm.g.s.stack.length) return undefined;
      cast = true;
      return { kind: 'action', actionId: a.id };
    });
    manual(game);
    expect(cast).toBe(true);
    expect(named(game, me, 'Hedron Archive').length).toBe(1);
  });
});

describe('batch 188 values', () => {
  it('Blazing Effigy adds the damage other Effigies dealt it', () => {
    const { game, me, opp } = setup(['Blazing Effigy', 'Blazing Effigy'], [], ['Craw Wurm']);
    const [a, b] = named(game, me, 'Blazing Effigy');
    const wurm = named(game, opp, 'Craw Wurm')[0] as ObjectId;
    run(game, me, a as ObjectId, 'DealDamage', { Defined: 'Valid Creature.Other+namedBlazing_Effigy', NumDmg: '3' });
    sba(game); settle(game, targetIs({ kind: 'object', id: wurm }));
    void b;
    manual(game);
    // 3 + 3 is lethal on the 6/4 Wurm
    expect(named(game, opp, 'Craw Wurm')).toEqual([]);
    expect(logHas(game, /Blazing Effigy deals 6 damage/)).toBe(true);
  });
  it('Tangled Colony makes a Rat per damage', () => {
    const { game, me } = setup(['Tangled Colony'], []);
    const t = find(game, 'Tangled Colony', me);
    run(game, me, t, 'DealDamage', { Defined: 'Self', NumDmg: '4' });
    sba(game); settle(game);
    manual(game);
    expect(tokens(game, me).length).toBe(4);
  });
  it('Memoricide-style zone counts, Barroom Brawl neighbours', () => {
    const { game, me, opp } = setup([], ['Forest'], [], ['Forest'], 3);
    put(game, me, 'Forest', 'graveyard');
    const ctx = { g: game.g, controller: me, svars: {}, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], scratch: {}, depth: 0 } as never;
    expect(evalNum(ctx, 'Count$ValidGraveyard,Hand,Library Card.YouOwn')).toBe(game.g.s.lists[me].library.length + game.g.s.lists[me].hand.length + 1);
    void opp;
  });
  it('Plague of Vermin gives each player a Rat per 1 life paid', () => {
    const { game, me, opp } = setup([], ['Plague of Vermin']);
    let asked = 0;
    const pay: Answer = (d, gm) => {
      if (d.kind === 'chooseNumber' || (d.kind === 'chooseOption' && d.options.every((o) => /^\d+$/.test(o.id)))) { const who = pend(gm).player; const n = who === me ? 2 : 1; void asked; asked++; return (d.kind === 'chooseNumber' ? { kind: 'number', value: asked <= 2 ? n : 0 } : { kind: 'options', ids: [String(asked <= 2 ? n : 0)] }) as never; }
      return undefined;
    };
    castFree(game, me, 'Plague of Vermin', pay); settle(game, pay);
    manual(game);
    expect([tokens(game, me).length, tokens(game, opp).length]).toEqual([2, 1]);
  });
  it('Mizzix\'s Mastery overloaded copies every instant and sorcery in the graveyard', () => {
    const { game, me, opp } = setup([], ["Mizzix's Mastery"]);
    put(game, me, 'Lightning Bolt', 'graveyard'); put(game, me, 'Divination', 'graveyard');
    addMana(game, me, { R: 3, C: 5 }); game.refreshPending();
    const hand = game.g.s.lists[me].hand.length;
    act(game, (x) => x.type === 'cast' && /overload/i.test(x.label), both(yes, targetIs({ kind: 'player', id: opp })));
    settle(game, both(yes, targetIs({ kind: 'player', id: opp })));
    manual(game);
    expect(life(game, opp)).toBe(37);
    expect(game.g.s.lists[me].hand.length).toBe(hand - 1 + 2);
  });
  it('Protection from a chosen card type', () => {
    const { game, me } = setup(['Grizzly Bears'], []);
    const bears = find(game, 'Grizzly Bears', me);
    run(game, me, bears, 'Protection', { Defined: 'Self', Gains: 'Choice', Choices: 'CardType' });
    game.g.touch();
    expect(chars(game.g, objOf(game, bears)).keywords.join(' ')).toMatch(/Protection from artifact/i);
    expect(hasProtectionFrom(game.g, objOf(game, bears), objOf(game, put(game, me, 'Sol Ring')))).toBe(true);
  });
});

describe('The Serpent Society ward', () => {
  for (const pay of [true, false]) {
    it(pay ? 'paying gives five poison and the spell resolves' : 'declining counters the spell', () => {
      const { game, me } = setup([], ['Lightning Bolt'], ['The Serpent Society']);
      const snake = find(game, 'The Serpent Society');
      addMana(game, me, { R: 1 }); game.refreshPending();
      const a: Answer = both(targetIs({ kind: 'object', id: snake }), (d) => (d.kind === 'chooseOption' && d.options.some((o) => o.id === 'yes') ? { kind: 'options', ids: [pay ? 'yes' : 'no'] } : undefined));
      castName(game, 'Lightning Bolt', a); settle(game, a);
      noManual(game);
      expect(game.g.player(me).poison).toBe(pay ? 5 : 0);
      expect(logHas(game, /Lightning Bolt is countered|counters .*Lightning Bolt/i)).toBe(!pay);
    });
  }
});

describe('Ulalek, Fused Atrocity', () => {
  it('copies the Eldrazi spell and the other abilities', () => {
    const { game, me } = setup(['Ulalek, Fused Atrocity'], ['Ulamog\'s Crusher'], [], ['Forest', 'Forest', 'Forest']);
    addMana(game, me, { C: 10 }); game.refreshPending();
    castName(game, "Ulamog's Crusher", yes); settle(game, yes);
    noManual(game);
    expect(named(game, me, "Ulamog's Crusher").length).toBe(2);
  });
});
