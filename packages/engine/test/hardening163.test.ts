// Hardening batch 163.
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { canTargetPlayer } from '../src/targeting.js';
import { hasProtectionFrom, moveObject, drawCards, removeCounters } from '../src/ops.js';
import { createCardObject, dealDamage, loseLife, tapObject, destroyObject } from '../src/ops.js';
import { filterCtxFor, matchesFilter } from '../src/filters.js';
import { canAttackAtAll } from '../src/combat.js';
import { copySpellOnStack } from '../src/effects/copySpell.js';
import { shuffleLibrary } from '../src/ops.js';
import { evalNum, ctxForSource } from '../src/values.js';
import { getEffect } from '../src/registry.js';
import { buildView } from '../src/view.js';
import { performSBA } from '../src/sba.js';
import { queryStatic } from '../src/statics.js';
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

const gen = (g: Generator<unknown, unknown, never>) => { let r = g.next(); while (!r.done) r = g.next(undefined as never); };

describe('static restrictions', () => {
  it('Bound in Gold: the enchanted creature cannot crew', () => {
    const { game, me } = setup([], []);
    const bear = put(game, me, 'Grizzly Bears'), giant = put(game, me, 'Hill Giant'), aura = put(game, me, 'Bound in Gold'), car = put(game, me, "Smuggler's Copter");
    game.g.s.objects[aura].attachedTo = bear; game.g.touch(); game.refreshPending();
    let offered: string[] = [];
    activate(game, car, (d: any) => { if (d.kind === 'chooseCards') { offered = d.from; return { kind: 'cards', cards: [giant] }; } return undefined; });
    expect(offered).toContain(giant);
    expect(offered).not.toContain(bear);
  });

  it('a creature that crewed a Vehicle is "CrewedThisTurn" for that Vehicle only', () => {
    const { game, me } = setup([], []);
    const giant = put(game, me, 'Hill Giant'), car = put(game, me, "Smuggler's Copter"), other = put(game, me, "Smuggler's Copter");
    activate(game, car, (d: any) => (d.kind === 'chooseCards' ? { kind: 'cards', cards: [giant] } : undefined));
    const is = (src: ObjectId) => matchesFilter(filterCtxFor(game.g, me, game.g.s.objects[src], {}), 'Creature.CrewedThisTurn', game.g.s.objects[giant]);
    expect(is(car)).toBe(true);
    expect(is(other)).toBe(false);
  });

  it('Gavony Ironwright: fateful hour', () => {
    const { game, me } = setup(['Gavony Ironwright', 'Grizzly Bears'], []);
    const bear = find(game, 'Grizzly Bears', me);
    const tough = () => chars(game.g, game.g.s.objects[bear]).toughness;
    expect(tough()).toBe(2);
    game.g.player(me).life = 5; game.g.touch();
    expect(tough()).toBe(6);
  });

  it('Chaos Lord attacks despite summoning sickness only if it did not enter this turn', () => {
    const { game, me } = setup([], []);
    const lord = put(game, me, 'Chaos Lord');
    const o = game.g.s.objects[lord];
    o.sick = true; o.ctrlTs = game.g.ts(); game.g.touch();
    expect(canAttackAtAll(game.g, o)).toBe(true);
    const bear = game.g.s.objects[put(game, me, 'Grizzly Bears')];
    bear.sick = true; bear.ctrlTs = game.g.ts(); game.g.touch();
    expect(canAttackAtAll(game.g, bear)).toBe(false);
  });

  it('Display of Power cannot be copied', () => {
    const { game, me } = setup([], []);
    const spell = createCardObject(game.g, c('Display of Power').id, me, 'stack').id as ObjectId;
    game.g.s.stack.push({ id: spell, sourceId: spell, kind: 'spell', controller: me, targets: {} } as never); game.g.touch();
    const gn = copySpellOnStack(game.g, { id: spell, kind: 'spell', targets: {} } as never, me);
    const r = gn.next();
    expect(r.done).toBe(true);
    expect(r.value).toBe(null);
  });
});

