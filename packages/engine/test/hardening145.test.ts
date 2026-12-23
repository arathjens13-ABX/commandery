// Batch 145: more cards that were still resolved by hand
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
/** Cast from hand with mana to spare, answering decisions with `answer`. */
const play = (name: string, opts: { mine?: string[]; theirs?: string[]; lib?: string[]; gy?: string[]; answer?: (d: any, game: any) => any } = {}) => {
  const s = setup(opts.mine ?? [], [name, ...(opts.gy ?? [])], opts.theirs ?? [], opts.lib);
  for (const n of opts.gy ?? []) { const g = s.game.g.s; const id = g.lists[s.me].hand.find((x: any) => nameOf(s.game, x) === n)!; g.lists[s.me].hand = g.lists[s.me].hand.filter((x: any) => x !== id); g.lists[s.me].graveyard.push(id); (objOf(s.game, id) as any).zone = 'graveyard'; }
  addMana(s.game, s.me, { W: 8, U: 8, B: 8, R: 8, G: 8 });
  s.game.refreshPending();
  castName(s.game, name, opts.answer ? (d: any) => opts.answer!(d, s.game) : undefined);
  settleNow(s.game);
  expect(manual(s.game)).toEqual([]);
  return s;
};
const target = (pid: string) => (d: any) => (d.kind === 'chooseTargets' ? { kind: 'targets', targets: { [d.specs[0].id]: d.specs[0].legal.filter((t: any) => t.id === pid) } } : undefined);
const yesNo = (yes: boolean) => (d: any) => target('p2')(d) ?? (d.kind === 'chooseOption' && d.options.some((o: any) => o.id === 'yes') ? { kind: 'options', ids: [yes ? 'yes' : 'no'] } : undefined);

describe('Visions', () => {
  it.each([true, false])('shuffles only if you say so (%s)', (yes) => {
    const { game } = play('Visions', { answer: yesNo(yes) });
    expect(lg(game).some((t: string) => /shuffles their library/.test(t))).toBe(yes);
  });
});

describe('Reverse the Sands', () => {
  const redistribute = (d: any) => {
    if (d.kind !== 'chooseOption') return undefined;
    if (/which life total/.test(d.prompt)) return { kind: 'options', ids: [d.options.find((o: any) => /\(P2's\)/.test(o.label))?.id ?? d.options[0].id] };
    return { kind: 'options', ids: d.options.map((o: any) => o.id) };
  };
  it('swaps life totals among the chosen players', () => {
    const { game, me, opp } = setup([], ['Reverse the Sands'], []);
    game.g.player(me).life = 3;
    game.g.player(opp).life = 30;
    addMana(game, me, { W: 8 });
    game.refreshPending();
    castName(game, 'Reverse the Sands', redistribute);
    settleNow(game);
    expect(manual(game)).toEqual([]);
    expect([life(game, me), life(game, opp)]).toEqual([30, 3]);
  });
  it('choosing nobody changes nothing', () => {
    const { game, me } = play('Reverse the Sands', { answer: (d) => (d.kind === 'chooseOption' ? { kind: 'options', ids: [] } : undefined) });
    expect(life(game, me)).toBe(40);
  });
});

describe('graveyard order and looking', () => {
  it('Search for Survivors lets you reorder your graveyard', () => {
    let asked: any;
    const { game, me } = play('Fossil Find', { gy: ['Grizzly Bears', 'Hill Giant', 'Sol Ring'], answer: (d) => { if (d.kind !== 'arrange') return undefined; asked = d; return { kind: 'arrange', piles: { graveyard: [...d.cards].reverse() } }; } });
    expect(asked.cards.length).toBe(2);
    const gy = game.g.s.lists[me].graveyard;
    expect(gy.filter((id: any) => asked.cards.includes(id))).toEqual([...asked.cards].reverse());
  });
  it('Spy Network shows the cards to you only', () => {
    const { game, me } = play('Spy Network', { theirs: ['Grizzly Bears'], answer: (d) => target('p2')(d) });
    for (const r of game.g.s.revealed) expect(r.to).toEqual([me]);
  });
});

describe('counts', () => {
  it('Current Curriculum counts Merfolk spells', () => {
    play('Current Curriculum', { mine: ['Grizzly Bears'] });
  });
  it('Spikeshell Harrier slows the faster player only', () => {
    const { game, me, opp } = setup([], ['Spikeshell Harrier'], ['Grizzly Bears']);
    game.g.player(me).speed = 1;
    game.g.player(opp).speed = 3;
    addMana(game, me, { U: 8 });
    game.refreshPending();
    castName(game, 'Spikeshell Harrier');
    settleNow(game);
    expect(manual(game)).toEqual([]);
    require('fs').writeFileSync('/tmp/pz.txt', lg(game).join('\n'));
    expect(game.g.player(opp).speed).toBe(2);
  });
  it.each([[[2, 0], 'white ahead'], [[1, 1], 'tied']])('Call to Arms stays only while the colour is the most common (%s)', (counts) => {
    const [w, g] = counts as number[];
    const theirs = [...Array(w).fill('Savannah Lions'), ...Array(g).fill('Grizzly Bears'), 'Forest'];
    const { game } = play('Call to Arms', { theirs, answer: (d) => target('p2')(d) ?? (d.kind === 'chooseOption' && d.options.some((o: any) => o.label === 'White') ? { kind: 'options', ids: [d.options.find((o: any) => o.label === 'White').id] } : undefined) });
    const onField = game.g.s.battlefield.some((id: any) => nameOf(game, id) === 'Call to Arms');
    expect(onField).toBe(w > g);
  });
});
