// Hardening batch 142: protection from everything, and counters read from a permanent that left.
import { dealDamage as dd142 } from '../src/ops.js';
import { addCounters } from '../src/ops.js';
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
const dealDamageNow = (game: GameImpl, src: ObjectId, pid: PlayerId, n: number) => { const it = dd142(game.g, objOf(game, src), { kind: 'player', id: pid }, n); let r = it.next(); while (!r.done) r = it.next(); game.g.touch(); };
const boltTargets = (game: GameImpl, caster: PlayerId) => {
  put(game, caster, 'Lightning Bolt', 'hand');
  addMana(game, caster, { R: 1 });
  game.refreshPending();
  let legal: string[] = [];
  castName(game, 'Lightning Bolt', (d) => { if (d.kind === 'chooseTargets') legal = d.specs[0].legal.filter((t) => t.kind === 'player').map((t) => t.id); return undefined; });
  return legal;
};
describe('protection from everything for a player', () => {
  it('The One Ring: no targeting or damage until my next turn, then it ends', () => {
    const { game, me, opp } = setup(['Prodigal Pyromancer'], ['The One Ring'], []);
    addMana(game, me, { C: 4 });
    game.refreshPending();
    castName(game, 'The One Ring');
    expect(boltTargets(game, me)).not.toContain(me);
    const life0 = life(game, me);
    dealDamageNow(game, find(game, 'Prodigal Pyromancer', me), me, 3);
    expect(life(game, me)).toBe(life0);
    const theirs = life(game, opp);
    dealDamageNow(game, find(game, 'Prodigal Pyromancer', me), opp, 1);
    expect(life(game, opp)).toBe(theirs - 1);
    const t = game.g.s.turn;
    playUntil(game, (gm) => gm.g.s.turn > t && gm.g.s.activePlayer !== me && gm.g.s.step === 'main1');
    dealDamageNow(game, find(game, 'Prodigal Pyromancer', me), me, 1);
    expect(life(game, me)).toBe(life0);
    playUntil(game, (gm) => gm.g.s.turn > t + 1 && gm.g.s.activePlayer === me && gm.g.s.step === 'main1');
    const before = life(game, me);
    dealDamageNow(game, find(game, 'Prodigal Pyromancer', me), me, 3);
    expect(life(game, me)).toBe(before - 3);
  });
  it('The Stasis Coffin works the same way', () => {
    const { game, me } = setup(['The Stasis Coffin'], []);
    addMana(game, me, { C: 2 });
    game.refreshPending();
    act(game, (a) => a.type === 'activate' && !a.isManaAbility);
    expect(boltTargets(game, me)).not.toContain(me);
  });
});
describe('"for each +1/+1 counter on it" after it died', () => {
  const die = (name: string) => {
    const { game, me } = setup([name], []);
    const h = find(game, name, me);
    addCounters(game.g, { kind: 'object', id: h }, 'P1P1', 3);
    const hand = game.g.s.lists[me].hand.length;
    run(game, me, h, 'Destroy', { Defined: 'Self' });
    settleNow(game);
    return { made: tokens(game, me).length, drawn: game.g.s.lists[me].hand.length - hand };
  };
  it('Hangarback Walker makes that many Thopters', () => { expect(die('Hangarback Walker').made).toBe(3); });
  it('Marketback Walker draws that many', () => { expect(die('Marketback Walker').drawn).toBe(3); });
});

describe('"greatest power" / "least power" filters', () => {
  const pickFirst: Answer = (d) => {
    if (d.kind !== 'chooseTargets') return undefined;
    const out: Record<string, { kind: 'object' | 'player'; id: string }[]> = {};
    for (const sp of d.specs) out[sp.id] = sp.legal.slice(0, 1);
    return { kind: 'targets', targets: out };
  };
  it('Desecrator Hag returns the biggest creature card', () => {
    const { game, me } = setup([], ['Desecrator Hag']);
    put(game, me, 'Grizzly Bears', 'graveyard');
    put(game, me, 'Hill Giant', 'graveyard');
    addMana(game, me, { B: 4 });
    game.refreshPending();
    castName(game, 'Desecrator Hag');
    expect(game.g.s.lists[me].hand.map((id) => nameOf(game, id))).toContain('Hill Giant');
    expect(game.g.s.lists[me].graveyard.map((id) => nameOf(game, id))).toEqual(['Grizzly Bears']);
  });
  it('Wretched Banquet only kills the smallest creature', () => {
    const { game, me } = setup([], ['Wretched Banquet'], ['Grizzly Bears', 'Serra Angel']);
    addMana(game, me, { B: 1 });
    game.refreshPending();
    castName(game, 'Wretched Banquet', (d, g) => {
      if (d.kind !== 'chooseTargets') return undefined;
      const bears = find(g, 'Grizzly Bears', g.g.s.players[1].id);
      return { kind: 'targets', targets: { [d.specs[0].id]: [{ kind: 'object', id: bears }] } };
    });
    const left = game.g.s.battlefield.map((id) => nameOf(game, id));
    expect(left).toContain('Serra Angel');
    expect(left).not.toContain('Grizzly Bears');
  });
  it('Crux-style: Topple targets only the greatest power', () => {
    const { game, me } = setup([], ['Topple'], ['Grizzly Bears', 'Serra Angel']);
    addMana(game, me, { W: 3 });
    game.refreshPending();
    let legal: string[] = [];
    castName(game, 'Topple', (d, g) => { if (d.kind === 'chooseTargets') legal = d.specs[0].legal.map((t) => nameOf(g, t.id as ObjectId)); return pickFirst(d, g); });
    void legal;
    const left = game.g.s.battlefield.map((id) => nameOf(game, id));
    expect(left).not.toContain('Serra Angel');
    expect(left).toContain('Grizzly Bears');
  });
});