describe('new triggers', () => {
  it("Cosi's Trickster: an opponent's shuffle, not yours", () => {
    const { game, me, opp } = setup(["Cosi's Trickster"], []);
    const t = find(game, "Cosi's Trickster", me);
    shuffleLibrary(game.g, me); game.refreshPending(); settleNow(game);
    expect(game.g.s.objects[t].counters.P1P1 ?? 0).toBe(0);
    shuffleLibrary(game.g, opp); game.refreshPending(); settleNow(game);
    expect(game.g.s.objects[t].counters.P1P1).toBe(1);
  });

  it('Scheming Aspirant drains when you proliferate', () => {
    const { game, me, opp } = setup(['Scheming Aspirant'], []);
    const life = game.g.player(opp).life;
    run(game, me, undefined, 'Proliferate', {});
    settleNow(game);
    expect(game.g.player(opp).life).toBe(life - 2);
  });

  it('Cloaked Cadet draws for a +1/+1 counter on a Human', () => {
    const { game, me } = setup(['Cloaked Cadet'], [], [], ['Forest', 'Forest']);
    const hand = game.g.s.lists[me].hand.length;
    run(game, me, find(game, 'Cloaked Cadet', me), 'PutCounter', { Defined: 'Self', CounterType: 'P1P1', CounterNum: '1' });
    settleNow(game);
    expect(game.g.s.lists[me].hand.length).toBe(hand + 1);
  });
});

describe('sacrifice variants', () => {
  it('Structural Collapse takes one artifact and one land', () => {
    const { game, me, opp } = setup([], [], ['Sol Ring', 'Forest', 'Grizzly Bears']);
    run(game, me, undefined, 'Sacrifice', { Defined: 'Player.Opponent', SacValid: 'Artifact & Land', SacEachValid: 'True', Amount: '1' });
    const left = game.g.battlefieldOf(opp).map((o) => nameOf(game, o.id as ObjectId)).sort();
    expect(left).toEqual(['Grizzly Bears']);
  });

  it('Infernal Denizen: one Swamp is not enough to sacrifice two', () => {
    const { game, me } = setup(['Swamp'], []);
    run(game, me, undefined, 'Sacrifice', { Defined: 'You', SacValid: 'Swamp', Amount: '2', StrictAmount: 'True' });
    expect(game.g.battlefieldOf(me).length).toBe(1);
  });

  it('Imperial Edict destroys, so indestructible survives', () => {
    const { game, me, opp } = setup([], [], ['Darksteel Myr']);
    run(game, me, undefined, 'Sacrifice', { Defined: 'Player.Opponent', SacValid: 'Creature', Destroy: 'True' });
    expect(game.g.battlefieldOf(opp).length).toBe(1);
  });
});

describe('uncounterable mana', () => {
  for (const [name, rider] of [['Lightning Bolt', true], ['Lightning Bolt', false]] as const) {
    it(`Boseiju rider ${rider ? 'on: Counterspell fails' : 'off: Counterspell works'}`, () => {
      const { game, me, opp } = setup(['Boseiju, Who Shelters All'], [name], ['Island', 'Island']);
      put(game, opp, 'Counterspell', 'hand');
      const life = game.g.player(opp).life;
      const b = find(game, 'Boseiju, Who Shelters All', me);
      game.g.s.objects[b].tapped = true; game.g.touch();
      run(game, me, b, 'Mana', { Produced: 'R', ...(rider ? { AddsNoCounter: '!Permanent' } : {}) });
      game.refreshPending();
      let countered = false;
      castName(game, name, (d, gm) => {
        if (d.kind === 'priority' && !countered) { const cs = d.actions.find((x) => x.type === 'cast' && !!x.card && nameOf(gm, x.card as ObjectId) === 'Counterspell'); if (cs) { countered = true; return { kind: 'action', actionId: cs.id }; } }
        if (d.kind === 'chooseTargets') { const sp = d.specs[0]; const t = countered ? sp.legal.find((x) => x.kind === 'object') : sp.legal.find((x) => x.id === opp); return { kind: 'targets', targets: { [sp.id]: [t!] } }; }
        return undefined;
      });
      expect(countered).toBe(true);
      expect(life - game.g.player(opp).life).toBe(rider ? 3 : 0);
    });
  }
});
