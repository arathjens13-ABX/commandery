// Batch 203: name clashes between a card and abilities granted to it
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

describe('the Ring keeps the Ring-bearer\'s own numbers', () => {
  it('Adeline as Ring-bearer keeps her own X (her attack trigger counts with it)', () => {
    const { game, me } = bare(['Adeline, Resplendent Cathar', 'Grizzly Bears'], [], []);
    const adeline = find(game, 'Adeline, Resplendent Cathar', me);
    const power = () => chars(game.g, game.g.s.objects[adeline]).power;
    const before = power();
    game.g.player(me).ringBearer = adeline; game.g.player(me).ringTempted = 1; game.g.touch();
    expect(chars(game.g, game.g.s.objects[adeline]).svars.X).toBe('Count$Valid Creature.YouCtrl');
    expect(power()).toBe(before);
    expect(chars(game.g, game.g.s.objects[adeline]).statics.some((s) => /GTX_gkw/.test(s.params.ValidBlocker ?? ''))).toBe(true);
  });
});

describe('batch 203 cards', () => {
  const ev = (game: GameImpl, pid: PlayerId) => game.g.s.lists[pid].hand.length;
  it('are no longer marked as resolved by hand', () => {
    const names = ['Breena, the Demagogue', 'Plumb the Forbidden', 'Ravenous Slime', 'Tempting Contract', 'Tataru Taru', "Prisoner's Dilemma", 'Ludevic, Necro-Alchemist', 'The Lord of Pain'];
    expect(names.map((n) => [n, cardSupport(c(n))]).filter(([, r]) => JSON.stringify(r).includes(':["'))).toEqual([]);
  });
  it('Ravenous Slime exiles a dying opposing creature and gets counters equal to its power', () => {
    const { game, me, opp } = bare(['Ravenous Slime'], [], []);
    const slime = find(game, 'Ravenous Slime', me);
    const giant = put(game, opp, 'Hill Giant', 'battlefield');
    castFree(game, me, 'Murder', targetIs({ kind: 'object', id: giant }));
    settle(game);
    expect([game.g.s.objects[slime].counters.P1P1, game.g.s.lists[opp].graveyard.length, game.g.inZone('exile').length]).toEqual([3, 0, 1]);
  });
  it('Tataru Taru makes a Treasure when an opponent draws outside their turn', () => {
    const { game, me, opp } = bare(['Tataru Taru'], [], []);
    createCardObject(game.g, c('Forest').id, opp, 'library');
    run(game, opp, undefined, 'Draw', {});
    emit(game.g, { type: 'Drawn', card: game.g.s.lists[opp].hand.at(-1)!, player: opp } as never);
    game.refreshPending(); settle(game);
    expect(tokens(game, me).length).toBeGreaterThan(0);
  });
  it('Tempting Contract gives you a Treasure for each opponent who takes one', () => {
    const { game, me, opp } = bare(['Tempting Contract'], [], []);
    emit(game.g, { type: 'Phase', phase: 'upkeep', player: me } as never);
    game.refreshPending(); settle(game, (d) => (d.kind === 'chooseOption' ? { kind: 'options', ids: ['yes'] } : undefined));
    expect([tokens(game, me).length, tokens(game, opp).length]).toEqual([1, 1]);
  });
  it('Plumb the Forbidden copies itself for each creature sacrificed', () => {
    const { game, me } = bare(['Grizzly Bears', 'Hill Giant'], [], Array(8).fill('Forest'));
    const before = game.g.s.lists[me].library.length;
    castFree(game, me, 'Plumb the Forbidden', (d) => (d.kind === 'chooseCards' && d.purpose === 'additionalCost' ? { kind: 'cards', cards: d.from } : undefined));
    settle(game);
    expect(before - game.g.s.lists[me].library.length).toBe(3);
  });
  it('Lord of Pain sends the damage at a player other than the caster', () => {
    const { game, me, opp } = bare(['The Lord of Pain'], [], []);
    castFree(game, me, 'Healing Salve', (d) => (d.kind === 'chooseOption' && d.purpose === 'mode' ? { kind: 'options', ids: [d.options[0].id] } : targetIs({ kind: 'player', id: me })(d, game)));
    settle(game);
    expect([game.g.player(opp).life, game.g.player(me).life]).toEqual([39, 43]);
  });
});

describe('"exile it instead" does the rest of its text', () => {
  const kill = (game: GameImpl, me: PlayerId, victim: ObjectId) => { castFree(game, me, 'Murder', targetIs({ kind: 'object', id: victim })); settle(game); };
  const setupKill = (perm: string, victimName = 'Hill Giant') => {
    const s = bare([perm], ['Lightning Bolt'], []);
    const victim = put(s.game, s.opp, victimName, 'battlefield');
    return { ...s, victim };
  };
  const exiled = (game: GameImpl) => game.g.inZone('exile').map((o) => nameOf(game, o.id));
  it('Kalitas makes a Zombie', () => {
    const { game, me, opp, victim } = setupKill('Kalitas, Traitor of Ghet');
    kill(game, me, victim);
    expect([exiled(game), tokens(game, me).length, game.g.s.lists[opp].graveyard.length]).toEqual([['Hill Giant'], 1, 0]);
  });
  it('The Darkness Crystal gains 2 life', () => {
    const { game, me, victim } = setupKill('The Darkness Crystal');
    const life = game.g.player(me).life;
    kill(game, me, victim);
    expect([exiled(game), game.g.player(me).life - life]).toEqual([['Hill Giant'], 2]);
  });
  it('Nemata makes a Saproling', () => {
    const { game, me, victim } = setupKill('Nemata, Primeval Warden');
    kill(game, me, victim);
    expect([exiled(game), tokens(game, me).length]).toEqual([['Hill Giant'], 1]);
  });
  it('Ugin\'s Nexus gives its controller an extra turn', () => {
    const { game, me } = bare(["Ugin's Nexus"], [], []);
    castFree(game, me, 'Shatter', targetIs({ kind: 'object', id: find(game, "Ugin's Nexus", me) }));
    settle(game);
    expect([exiled(game), (game.g.s.extraTurns ?? []).length]).toEqual([["Ugin's Nexus"], 1]);
  });
});

describe('"exile it instead, then..." from a spell', () => {
  it('Lilah: the multicoloured spell is exiled and becomes plotted', () => {
    const { game, me, opp } = bare(['Lilah, Undefeated Slickshot'], [], []);
    castFree(game, me, 'Lightning Helix', targetIs({ kind: 'player', id: opp }));
    settle(game);
    const helix = game.g.inZone('exile').find((o) => nameOf(game, o.id) === 'Lightning Helix');
    expect(!!helix).toBe(true);
    expect(helix!.plottedTurn !== undefined || JSON.stringify(helix).includes('plot')).toBe(true);
    expect(game.g.player(opp).life).toBe(37);
  });
  it('Feather: the spell is exiled and comes back at the next end step', () => {
    const { game, me } = bare(['Feather, the Redeemed', 'Grizzly Bears'], [], ['Forest', 'Forest', 'Forest']);
    const bears = find(game, 'Grizzly Bears', me);
    castFree(game, me, 'Giant Growth', targetIs({ kind: 'object', id: bears }));
    settle(game);
    playUntil(game, (gm) => gm.g.s.activePlayer !== me);
    expect(game.g.s.lists[me].hand.map((id) => nameOf(game, id as ObjectId))).toContain('Giant Growth');
  });
});

