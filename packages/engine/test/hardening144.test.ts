// Batch 144: cards that were still resolved by hand, and a stuck damage split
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
const lg = (game: any) => (game.g.s.log ?? []).map((l: any) => l.text);
const manual = (game: any) => lg(game).filter((t: string) => /not automated|by hand/.test(t));
const bf = (game: any) => game.g.s.battlefield.map((i: any) => nameOf(game, i));
const cast = (name: string, perms: string[] = [], opp: string[] = [], answer?: any) => {
  const s = setup(perms, [name], opp);
  addMana(s.game, s.me, { W: 6, U: 6, B: 6, R: 6, G: 6 });
  s.game.refreshPending();
  castName(s.game, name, answer);
  settleNow(s.game);
  expect(manual(s.game)).toEqual([]);
  return s;
};

describe('dice results', () => {
  it('Luck Bobblehead makes a Treasure for each even result', () => {
    const { game, me } = setup(['Luck Bobblehead'], []);
    const b = find(game, 'Luck Bobblehead', me);
    addMana(game, me, { C: 1 });
    game.refreshPending();
    act(game, (a: any) => a.type === 'activate' && !a.isManaAbility && a.card === b);
    settleNow(game);
    expect(manual(game)).toEqual([]);
    const roll = lg(game).find((t: string) => /rolls a d6/.test(t))!;
    const even = Number(/rolls a d6: (\d)/.exec(roll)![1]) % 2 === 0;
    expect(tokens(game, me).length).toBe(even ? 1 : 0);
  });
});

/** Run one effect, answering every number question with `n`. */
const resolveWith = (game: GameImpl, me: PlayerId, src: ObjectId, api: string, params: Record<string, string>, n: number) => {
  const ctx = { g: game.g, controller: me, source: objOf(game, src), sourceName: 'test', svars: {}, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
  const gen = getEffect(api)!.resolve(ctx, { kind: 'DB', api, params, raw: '' });
  let r = gen.next();
  while (!r.done) r = gen.next({ kind: 'number', value: n } as never);
};

describe('other cards', () => {
  it('Turnabout taps or untaps the chosen kind', () => {
    const { game, opp } = cast('Turnabout', [], ['Grizzly Bears', 'Hill Giant', 'Sol Ring'], (d: any) => (d.kind === 'chooseOption' && d.options.some((o: any) => /creature/i.test(o.id)) ? { kind: 'options', ids: [d.options.find((o: any) => /creature/i.test(o.id)).id] }
      : d.kind === 'chooseTargets' ? { kind: 'targets', targets: { [d.specs[0].id]: d.specs[0].legal.filter((t: any) => t.id === 'p2') } } : undefined));
    const tapped = (n: string) => game.g.s.objects[find(game, n, opp)].tapped;
    expect([tapped('Grizzly Bears'), tapped('Hill Giant'), tapped('Sol Ring')]).toEqual([true, true, false]);
  });
  it('Goblin Assassin: only those who flip tails sacrifice', () => {
    const { game, me } = setup(['Grizzly Bears'], ['Goblin Assassin'], ['Hill Giant']);
    addMana(game, me, { R: 6 });
    game.refreshPending();
    castName(game, 'Goblin Assassin');
    settleNow(game);
    expect(manual(game)).toEqual([]);
    const tails = lg(game).filter((t: string) => /flips a coin: tails/.test(t)).length;
    expect(game.g.s.lists[me].graveyard.length + game.g.s.lists[game.g.s.players[1].id].graveyard.length).toBe(tails);
  });
  it('Rhys removes any number of counters', () => {
    const { game, me } = setup(['Rhys, the Evermore', 'Grizzly Bears'], []);
    const bears = find(game, 'Grizzly Bears', me);
    game.g.s.objects[bears].counters.M1M1 = 3;
    resolveWith(game, me, find(game, 'Rhys, the Evermore', me), 'RemoveCounter', { Defined: 'Valid Creature.namedGrizzly Bears', CounterType: 'Any', CounterNum: 'Any' }, 2);
    expect(game.g.s.objects[bears].counters.M1M1).toBe(1);
  });
  it('Seht\'s Tiger protects you and your permanents from a color', () => {
    const { game, me, opp } = setup(['Grizzly Bears'], ["Seht's Tiger"], ['Goblin Guide']);
    addMana(game, me, { W: 6 });
    game.refreshPending();
    castName(game, "Seht's Tiger", (d: any) => (d.kind === 'chooseOption' && d.options.some((o: any) => o.label === 'Red') ? { kind: 'options', ids: [d.options.find((o: any) => o.label === 'Red').id] } : undefined));
    settleNow(game);
    expect(manual(game)).toEqual([]);

    const guide = game.g.s.objects[find(game, 'Goblin Guide', opp)];
    const before = life(game, me);
    const it = dealDamage(game.g, guide, { kind: 'player', id: me }, 2);
    let r = it.next();
    while (!r.done) r = it.next();
    expect(life(game, me)).toBe(before);
  });
  it('a damage split with more targets than damage does not get stuck', () => {
    const { game, me } = setup(['Grizzly Bears', 'Hill Giant'], []);
    const bears = find(game, 'Grizzly Bears', me);
    run(game, me, bears, 'DealDamage', { Defined: 'Valid Creature', NumDmg: '1', DividedAsYouChoose: '1' }, {});
    expect(Object.values(game.g.s.objects).reduce((a: number, o: any) => a + (o.damage ?? 0), 0)).toBe(1);
  });
});
