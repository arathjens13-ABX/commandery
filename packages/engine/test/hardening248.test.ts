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


// Batch 248: triggers for keyword actions the game didn't listen for.
const run2 = (game: GameImpl, me: PlayerId, src: ObjectId, api: string, params: Record<string, string>) => { run(game, me, src, api, params); game.refreshPending(); };
const counters = (game: GameImpl, id: ObjectId, k: string) => game.g.s.objects[id]?.counters?.[k] ?? 0;
const inHand = (game: GameImpl, pid: PlayerId) => game.g.s.lists[pid].hand.map((id) => nameOf(game, id as ObjectId));

describe('Batch 248 triggers', () => {
  it('Camellia: two Foods sacrificed at once make one Squirrel', () => {
    const { game, me } = bare(['Camellia, the Seedmiser'], [], []);
    const cam = find(game, 'Camellia, the Seedmiser', me);
    run(game, me, cam, 'Token', { TokenScript: 'c_a_food_sac', TokenAmount: '2' });
    settle(game);
    const before = tokens(game, me).length;
    run2(game, me, cam, 'SacrificeAll', { ValidCards: 'Food.YouCtrl' });
    settle(game);
    expect(before).toBe(2);
    expect(tokens(game, me).map((id) => nameOf(game, id as ObjectId))).toEqual(['Squirrel Token']);
  });
  it('Case File Auditor looks again when a Case is solved', () => {
    const { game, me } = bare(['Case File Auditor', 'Case of the Shattered Pact'], [], ['Pacifism', 'Forest']);
    run2(game, me, find(game, 'Case of the Shattered Pact', me), 'AlterAttribute', { Defined: 'Self', Attributes: 'Solved' });
    settle(game, yes);
    expect(inHand(game, me)).toContain('Pacifism');
  });
  it('Corpseberry Cultivator gets a counter for foraging', () => {
    const { game, me } = bare(['Corpseberry Cultivator'], [], ['Forest', 'Forest', 'Forest', 'Forest']);
    for (let i = 0; i < 3; i++) put(game, me, 'Forest', 'graveyard');
    const id = ready(game, find(game, 'Corpseberry Cultivator', me));
    playUntil(game, (gm) => gm.g.s.step === 'main2' && gm.g.s.stack.length === 0, undefined, yes);
    expect(logHas(game, /forages/)).toBe(true);
    expect(logHas(game, /puts 1 P1P1 counter/)).toBe(true);
    void id;
  });
  it("Curator of Sun's Creation discovers again, once", () => {
    const { game, me } = bare(["Curator of Sun's Creation"], [], ['Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears']);
    run2(game, me, find(game, "Curator of Sun's Creation", me), 'Discover', { Num: '2' });
    settle(game, pickOpt(/^no/i));
    expect(inHand(game, me).filter((n) => n === 'Grizzly Bears').length + named(game, me, 'Grizzly Bears').length).toBe(2);
  });
  it('Paranormal Analyst returns the card manifest dread dumped', () => {
    const { game, me } = bare(['Paranormal Analyst'], [], ['Grizzly Bears', 'Lightning Bolt']);
    run2(game, me, find(game, 'Paranormal Analyst', me), 'ManifestDread', {});
    settle(game);
    expect(inHand(game, me).length).toBe(1);
    expect(game.g.s.lists[me].graveyard.length).toBe(0);
  });
  it('The Millennium Calendar counts what you untap in your untap step', () => {
    const { game, me } = bare(['The Millennium Calendar', 'Forest', 'Forest', 'Forest'], [], Array(6).fill('Island'));
    const cal = find(game, 'The Millennium Calendar', me);
    for (const id of game.g.s.battlefield) if (game.g.s.objects[id].controller === me && id !== cal) game.g.s.objects[id].tapped = true;
    const start = game.g.s.turn;
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.turn > start && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0);
    expect(counters(game, cal, 'TIME')).toBe(3);
  });
  it('Guardian of New Benalia scries when it enlists', () => {
    const { game, me, opp } = bare(['Guardian of New Benalia', 'Grizzly Bears'], [], ['Forest', 'Forest']);
    const g1 = ready(game, find(game, 'Guardian of New Benalia', me));
    ready(game, find(game, 'Grizzly Bears', me));
    attackWith(game, me, opp, [g1], (d) => (d.kind === 'chooseCards' && /enlist/i.test(d.prompt ?? '') ? { kind: 'cards', cards: [d.from[0]] } : undefined));
    expect(logHas(game, /scries/i)).toBe(true);
  });
  it('Dream Devourer grows when you foretell', () => {
    const { game, me } = bare(['Dream Devourer'], ['Grizzly Bears'], ['Forest']);
    const dd = find(game, 'Dream Devourer', me);
    addMana(game, me, { C: 2 }); game.refreshPending();
    act(game, (a) => a.type === 'activate' && /foretell/i.test(a.label));
    settle(game);
    expect(logHas(game, /deals 2 to P2/)).toBe(true); // 0/3 attacking with +2/+0
    void dd;
  });
  it('Font of Agonies gets blood counters for life paid', () => {
    const { game, me } = bare(['Font of Agonies', 'Marsh Flats'], [], ['Swamp']);
    activate(game, find(game, 'Marsh Flats', me));
    settle(game);
    expect(counters(game, find(game, 'Font of Agonies', me), 'BLOOD')).toBe(1);
  });
  it('Stalwart Successor adds a counter only the first time each turn', () => {
    const { game, me } = bare(['Stalwart Successor', 'Grizzly Bears', 'Mountain'], ['Lightning Bolt'], ['Forest']);
    const bear = find(game, 'Grizzly Bears', me);
    run2(game, me, bear, 'PutCounter', { Defined: 'Self', CounterType: 'P1P1', CounterNum: '1' });
    settle(game);
    expect(cnt(game, bear)).toBe(2);
    run2(game, me, bear, 'PutCounter', { Defined: 'Self', CounterType: 'P1P1', CounterNum: '1' });
    settle(game);
    expect(cnt(game, bear)).toBe(3);
  });
  it('Stubborn Burrowfiend mills when first saddled', () => {
    const { game, me } = bare(['Stubborn Burrowfiend', 'Grizzly Bears'], [], ['Grizzly Bears', 'Grizzly Bears', 'Forest', 'Forest']);
    const fiend = find(game, 'Stubborn Burrowfiend', me);
    activate(game, fiend);
    settle(game);
    expect(game.g.s.lists[me].graveyard.length).toBe(2);
  });
  it('Magmatic Galleon makes a Treasure for excess noncombat damage only', () => {
    const { game, me, opp } = bare(['Magmatic Galleon'], [], []);
    const gal = find(game, 'Magmatic Galleon', me);
    put(game, opp, 'Grizzly Bears');
    run2(game, me, gal, 'DamageAll', { ValidCards: 'Creature.OppCtrl', NumDmg: '5' });
    settle(game);
    expect(tokens(game, me).length).toBe(1);
  });
  it('Mistbind Clique taps lands when it champions a Faerie', () => {
    const { game, me, opp } = bare(['Pestermite', 'Mountain'], ['Mistbind Clique', 'Lightning Bolt'], ['Forest']);
    put(game, opp, 'Forest');
    addMana(game, me, { U: 4 }); game.refreshPending();
    castName(game, 'Mistbind Clique', both(targetIs({ kind: 'player', id: opp }), (d) => (d.kind === 'chooseCards' && /Champion/.test(d.prompt ?? '') ? { kind: 'cards', cards: [d.from[0]] } : undefined)));
    settle(game, targetIs({ kind: 'player', id: opp }));
    expect(named(game, me, 'Pestermite').length).toBe(0);
    expect(named(game, opp, 'Forest').every((id) => game.g.s.objects[id].tapped)).toBe(true);
  });
  it('Shah of Naar Isle: paying echo lets opponents draw', () => {
    const { game, me, opp } = bare(['Shah of Naar Isle'], [], Array(4).fill('Forest'));
    const shah = find(game, 'Shah of Naar Isle', me);
    game.g.s.objects[shah].echoDone = false;
    const lib = game.g.s.lists[opp].library.length;
    const start = game.g.s.turn;
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.turn > start && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0, undefined, yes);
    expect(logHas(game, /pays echo/)).toBe(true);
    expect(lib - game.g.s.lists[opp].library.length).toBeGreaterThanOrEqual(3);
  });
  it('the cards count as fully supported', () => {
    for (const n of ['Camellia, the Seedmiser', 'Case File Auditor', 'Corpseberry Cultivator', "Curator of Sun's Creation", 'Paranormal Analyst', 'The Millennium Calendar', 'Guardian of New Benalia', 'Dream Devourer', 'Font of Agonies', 'Stalwart Successor', 'Stubborn Burrowfiend', 'Magmatic Galleon', 'Mistbind Clique', 'Shah of Naar Isle']) expect([n, cardSupport(c(n)).unsupported ?? []]).toEqual([n, []]);
  });
});
