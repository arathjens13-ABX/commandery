import { canBlock } from '../src/combat.js';
import { attackTargetsFor } from '../src/combat.js';
import { tapObject } from '../src/ops.js';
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


// Batch 245: ten static rules the game did not have (Trinisphere and others)
const settleAll = (game: GameImpl) => drive(game, (p, gm) => p.decision.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0 ? 'stop' : botRespond(gm, p.player as PlayerId) as never);
const casts = (game: GameImpl) => actions(game).filter((a: any) => a.type === 'cast').map((a: any) => a.label as string);
const L = ['Forest', 'Forest', 'Forest'];
describe('Batch 245', () => {
  it('Trinisphere: a one-mana spell costs three while it is untapped', () => {
    const two = bare(['Trinisphere', 'Mountain', 'Mountain'], ['Shock'], L);
    expect(casts(two.game)).toEqual([]);
    const three = bare(['Trinisphere', 'Mountain', 'Mountain', 'Mountain'], ['Shock'], L);
    expect(casts(three.game)).toHaveLength(1);
    objOf(two.game, find(two.game, 'Trinisphere', two.me)).tapped = true; two.game.g.touch(); two.game.refreshPending();
    expect(casts(two.game)).toHaveLength(1);
  });
  it('Phyrexian Unlife: at 0 life damage becomes poison', () => {
    const { game, me, opp } = bare(['Phyrexian Unlife'], [], L);
    run(game, opp, undefined, 'DealDamage', { Defined: 'Player.Opponent', NumDmg: '3' });
    expect([life(game, me), game.g.player(me).poison]).toEqual([37, 0]);
    game.g.player(me).life = 0; game.g.touch();
    run(game, opp, undefined, 'DealDamage', { Defined: 'Player.Opponent', NumDmg: '3' });
    expect([life(game, me), game.g.player(me).poison]).toEqual([0, 3]);
  });
  it('Tamiyo: an opponent cannot make you discard, you still can', () => {
    const { game, me, opp } = bare(['Tamiyo, Collector of Tales'], ['Shock'], L);
    objOf(game, find(game, 'Tamiyo, Collector of Tales', me)).counters.LOYALTY = 5;
    run(game, opp, undefined, 'Discard', { Mode: 'Hand', Defined: 'Player.Opponent' });
    expect(game.g.s.lists[me].hand).toHaveLength(1);
    run(game, me, undefined, 'Discard', { Mode: 'Hand', Defined: 'You' });
    expect(game.g.s.lists[me].hand).toHaveLength(0);
  });
  it('Yurlok: draining mana costs life', () => {
    const { game, me } = bare(['Yurlok of Scorch Thrash'], [], L);
    addMana(game, me, { R: 2 });
    emptyPools(game.g);
    expect(life(game, me)).toBe(38);
  });
  it('Zilortha: power decides lethal damage', () => {
    const { game, me } = bare(['Zilortha, Strength Incarnate', 'Craw Wurm'], [], L);
    const w = find(game, 'Craw Wurm', me);
    objOf(game, w).damage = 5; game.g.touch(); sba(game);
    expect(objOf(game, w)).toBeDefined();
    objOf(game, w).damage = 6; game.g.touch(); sba(game);
    expect(find(game, 'Craw Wurm', me)).toBeUndefined();
  });
  it('Guardian Beast, Sanctum Lurker, Masako, Dragon Hunter', () => {
    const g = bare(['Guardian Beast', 'Sol Ring'], [], L);
    const ring = find(g.game, 'Sol Ring', g.me);
    run(g.game, g.opp, undefined, 'GainControl', { AllValid: 'Artifact.nonCreature' });
    expect(objOf(g.game, ring).controller).toBe(g.me);
    const s = bare(['Sanctum Lurker', 'Garruk Wildspeaker'], [], L);
    const gk = find(s.game, 'Garruk Wildspeaker', s.me);
    objOf(s.game, gk).counters.LOYALTY = 0; s.game.g.touch(); sba(s.game);
    expect(find(s.game, 'Garruk Wildspeaker', s.me)).toBeDefined();
    const m = bare(['Masako the Humorless', 'Grizzly Bears'], [], L);
    const bears = find(m.game, 'Grizzly Bears', m.me);
    const atk = put(m.game, m.opp, 'Craw Wurm');
    objOf(m.game, bears).tapped = true; m.game.g.touch();
    expect(canBlock(m.game.g, objOf(m.game, bears), objOf(m.game, atk))).toBe(true);
    const d = bare(['Dragon Hunter'], [], L);
    const drg = put(d.game, d.opp, 'Shivan Dragon');
    d.game.g.touch();
    expect(canBlock(d.game.g, objOf(d.game, find(d.game, 'Dragon Hunter', d.me)), objOf(d.game, drg))).toBe(true);
  });
});
