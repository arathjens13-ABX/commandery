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


// Batch 225: Leonin Arbiter, Leyline Tyrant, Selective Adaptation, Durnan, Doc Aurlock, Joyful Stormsculptor
describe('batch 225', () => {
  it('these precon cards are now fully supported', () => {
    for (const n of ['Leonin Arbiter', 'Leyline Tyrant', 'Selective Adaptation', 'Durnan of the Yawning Portal', 'Doc Aurlock, Grizzled Genius', 'Joyful Stormsculptor']) expect([n, cardSupport(c(n)).unsupported]).toEqual([n, []]);
  });

  const lands = ['Forest', 'Forest', 'Forest', 'Forest'];
  for (const pay of ['yes', 'no'] as const) it(`Leonin Arbiter: searching with the {2} ${pay === 'yes' ? 'paid' : 'declined'}`, () => {
    const { game, me } = bare(['Leonin Arbiter', ...lands], ['Rampant Growth'], ['Mountain', 'Island']);
    let asked = false;
    castName(game, 'Rampant Growth', (d: any) => {
      if (d.kind === 'chooseOption' && /to search/.test(d.prompt)) { asked = true; return { kind: 'options', ids: [pay] }; }
      return undefined;
    });
    settle(game);
    expect(asked).toBe(true);
    const got = game.g.inZone('battlefield').filter((o) => o.controller === me && /Mountain|Island/.test(game.g.nameOf(o))).length;
    expect(got).toBe(pay === 'yes' ? 1 : 0);
  });

  it('Leyline Tyrant: pays red mana on death and deals that much damage', () => {
    const { game, me, opp } = bare(['Leyline Tyrant', 'Mountain', 'Mountain', 'Mountain', 'Forest'], [], []);
    const life0 = game.g.player(opp).life;
    run(game, me, find(game, 'Leyline Tyrant', me), 'Destroy', { Defined: 'Self' });
    let offered = 0;
    settle(game, (d: any) => {
      if (d.kind === 'chooseOption' && /for X/.test(d.prompt)) { offered = d.options.length; return { kind: 'options', ids: ['3'] }; }
      if (d.kind === 'chooseTargets') return { kind: 'targets', targets: Object.fromEntries(d.specs.map((s: any) => [s.id, s.legal.filter((t: any) => t.id === opp)])) };
      return undefined;
    });
    expect(offered).toBe(4); // 0..3: only the Mountains make red
    expect(game.g.player(opp).life).toBe(life0 - 3);
  });

  it('Selective Adaptation: one onto the battlefield, the rest of the picks to hand', () => {
    const { game, me } = bare(['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest'], ['Selective Adaptation'], ['Grizzly Bears', 'Serra Angel', 'Vampire Nighthawk']);
    castName(game, 'Selective Adaptation');
    settle(game);
    const names = (z: 'battlefield' | 'hand') => (z === 'battlefield' ? game.g.inZone(z).filter((o) => o.controller === me) : game.g.inZone(z, me)).map((o) => game.g.nameOf(o));
    const onField = names('battlefield').filter((n) => n === 'Serra Angel' || n === 'Vampire Nighthawk');
    const inHand = names('hand').filter((n) => n === 'Serra Angel' || n === 'Vampire Nighthawk');
    expect(onField.length).toBe(1);
    expect(inHand.length).toBe(1);
  });

  it('Durnan: the exiled creature costs {1} less', () => {
    const { game, me, opp } = bare(['Durnan of the Yawning Portal', 'Forest'], [], ['Grizzly Bears']);
    const durnan = ready(game, find(game, 'Durnan of the Yawning Portal', me));
    attackWith(game, me, opp, [durnan], (d: any) => (d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from.slice(0, 1) } : undefined));
    // {1}{G} with one Forest: only castable because of undaunted (the auto player casts it as soon as it can)
    expect(logHas(game, /puts 1 card into the exile/)).toBe(true);
    expect(game.g.inZone('battlefield').some((o) => o.controller === me && game.g.nameOf(o) === 'Grizzly Bears')).toBe(true);
  });

  for (const doc of [true, false]) it(`Doc Aurlock: plotting ${doc ? 'costs {2} less' : 'costs the full price without them'}`, () => {
    const { game } = bare([...(doc ? ['Doc Aurlock, Grizzled Genius'] : []), 'Forest', 'Forest'], ['Outcaster Trailblazer'], []);
    // plot {2}{G}
    expect(actions(game).some((a: any) => a.type === 'activate' && /Plot/.test(a.label))).toBe(doc);
  });
});
