// Hardening batch 185.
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



const picks = (n: string): Answer => (d) => { if (d.kind !== 'chooseOption') return undefined; const o = d.options.find((x) => x.label === n); return o ? { kind: 'options', ids: [o.id] } : undefined; };

describe('announced creature type', () => {
  it('Selective Snare returns only creatures of the chosen type', () => {
    const { game, me, opp } = setup([], [], ['Grizzly Bears', 'Hill Giant', 'Hill Giant']);
    castFree(game, me, 'Selective Snare', picks('Giant'));
    expect(named(game, opp, 'Grizzly Bears').length).toBe(1);
    expect(named(game, opp, 'Hill Giant').length).toBeLessThan(2);
  });
  it('Aphetto Dredging returns creature cards of that type from my graveyard', () => {
    const { game, me } = setup([], []);
    for (const n of ['Hill Giant', 'Hill Giant', 'Grizzly Bears']) put(game, me, n, 'graveyard');
    castFree(game, me, 'Aphetto Dredging', both(picks('Giant'), (d) => (d.kind === 'chooseTargets' ? { kind: 'targets', targets: { [d.specs[0].id]: d.specs[0].legal } } : undefined)));
    const hand = game.g.s.lists[me].hand.map((i) => nameOf(game, i as ObjectId));
    expect(hand.filter((n) => n === 'Hill Giant').length).toBe(2);
    expect(hand).not.toContain('Grizzly Bears');
  });
});

describe('Fortify', () => {
  it('Darksteel Garrison attaches to my land and makes it indestructible', () => {
    const { game, me } = setup(['Darksteel Garrison', 'Forest'], []);
    const g9 = find(game, 'Darksteel Garrison', me);
    addMana(game, me, { C: 3 }); game.refreshPending();
    activate(game, g9);
    const land = objOf(game, g9).attachedTo!;
    expect(chars(game.g, objOf(game, land)).types).toContain('land');
    expect(chars(game.g, objOf(game, land)).keywords).toContain('Indestructible');
  });
});

describe('two colours, two each', () => {
  it('Open the Omenpaths makes four mana in two pairs', () => {
    const { game, me } = setup([], []);
    castFree(game, me, 'Open the Omenpaths', (d) => (d.kind === 'chooseOption' && d.options.some((o) => /two mana|Add/i.test(o.label)) ? { kind: 'options', ids: [d.options[0].id] } : undefined));
    // the bot picks the colours: two of them, two mana each (every colour starts at 3, and the spell itself cost {R})
    const { W, U, B, R, G } = game.g.player(me).mana;
    expect([W, U, B, R + 1, G].sort()).toEqual([3, 3, 3, 5, 5]);
  });
});

describe('Beamsplitter Mage', () => {
  it('copies only when another creature of mine could be targeted', () => {
    for (const other of [true, false]) {
      const { game, me } = setup(other ? ['Beamsplitter Mage', 'Grizzly Bears'] : ['Beamsplitter Mage'], []);
      const mage = find(game, 'Beamsplitter Mage', me);
      castFree(game, me, 'Giant Growth', targetIs({ kind: 'object', id: mage }));
      expect(chars(game.g, objOf(game, mage)).power).toBe(5);
      if (other) expect(chars(game.g, objOf(game, find(game, 'Grizzly Bears', me))).power).toBe(5);
    }
  });
});

describe('this turn you cast it', () => {
  it('Cycle of Life only offers a creature cast this turn', () => {
    const { game, me } = setup(['Cycle of Life', 'Hill Giant'], []);
    const cyc = find(game, 'Cycle of Life', me);
    const offered = () => actions(game).some((a) => a.type === 'activate' && a.card === cyc);
    expect(offered()).toBe(false);
    castFree(game, me, 'Grizzly Bears');
    expect(offered()).toBe(true);
  });
});

describe('black X', () => {
  it('Drain Life offers X payable with black mana only', () => {
    const { game, me, opp } = setup([], ['Drain Life']);
    addMana(game, me, { B: 5, C: 1 }); game.refreshPending();
    const before = life(game, opp);
    castName(game, 'Drain Life', both(targetIs({ kind: 'player', id: opp }), (d) => (d.kind === 'chooseNumber' ? ({ kind: 'number', value: d.max } as never) : undefined)));
    // five black: one for {B} and four for X, the colourless mana only pays {1}
    expect(before - life(game, opp)).toBe(4);
  });
});
