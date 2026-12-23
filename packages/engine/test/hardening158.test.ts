// Hardening batch 158: card settings the engine silently ignored.
import { legalTargetsFor } from '../src/targeting.js';
import { chooseTargetsFor, collectNeeds } from '../src/targeting.js';
import { ctxFor } from '../src/resolve.js';
import { totalCastSlots } from '../src/cast.js';
import { parseManaCost } from '../src/mana.js';
import { runChain } from '../src/resolve.js';
import { attackTargetsFor } from '../src/combat.js';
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

describe("can't attack unless the defending player ...", () => {
  const cases: [string, string[], string[], string[]][] = [
    // attacker, my extra board, defender board that allows the attack, defender board that forbids it
    ['Armored Galleon', [], ['Island'], ['Forest']],
    ['Branded Brawlers', [], [], ['Forest']],
    ['Monstrous Hound', ['Forest', 'Forest'], ['Forest'], ['Forest', 'Forest', 'Forest']],
    ['Goblin Mutant', [], ['Grizzly Bears'], ['Hill Giant']],
  ];
  for (const [name, mine, ok, bad] of cases) {
    it(name, () => {
      for (const [board, can] of [[ok, true], [bad, false]] as const) {
        const { game, me, opp } = setup([name, ...mine], [], [...board]);
        const c = find(game, name, me);
        expect(attackTargetsFor(game.g, game.g.s.objects[c]).some((t) => t.id === opp)).toBe(can);
      }
    });
  }
  it('poisoned and monarch defenders', () => {
    for (const [name, make] of [['Chained Throatseeker', (g: GameImpl, p: PlayerId) => { g.g.player(p).poison = 1; }], ['Crown-Hunter Hireling', (g: GameImpl, p: PlayerId) => { g.g.s.monarch = p; }]] as const) {
      const { game, me, opp } = setup([name], []);
      const c = game.g.s.objects[find(game, name, me)];
      expect(attackTargetsFor(game.g, c)).toEqual([]);
      make(game, opp);
      expect(attackTargetsFor(game.g, c).map((t) => t.id)).toContain(opp);
    }
  });
});

