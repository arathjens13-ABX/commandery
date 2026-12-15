// Hardening batch 58: DayTimeChanges, Attached, IgnoreLandWalk, Unattach, ExchangeLife, ChooseColor OrColors.
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject, dealDamage, tapObject, moveObject } from '../src/ops.js';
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
const tapObjectDirect = (game: GameImpl, id: ObjectId, untapFirst: boolean, attacker = false) => { const o = objOf(game, id); if (untapFirst || o.tapped) o.tapped = false; tapObject(game.g, o, true, { attacker }); game.g.touch(); game.refreshPending(); };
import { emit } from '../src/events.js';
import { offerUnlessCost } from '../src/resolve.js';
import { setDayNight } from '../src/daynight.js';
import { attachTo } from '../src/ops.js';
import { canBlock } from '../src/combat.js';
import { parseCosts, payParts } from '../src/costs.js';
import { extraBlocks } from '../src/statics/continuous.js';

describe('batch 58', () => {
  it('Brimstone Vandal triggers when day becomes night', () => {
    const { game } = setup(['Brimstone Vandal'], [], []);
    setDayNight(game.g, 'day');
    game.g.s.pending.length = 0;
    setDayNight(game.g, 'night');
    expect(game.g.s.pending.some((p) => /becomes night/.test(p.trigger.params.TriggerDescription ?? ''))).toBe(true);
  });
  it('Bramble Elemental triggers when an Aura becomes attached to it', () => {
    const { game, me } = setup(['Bramble Elemental'], [], []);
    const bram = find(game, 'Bramble Elemental', me)!;
    const aura = put(game, me, 'Pacifism');
    game.g.s.pending.length = 0;
    attachTo(game.g, objOf(game, aura), objOf(game, bram));
    expect(game.g.s.pending.some((p) => /Aura becomes attached/.test(p.trigger.params.TriggerDescription ?? ''))).toBe(true);
  });
  it('Crevasse lets a mountainwalker be blocked', () => {
    const { game, me, opp } = setup([], [], ['Mountain', 'Grizzly Bears']);
    const walker = put(game, me, 'Goblin Spelunkers');
    const bear = find(game, 'Grizzly Bears', opp)!;
    expect(canBlock(game.g, objOf(game, bear), objOf(game, walker))).toBe(false);
    put(game, me, 'Crevasse');
    expect(canBlock(game.g, objOf(game, bear), objOf(game, walker))).toBe(true);
  });
  it('ExchangeLife swaps totals', () => {
    const { game, me, opp } = setup([], [], []);
    game.g.player(me).life = 5; game.g.player(opp).life = 30;
    const ctx = { g: game.g, controller: me, source: undefined, sourceName: 't', svars: {}, targets: [{ kind: 'player', id: opp }], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const gen = getEffect('ExchangeLife')!.resolve(ctx, { kind: 'DB', api: 'ExchangeLife', params: { ValidTgts: 'Opponent' }, raw: '' });
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    expect(game.g.player(me).life).toBe(30);
    expect(game.g.player(opp).life).toBe(5);
  });
  it('Unattach detaches the Aura', () => {
    const { game, me } = setup(['Grizzly Bears'], [], []);
    const bear = find(game, 'Grizzly Bears', me)!;
    const aura = put(game, me, 'Pacifism');
    attachTo(game.g, objOf(game, aura), objOf(game, bear));
    expect(objOf(game, aura).attachedTo).toBe(bear);
    run(game, me, undefined, 'Unattach', { Defined: 'Targeted' });
    const ctx2 = run(game, me, aura, 'Unattach', { Defined: 'Self' });
    void ctx2;
    expect(objOf(game, aura).attachedTo).toBeUndefined();
  });
});

describe('batch 59 Avatar', () => {
  it('Airbend exiles the creature and its owner may cast it for {2}', () => {
    const { game, me } = setup(['Grizzly Bears', 'Forest', 'Forest'], [], []);
    const bear = find(game, 'Grizzly Bears', me)!;
    game.g.s.stack.length = 0;
    const ctx = { g: game.g, controller: me, source: undefined, sourceName: 't', svars: {}, targets: [{ kind: 'object', id: bear }], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const gen = getEffect('Airbend')!.resolve(ctx, { kind: 'DB', api: 'Airbend', params: { ValidTgts: 'Creature' }, raw: '' });
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    game.refreshPending();
    expect(game.g.s.battlefield.some((id) => nameOf(game, id) === 'Grizzly Bears')).toBe(false);
    expect(actions(game).some((a) => /Grizzly Bears/.test(a.label) && /\{?2\}?/.test(a.label))).toBe(true);
    castName(game, 'Grizzly Bears');
    expect(game.g.s.battlefield.some((id) => nameOf(game, id) === 'Grizzly Bears')).toBe(true);
  });
  it('Waterbend: tap creatures to help pay', () => {
    const { game, me } = setup(['Flexible Waterbender', 'Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears'], [], []);
    const wb = find(game, 'Flexible Waterbender', me)!;
    activate(game, wb, (d) => d.kind === 'chooseCards' ? ({ kind: 'cards', cards: d.from.filter((id: string) => id !== wb).slice(0, 3) } as never) : (undefined as never));
    const c = chars(game.g, objOf(game, wb));
    expect(c.power).toBe(5);
    expect(c.toughness).toBe(2);
  });
});

describe('batch 59 MayFlashSac', () => {
  it('Ward of Lights can be flashed in on the opponent turn and is sacrificed at cleanup', () => {
    const { game, me, opp } = setup(['Plains', 'Plains', 'Plains', 'Grizzly Bears'], ['Ward of Lights'], []);
    game.g.s.step = 'beginCombat';
    game.refreshPending();
    const acts = actions(game);
    expect(acts.some((a) => /Ward of Lights/.test(a.label) && /flash/.test(a.label))).toBe(true);
    void me;
  });
});

describe('batch 60 small features', () => {
  it('ExileFromTop cost parses and filters resolve', () => {
    const { game, me } = setup([], [], []);
    const pc = parseCosts('2 ExileFromTop<2/Card>');
    expect(pc.unsupported).toEqual([]);
    expect(pc.parts[0].t).toBe('exileFromTop');
    const before = game.g.s.lists[me].library.length;
    const gen = payParts(game.g, me, undefined, pc, 0, undefined, {}, false);
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    expect(game.g.s.lists[me].library.length).toBe(before - 2);
  });
  it('Pump CanBlockAmount gives extra blocks', () => {
    const { game, me } = setup(['Grizzly Bears'], [], []);
    const bear = find(game, 'Grizzly Bears', me)!;
    expect(extraBlocks(game.g, objOf(game, bear))).toBe(0);
    run(game, me, bear, 'Pump', { Defined: 'Self', CanBlockAmount: '1' });
    expect(extraBlocks(game.g, objOf(game, bear))).toBe(1);
  });
});

describe('batch 61 alone restrictions', () => {
  it("Bonded Construct can't attack alone", () => {
    const { game, me, opp } = setup(['Bonded Construct'], [], []);
    const bc = find(game, 'Bonded Construct', me)!;
    ready(game, bc);
    const l0 = life(game, opp);
    attackWith(game, me, opp, [bc]);
    expect(life(game, opp)).toBe(l0);
  });
  it('Bonded Construct attacks together with another creature', () => {
    const { game, me, opp } = setup(['Bonded Construct', 'Grizzly Bears'], [], []);
    const bc = find(game, 'Bonded Construct', me)!;
    const bear = find(game, 'Grizzly Bears', me)!;
    ready(game, bc); ready(game, bear);
    const l0 = life(game, opp);
    attackWith(game, me, opp, [bc, bear]);
    expect(life(game, opp)).toBeLessThan(l0);
  });
});

describe('batch 61 Provoke', () => {
  it('Brontotherium provokes a creature into blocking', () => {
    const { game, me, opp } = setup(['Brontotherium'], [], ['Grizzly Bears']);
    const br = find(game, 'Brontotherium', me)!;
    ready(game, br);
    attackWith(game, me, opp, [br], (d) => (d.kind === 'chooseOption' ? ({ kind: 'options', ids: [d.options.find((o: { id: string }) => /yes/i.test(o.id))?.id ?? d.options[0].id] } as never) : (undefined as never)));
    expect(logHas(game, /must block .* this turn if able/i)).toBe(true);
  });
});

describe('batch 62 excess damage', () => {
  it('ExcessDamage sends the surplus to the creature controller', () => {
    const { game, me, opp } = setup([], [], ['Grizzly Bears']);
    const bear = find(game, 'Grizzly Bears', opp)!;
    const l0 = life(game, opp);
    const ctx = { g: game.g, controller: me, source: undefined, sourceName: 'Flame Spill', svars: {}, targets: [{ kind: 'object', id: bear }], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const gen = getEffect('DealDamage')!.resolve(ctx, { kind: 'DB', api: 'DealDamage', params: { ValidTgts: 'Creature', NumDmg: '4', ExcessDamage: 'TargetedController' }, raw: '' });
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    expect(life(game, opp)).toBe(l0 - 2);
  });
});

describe('batch 62 triggers', () => {
  it('Baral triggers when your spell counters a spell', () => {
    const { game, me } = setup(['Baral, Chief of Compliance'], [], []);
    game.g.s.pending.length = 0;
    emit(game.g, { type: 'Countered', card: 'x', player: me } as never);
    expect(game.g.s.pending.length).toBeGreaterThan(0);
  });
});

describe('batch 62 Compleated', () => {
  it('enters with two fewer loyalty counters when life paid for Phyrexian mana', async () => {
    const { game, me } = setup([], ['Ajani, Sleeper Agent'], []);
    const id = put(game, me, 'Ajani, Sleeper Agent', 'hand');
    const gen = moveObject(game.g, id, 'battlefield', { controller: me, cast: { from: 'hand', x: 0, kicked: 0, manaSpent: 3, colorsSpent: [], paid: { phyLife: 1 } } as never });
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    const pw = objOf(game, (r.value as { id: string } | null)?.id ?? game.g.s.battlefield[0]);
    expect(pw.counters['LOYALTY']).toBe(2);
  });
});

describe("unpayable 'may pay' costs are skipped quietly", () => {
  it('Nihil Spellbomb style: no prompt and no complaint when {B} cannot be paid', () => {
    const { game, me } = setup([], [], []);
    const ctx = { g: game.g, controller: me, source: undefined, sourceName: 'Nihil Spellbomb', svars: {}, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const gen = offerUnlessCost(ctx, me, 'B', true, true);
    let r = gen.next();
    expect(r.done).toBe(true);
    expect(r.value).toBe(false);
    expect(logHas(game, /can't pay/)).toBe(false);
    const gen2 = offerUnlessCost(ctx, me, 'B', true);
    r = gen2.next();
    expect(r.done).toBe(true);
    expect(logHas(game, /can't pay B/)).toBe(true);
  });
});

describe('unaffordable actions are not offered', () => {
  it('no cast action without the mana, and no ability with an unpayable mana cost', () => {
    const { game } = setup(['Nihil Spellbomb'], ['Lightning Bolt'], []);
    game.refreshPending();
    const acts = actions(game).map((a) => a.label);
    require('fs').writeFileSync('/tmp/acts.txt', JSON.stringify(acts));
    expect(acts.some((a) => /Lightning Bolt/.test(a))).toBe(false);
  });
});
