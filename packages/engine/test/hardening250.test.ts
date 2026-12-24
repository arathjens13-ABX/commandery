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


// Batch 250: decayed, attack and block rules, and a few popular cards.
const zombie = (game: GameImpl, pid: PlayerId) => { run(game, pid, undefined, 'Token', { TokenScript: 'b_2_2_zombie_decayed', TokenAmount: '1' }); const id = tokens(game, pid)[0]; objOf(game, id).ctrlTs = 0; return ready(game, id); };
const attack = (opp: PlayerId, ids: ObjectId[]) => { let done = false; return (gm: GameImpl, pid: PlayerId) => { if (pid === opp || done) return []; done = true; return ids.map((a) => ({ attacker: a, target: { kind: 'player' as const, id: opp } })); }; };
const nextTurn = (game: GameImpl, me: PlayerId, ids: ObjectId[], opp: PlayerId, answer?: Answer) => playUntil(game, (gm) => gm.g.s.activePlayer !== me, attack(opp, ids), answer);

describe('Batch 250', () => {
  it("decayed: can't block, and is sacrificed at end of the combat it attacked in", () => {
    const { game, me, opp } = bare([], [], ['Forest', 'Forest']);
    const z = zombie(game, me);
    const bear = put(game, opp, 'Grizzly Bears');
    expect(canBlock(game.g, objOf(game, z), objOf(game, bear))).toBe(false);
    nextTurn(game, me, [z], opp);
    expect(life(game, opp)).toBe(38);
    expect(tokens(game, me).length).toBe(0);
  });
  it('Master of Cruelties is dropped from an attack with others, but attacks alone', () => {
    const { game, me, opp } = bare(['Master of Cruelties', 'Grizzly Bears'], [], ['Forest', 'Forest']);
    const m = ready(game, find(game, 'Master of Cruelties', me)), b = ready(game, find(game, 'Grizzly Bears', me));
    nextTurn(game, me, [m, b], opp);
    expect(life(game, opp)).toBe(38);
    const two = bare(['Master of Cruelties'], [], ['Forest', 'Forest']);
    nextTurn(two.game, two.me, [ready(two.game, find(two.game, 'Master of Cruelties', two.me))], two.opp);
    expect(life(two.game, two.opp)).toBe(1);
  });
  it('Scarred Puma needs a black or green attacker with it', () => {
    const { game, me, opp } = bare(['Scarred Puma'], [], ['Forest', 'Forest']);
    nextTurn(game, me, [ready(game, find(game, 'Scarred Puma', me))], opp);
    expect(life(game, opp)).toBe(40);
    const two = bare(['Scarred Puma', 'Grizzly Bears'], [], ['Forest', 'Forest']);
    nextTurn(two.game, two.me, [ready(two.game, find(two.game, 'Scarred Puma', two.me)), ready(two.game, find(two.game, 'Grizzly Bears', two.me))], two.opp);
    expect(life(two.game, two.opp)).toBe(36);
  });
  it('Okk needs a bigger attacker; Orcish Conscripts needs two more', () => {
    const { game, me, opp } = bare(['Okk', 'Orcish Conscripts', 'Grizzly Bears'], [], ['Forest', 'Forest']);
    const ids = ['Okk', 'Orcish Conscripts', 'Grizzly Bears'].map((n) => ready(game, find(game, n, me)));
    nextTurn(game, me, ids, opp);
    // Okk (4/4) has no bigger creature with it; the Conscripts had two others when the declaration was checked, then only one
    expect(life(game, opp)).toBe(38);
  });
  it('Cunning Giant may deal its damage to a creature when unblocked', () => {
    const { game, me, opp } = bare(['Cunning Giant'], [], ['Forest', 'Forest']);
    const g1 = ready(game, find(game, 'Cunning Giant', me));
    const bear = put(game, opp, 'Grizzly Bears');
    nextTurn(game, me, [g1], opp, (d) => (d.kind === 'chooseCards' && /instead/.test(d.prompt) ? { kind: 'cards', cards: [bear] } : undefined));
    expect(life(game, opp)).toBe(40);
    expect(objOf(game, bear)?.zone ?? 'gone').not.toBe('battlefield');
  });
  it('Gorm the Great gets two blockers', () => {
    const { game, me, opp } = bare(['Gorm the Great'], [], ['Forest', 'Forest']);
    const gorm = ready(game, find(game, 'Gorm the Great', me));
    const a = put(game, opp, 'Grizzly Bears'), b = put(game, opp, 'Hill Giant');
    let blocked = 0;
    let done = false;
    drive(game, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'declareAttackers') { if (done) return { kind: 'attackers', attacks: [] }; done = true; return { kind: 'attackers', attacks: [{ attacker: gorm, target: { kind: 'player', id: opp } }] }; }
      if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks: [] };
      blocked = Math.max(blocked, gm.g.s.combat?.attackers.find((x) => x.id === gorm)?.blockedBy.length ?? 0);
      if (d.kind === 'priority' && gm.g.s.activePlayer !== me) return 'stop';
      return botRespond(gm, p.player as PlayerId) as never;
    });
    void a; void b;
    expect(game.g.s.log.filter((l) => /blocks .* \(required\)/.test(l.text)).length).toBe(2);
  });
  it('Trove of Temptation makes an opponent attack you', () => {
    const { game, me, opp } = bare(['Trove of Temptation'], [], ['Forest', 'Forest']);
    const bear = ready(game, put(game, opp, 'Grizzly Bears'));
    void bear;
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.turn > 1);
    expect(life(game, me)).toBe(38);
    void opp;
  });
  it('Rain of Gore turns spell life gain into loss', () => {
    const { game, me } = bare(['Rain of Gore', 'Plains'], ['Healing Salve'], ['Forest']);
    addMana(game, me, { W: 1 }); game.refreshPending();
    castName(game, 'Healing Salve', targetIs({ kind: 'player', id: me }));
    expect(life(game, me)).toBe(37);
  });
  it('Rebbec gives artifacts protection from their mana values', () => {
    const { game, me, opp } = bare(['Rebbec, Architect of Ascension', 'Sol Ring'], [], []);
    const ring = find(game, 'Sol Ring', me);
    const one = put(game, opp, 'Goblin Guide'), two = put(game, opp, 'Grizzly Bears');
    expect(hasProtectionFrom(game.g, objOf(game, ring), objOf(game, one))).toBe(true);
    expect(hasProtectionFrom(game.g, objOf(game, ring), objOf(game, two))).toBe(false);
  });
  it('Iridescent Angel has protection from every colour', () => {
    const { game, me, opp } = bare(['Iridescent Angel'], [], []);
    const angel = find(game, 'Iridescent Angel', me);
    expect(hasProtectionFrom(game.g, objOf(game, angel), objOf(game, put(game, opp, 'Grizzly Bears')))).toBe(true);
    expect(hasProtectionFrom(game.g, objOf(game, angel), objOf(game, put(game, opp, 'Sol Ring')))).toBe(false);
  });
  it('Shanna draws no more than the life you gained', () => {
    const { game, me } = bare(['Shanna, Purifying Blade', 'Plains', 'Plains', 'Plains'], [], Array(6).fill('Forest'));
    run(game, me, find(game, 'Shanna, Purifying Blade', me), 'GainLife', { LifeAmount: '2' });
    let most = -1;
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, undefined, (d) => { if (d.kind === 'chooseOption' && /pay for X/.test(d.prompt)) { most = d.options.length - 1; return { kind: 'options', ids: [String(most)] }; } return undefined; });
    expect(most).toBe(2);
    expect(game.g.s.lists[me].hand.length).toBe(2);
  });
  it('Ranar: the first foretell each turn is free', () => {
    const { game, me } = bare(['Ranar the Ever-Watchful'], ['Behead the Unjust' === 'x' ? '' : 'Saw It Coming'], ['Forest']);
    act(game, (a) => a.type === 'activate' && /foretell/i.test(a.label));
    expect(game.g.s.lists[me].exile.length).toBe(1);
  });
  it('God-Eternal Kefnet casts a copy of the revealed spell for {2} less', () => {
    const { game, me } = bare(['God-Eternal Kefnet', 'Island'], [], ['Forest', 'Forest', 'Forest', 'Forest', 'Divination']);
    playUntil(game, (gm) => gm.g.s.turn > 3, undefined, (d) => (d.kind === 'chooseOption' && d.options.some((o) => o.id === 'yes') ? { kind: 'options', ids: ['yes'] } : d.kind === 'payMana' ? { kind: 'payMana', auto: true } : undefined));
    expect(logHas(game, /P1 draws 2 cards/)).toBe(true); // the copy, paid with one Island
    void me;
  });
  it('the cards count as fully supported', () => {
    for (const n of ['Rot-Curse Rakshasa', 'Master of Cruelties', 'Scarred Puma', 'Okk', 'Orcish Conscripts', 'Cunning Giant', 'Gorm the Great', 'Trove of Temptation', 'Rain of Gore', 'Rebbec, Architect of Ascension', 'Scorching Lava', 'Shanna, Purifying Blade', 'Ranar the Ever-Watchful', 'God-Eternal Kefnet', 'Ogre Battlecaster']) expect([n, cardSupport(c(n)).unsupported]).toEqual([n, []]);
  });
});