describe('"counter target spell that targets ..."', () => {
  // an opposing spell aimed at me, at their own creature, or at mine
  const offers = (params: Record<string, string>, aim: 'me' | 'theirs' | 'mine', twice = false) => {
    const { game, me, opp } = setup(['Grizzly Bears'], [], ['Grizzly Bears'], ['Lightning Bolt']);
    const bolt = put(game, opp, 'Lightning Bolt', 'hand');
    const ref = aim === 'me' ? { kind: 'player', id: me } as const : { kind: 'object', id: find(game, 'Grizzly Bears', aim === 'mine' ? me : opp) } as const;
    game.g.s.stack.push({ id: bolt, kind: 'spell', controller: opp, sourceId: bolt, targets: { '': twice ? [ref, ref] : [ref] } } as never);
    const ctx = { g: game.g, controller: me, sourceName: 'test', svars: {}, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    return legalTargetsFor(ctx, { kind: 'SP', api: 'Counter', params: { TargetType: 'Spell', ValidTgts: 'Card', ...params }, raw: '' }).some((t) => t.id === bolt);
  };
  it('you', () => {
    expect(offers({ TargetValidTargeting: 'You' }, 'me')).toBe(true);
    expect(offers({ TargetValidTargeting: 'You' }, 'theirs')).toBe(false);
  });
  it('a permanent you control', () => {
    const p = { TargetValidTargeting: 'Permanent.YouCtrl+inRealZoneBattlefield' };
    expect(offers(p, 'mine')).toBe(true);
    expect(offers(p, 'theirs')).toBe(false);
    expect(offers(p, 'me')).toBe(false);
  });
  it('a creature or a player', () => {
    const p = { TargetValidTargeting: 'Permanent.inRealZoneBattlefield,Player' };
    for (const aim of ['me', 'mine', 'theirs'] as const) expect(offers(p, aim)).toBe(true);
  });
  it('single target', () => {
    expect(offers({ TargetType: 'Spell.numTargets EQ1' }, 'me')).toBe(true);
    expect(offers({ TargetType: 'Spell.numTargets EQ1' }, 'me', true)).toBe(false);
    expect(offers({ TargetType: 'Spell.singleTarget+IsTargeting You' }, 'theirs')).toBe(false);
  });
});

describe('UnlessResolveSubs', () => {
  const life = (subs: string | undefined, pay: boolean, switched = false) => {
    const { game, me } = setup(['Forest', 'Forest'], []);
    addMana(game, me, { C: 2 }); game.refreshPending();
    const start = game.g.player(me).life;
    const ctx = { g: game.g, controller: me, sourceName: 'test', svars: { Sub: 'DB$ GainLife | Defined$ You | LifeAmount$ 1' }, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const params: Record<string, string> = { Defined: 'You', LifeAmount: '10', UnlessCost: '2', UnlessPayer: 'You', SubAbility: 'Sub', ...(subs ? { UnlessResolveSubs: subs } : {}), ...(switched ? { UnlessSwitched: 'True' } : {}) };
    const gen = runChain(ctx, { kind: 'DB', api: 'GainLife', params, raw: '' });
    let r = gen.next();
    while (!r.done) { const d = r.value as { kind: string }; r = gen.next((d.kind === 'payMana' ? { kind: 'payMana', auto: true } : { kind: 'options', ids: [pay ? 'yes' : 'no'] }) as never); }
    return game.g.player(me).life - start;
  };
  it('"unless" cost', () => {
    expect([life(undefined, true), life(undefined, false)]).toEqual([1, 11]);
    expect([life('WhenPaid', true), life('WhenPaid', false)]).toEqual([1, 10]);
    expect([life('WhenNotPaid', true), life('WhenNotPaid', false)]).toEqual([0, 11]);
  });
  it('"if you pay" cost', () => {
    expect([life(undefined, true, true), life(undefined, false, true)]).toEqual([11, 1]);
    expect([life('WhenPaid', true, true), life('WhenPaid', false, true)]).toEqual([11, 0]);
  });
});

describe('coloured cost reductions', () => {
  const cost = (source: string, spell: string, mana: string) => {
    const { game, me } = setup([source], [spell]);
    const obj = game.g.s.objects[game.g.s.lists[me].hand.find((id) => nameOf(game, id) === spell)!];
    const slots = totalCastSlots(game.g, me, { obj, slots: parseManaCost(mana).slots } as never, 0);
    return slots.map((s) => (s.t === 'color' ? s.c : s.t === 'generic' ? String(s.n) : s.t)).sort().join('');
  };
  it('Edgewalker strikes only coloured mana', () => {
    expect(cost('Edgewalker', 'Mother of Runes', '{2}{W}{B}')).toBe('2');
    expect(cost('Edgewalker', 'Mother of Runes', '{2}{G}')).toBe('2G');
    expect(cost('Edgewalker', 'Grizzly Bears', '{2}{W}')).toBe('2W');
  });
  it('a plain "{R} less" also takes generic mana when there is no {R}', () => {
    expect(cost('Goblin Influx Array', 'Mogg Fanatic', '{2}{R}')).toBe('2');
    expect(cost('Goblin Influx Array', 'Mogg Fanatic', '{2}{B}')).toBe('1B');
  });
  it('without that restriction an absent colour comes off the generic cost', () => {
    expect(cost('Ragemonger', 'Grizzly Bears', '{2}{B}{R}')).toBe('2BR');
    expect(cost('Nightscape Familiar', 'Grizzly Bears', '{2}{G}')).toBe('2G');
  });
});

describe('restrictions between targets', () => {
  // picks the named permanents for each clause of the card's spell; returns what ends up targeted, or null / 'fail'
  const run158 = (card: string, mine: string[], theirs: string[], picks: string[]) => {
    const { game, me, opp } = setup(mine, [], theirs);
    const def = game.g.s.objects[put(game, me, card, 'hand')];
    const face = chars(game.g, def);
    const root = face.abilities.find((a) => a.kind === 'SP')!;
    const ctx = ctxFor(game.g, { controller: me, source: def, svars: face.svars });
    const needs = collectNeeds(ctx, root);
    const id = (n: string) => game.g.s.battlefield.find((i) => nameOf(game, i) === n)!;
    let k = 0;
    const offered: string[][] = [];
    const gen = chooseTargetsFor(ctx, needs, true);
    let r = gen.next();
    while (!r.done) {
      const d = r.value as { specs: { id: string; legal: { id: string }[]; max: number }[] };
      const targets = Object.fromEntries(d.specs.map((s) => { offered.push(s.legal.map((t) => nameOf(game, t.id))); return [s.id, picks.splice(0, s.max).map((n) => ({ kind: 'object', id: id(n) }))]; }));
      r = gen.next({ kind: 'targets', targets } as never);
    }
    void k; void opp;
    const v = r.value;
    return { offered, got: v === null || v === 'fail' ? v : Object.values(v).flat().map((t) => nameOf(game, t.id)) };
  };
  it('a second permanent sharing a type with the first', () => {
    const r = run158('Legerdemain', ['Sol Ring'], ['Grizzly Bears', 'Mind Stone'], ['Sol Ring', 'Mind Stone']);
    expect(r.got).toEqual(['Sol Ring', 'Mind Stone']);
    expect(r.offered[1] ?? ['Mind Stone']).not.toContain('Grizzly Bears');
  });
});

describe('XMax', () => {
  it('Soul Immolation: X is capped by the greatest toughness among your creatures', () => {
    const { game, me } = setup(['Hill Giant', 'Grizzly Bears'], ['Soul Immolation']);
    addMana(game, me, { R: 3, C: 9 }); game.refreshPending();
    let max = -1;
    castName(game, 'Soul Immolation', ((d: { kind: string; max?: number }) => { if (d.kind === 'chooseNumber') max = d.max!; return undefined; }) as never);
    expect(max).toBe(3);
  });
});

describe('additional costs from RaiseCost lines', () => {
  const inZone = (game: GameImpl, me: PlayerId, zone: 'graveyard' | 'exile' | 'hand', name: string) => game.g.s.lists[me][zone].some((i) => nameOf(game, i) === name);
  const bf = (game: GameImpl, name: string) => game.g.s.battlefield.some((i) => nameOf(game, i) === name);
  const cast = (board: string[], hand: string[], theirs: string[] = []) => {
    const t = setup(board, hand, theirs);
    addMana(t.game, t.me, { W: 4, U: 4, B: 4, R: 4, G: 4, C: 9 }); t.game.refreshPending();
    return t;
  };
  const offered = (game: GameImpl, name: string) => actions(game).some((a) => a.type === 'cast' && !!a.card && nameOf(game, a.card as ObjectId) === name);
  it('Grafted Identity sacrifices a creature', () => {
    expect(offered(cast([], ['Grafted Identity'], ['Hill Giant']).game, 'Grafted Identity')).toBe(false);
    const { game, me } = cast(['Grizzly Bears'], ['Grafted Identity'], ['Hill Giant']);
    castName(game, 'Grafted Identity');
    settleNow(game);
    expect(inZone(game, me, 'graveyard', 'Grizzly Bears')).toBe(true);
  });
  it('Champion of the Weird exiles the beheld Goblin and gives it back', () => {
    expect(offered(cast([], ['Champion of the Weird']).game, 'Champion of the Weird')).toBe(false);
    const { game, me } = cast(['Mogg Fanatic'], ['Champion of the Weird']);
    castName(game, 'Champion of the Weird');
    settleNow(game);
    expect(inZone(game, me, 'exile', 'Mogg Fanatic')).toBe(true);
    expect(bf(game, 'Champion of the Weird')).toBe(true);
    addMana(game, me, {});
    run(game, me, find(game, 'Champion of the Weird', me), 'Destroy', { Defined: 'Self' });
    settleNow(game);
    expect(inZone(game, me, 'hand', 'Mogg Fanatic')).toBe(true);
  });
  it('Close Encounter uses the chosen creature', () => {
    expect(offered(cast([], ['Close Encounter'], ['Hill Giant']).game, 'Close Encounter')).toBe(false);
    const { game, opp } = cast(['Hill Giant'], ['Close Encounter'], ['Grizzly Bears']);
    const bears = find(game, 'Grizzly Bears', opp);
    castName(game, 'Close Encounter', targetIs({ kind: 'object', id: bears }));
    settleNow(game);
    expect(game.g.s.battlefield).not.toContain(bears);
  });
  it('Drought: a Swamp for each black mana symbol', () => {
    expect(offered(cast(['Drought', 'Swamp'], ['Hypnotic Specter']).game, 'Hypnotic Specter')).toBe(false);
    const { game } = cast(['Drought', 'Swamp', 'Swamp', 'Swamp'], ['Hypnotic Specter']);
    castName(game, 'Hypnotic Specter');
    settleNow(game);
    expect(game.g.s.battlefield.filter((i) => nameOf(game, i) === 'Swamp').length).toBe(1);
  });
});

describe('blight X as an additional cost', () => {
  it('Soul Immolation puts the counters and deals that much damage', () => {
    const { game, me, opp } = setup(['Hill Giant'], ['Soul Immolation'], ['Grizzly Bears']);
    addMana(game, me, { R: 3, C: 9 }); game.refreshPending();
    const life = game.g.player(opp).life;
    const giant = find(game, 'Hill Giant', me);
    castName(game, 'Soul Immolation', ((d: { kind: string }) => (d.kind === 'chooseNumber' ? { kind: 'number', value: 2 } : undefined)) as never);
    settleNow(game);
    expect(game.g.s.objects[giant].counters.M1M1).toBe(2);
    expect(game.g.player(opp).life).toBe(life - 2);
    expect(game.g.s.battlefield.some((i) => nameOf(game, i) === 'Grizzly Bears')).toBe(false);
  });
});
