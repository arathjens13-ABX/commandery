// Batch 196: popular cards that were still resolved by hand.
// Hardening batch 188: cards the bot games still handed to the player.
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
import { mayPlayGrants } from '../src/cast.js';
import { parseInlineScript } from '../src/characteristics.js';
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
const named2 = (game: GameImpl, p: PlayerId, name: string, token = false) => game.g.inZone('battlefield').filter((o) => o.controller === p && game.g.nameOf(o) === name && !!o.isToken === token).length;
/** Make `n` treasure tokens through the Treasure effect, copying `want` when offered (or declining). */
function makeTokens(game: GameImpl, me: PlayerId, n: number, want: string | null) {
  let asked = 0;
  const id = game.g.inZone('battlefield').find((o) => o.controller === me)!.id;
  const ctx = { g: game.g, controller: me, source: objOf(game, id), sourceName: 'test', svars: {}, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
  const gen = getEffect('Treasure')!.resolve(ctx, { kind: 'DB', api: 'Treasure', params: { Num: String(n) }, raw: '' });
  let r = gen.next();
  while (!r.done) {
    const d = r.value as { kind: string; from: ObjectId[]; min: number };
    let resp: unknown;
    if (d.kind === 'chooseCards') { asked++; resp = { kind: 'cards', cards: want ? d.from.filter((x) => game.g.nameOf(objOf(game, x)) === want).slice(0, 1) : [] }; }
    r = gen.next(resp as never);
  }
  game.g.touch(); game.refreshPending();
  return asked;
}
const treasures = (game: GameImpl, p: PlayerId) => named2(game, p, 'Treasure Token', true) + named2(game, p, 'Treasure', true);

describe('tokens made as copies instead', () => {
  it('Esix: the first time on your turn only, or not at all if you say no', () => {
    const { game, me } = bare(['Esix, Fractal Bloom', 'Grizzly Bears'], [], ['Forest']);
    expect(makeTokens(game, me, 2, 'Grizzly Bears')).toBe(1);
    expect(named2(game, me, 'Grizzly Bears', true)).toBe(2);
    expect(treasures(game, me)).toBe(0);
    expect(makeTokens(game, me, 1, 'Grizzly Bears')).toBe(0);
    expect(treasures(game, me)).toBe(1);
  });
  it('Esix: declining gives the usual tokens', () => {
    const { game, me } = bare(['Esix, Fractal Bloom', 'Grizzly Bears'], [], ['Forest']);
    expect(makeTokens(game, me, 2, null)).toBe(1);
    expect(treasures(game, me)).toBe(2);
    expect(named2(game, me, 'Grizzly Bears', true)).toBe(0);
  });
  it('Moonlit Meditation and Mirrormind Crown copy what they are attached to', () => {
    for (const aura of ['Moonlit Meditation', 'Mirrormind Crown']) {
      const { game, me } = bare([aura, 'Grizzly Bears', 'Hill Giant'], [], ['Forest']);
      expect(makeTokens(game, me, 1, 'Hill Giant')).toBe(0);
      // second turn's worth: a fresh game, now attached
      const s = bare([aura, 'Grizzly Bears', 'Hill Giant'], [], ['Forest']);
      const att = find(s.game, aura, s.me), host = find(s.game, 'Hill Giant', s.me);
      s.game.g.s.objects[att].attachedTo = host; s.game.g.s.objects[host].attachments = [att]; s.game.g.touch(); s.game.refreshPending();
      expect(makeTokens(s.game, s.me, 2, 'Hill Giant')).toBe(1);
      expect(named2(s.game, s.me, 'Hill Giant', true)).toBe(2);
    }
  });
  it('works with a doubler and with Chatterfang, and on tokens that were already copies', () => {
    const d = bare(['Esix, Fractal Bloom', 'Doubling Season', 'Grizzly Bears'], [], ['Forest']);
    makeTokens(d.game, d.me, 1, 'Grizzly Bears');
    expect(named2(d.game, d.me, 'Grizzly Bears', true)).toBe(2);
    const c = bare(['Esix, Fractal Bloom', 'Chatterfang, Squirrel General', 'Grizzly Bears'], [], ['Forest']);
    makeTokens(c.game, c.me, 2, 'Grizzly Bears');
    expect(named2(c.game, c.me, 'Grizzly Bears', true)).toBe(2);
    expect(c.game.g.inZone('battlefield').filter((o) => o.isToken && /Squirrel/.test(c.game.g.nameOf(o))).length).toBe(2);
    // a copy effect makes tokens too: they become copies of the chosen creature instead
    const k = bare(['Esix, Fractal Bloom', 'Grizzly Bears', 'Hill Giant'], [], ['Forest']);
    const id = find(k.game, 'Esix, Fractal Bloom', k.me);
    const ctx = { g: k.game.g, controller: k.me, source: objOf(k.game, id), sourceName: 'test', svars: {}, targets: [{ kind: 'object', id: find(k.game, 'Grizzly Bears', k.me) }], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const gen = getEffect('CopyPermanent')!.resolve(ctx, { kind: 'DB', api: 'CopyPermanent', params: { ValidTgts: 'Creature', AddKeywords: 'Flying' }, raw: '' });
    let r = gen.next();
    while (!r.done) r = gen.next({ kind: 'cards', cards: [find(k.game, 'Hill Giant', k.me)] } as never);
    k.game.g.touch();
    expect(named2(k.game, k.me, 'Hill Giant', true)).toBe(1);
    expect(named2(k.game, k.me, 'Grizzly Bears', true)).toBe(0);
    expect(chars(k.game.g, objOf(k.game, k.game.g.inZone('battlefield').find((o) => o.isToken && k.game.g.nameOf(o) === 'Hill Giant')!.id)).keywords).not.toContain('Flying');
  });
  it('a bot takes the copy', () => {
    const { game, me } = bare(['Esix, Fractal Bloom', 'Grizzly Bears', 'Mountain'], ['Strike It Rich'], ['Forest']);
    castName(game, 'Strike It Rich', (d) => (d.kind === 'chooseCards' ? botRespond(game, me) : undefined));
    expect(named2(game, me, 'Grizzly Bears', true)).toBe(1);
  });
});

describe('as it transforms', () => {
  const kill = (game: GameImpl, id: ObjectId, me: PlayerId) => run(game, me, id, 'Destroy', { Defined: 'Self' });
  const seen: string[] = [];
  function run(game: GameImpl, me: PlayerId, src: ObjectId, api: string, params: Record<string, string>, answer?: (d: any) => unknown) {
    const ctx = { g: game.g, controller: me, source: objOf(game, src), sourceName: 'test', svars: game.g.face(objOf(game, src)).svars, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const gen = getEffect(api)!.resolve(ctx, { kind: 'DB', api, params, raw: '' });
    let r = gen.next();
    while (!r.done) {
      const d = r.value as any;
      seen.push(d.kind);
      r = gen.next((answer?.(d) ?? botRespond(game, d.player)) as never);
    }
    game.g.touch(); game.refreshPending();
  }
  it('Sephiroth: transforming gives the emblem', () => {
    const { game, me, opp } = bare(['Sephiroth, Fabled SOLDIER', 'Grizzly Bears'], [], ['Forest']);
    const s = find(game, 'Sephiroth, Fabled SOLDIER', me);
    run(game, me, s, 'SetState', { Mode: 'Transform', Defined: 'Self' });
    expect(game.g.nameOf(objOf(game, s))).toBe('Sephiroth, One-Winged Angel');
    expect(game.g.inZone('command').length + Object.values(game.g.s.effects).length).toBeGreaterThan(0);
    const life = game.g.player(opp).life;
    kill(game, find(game, 'Grizzly Bears', me), me);
    settle(game);
    expect(game.g.player(opp).life).toBe(life - 1);
    noManual(game);
  });
  it('Ludevic: becomes a 4/4 copy of an exiled creature with counters', () => {
    const { game, me } = bare(['Ludevic, Necrogenius'], [], ['Forest']);
    const l = find(game, 'Ludevic, Necrogenius', me);
    const a = createCardObject(game.g, c('Hill Giant').id, me, 'exile');
    objOf(game, l).linked = [a.id];
    run(game, me, l, 'SetState', { Mode: 'Transform', Defined: 'Self' });
    const o = objOf(game, l);
    expect(game.g.nameOf(o)).toBe("Olag, Ludevic's Hubris");
    expect([chars(game.g, o).power, chars(game.g, o).toughness]).toEqual([5, 5]);
    expect(chars(game.g, o).subtypes).toContain('Zombie');
  });
  it('Zenos: transforming asks which opponent', () => {
    const { game, me } = bare(['Zenos yae Galvus'], [], ['Forest']);
    const z = find(game, 'Zenos yae Galvus', me);
    seen.length = 0;
    run(game, me, z, 'SetState', { Mode: 'Transform', Defined: 'Self' });
    expect(game.g.nameOf(objOf(game, z))).toBe('Shinryu, Transcendent Rival');
    expect(objOf(game, z).chosen?.players?.length ?? JSON.stringify(objOf(game, z).chosen)).toBeTruthy();
    noManual(game);
  });
  it('Curse of Leeches: turning back to the Curse attaches it to a player', () => {
    const { game, me, opp } = bare(['Curse of Leeches'], [], ['Forest']);
    const id = find(game, 'Curse of Leeches', me);
    run(game, me, id, 'SetState', { Mode: 'Transform', Defined: 'Self' });
    expect(game.g.nameOf(objOf(game, id))).toBe('Leeching Lurker');
    run(game, me, id, 'SetState', { Mode: 'Transform', Defined: 'Self' }, (d) => (d.kind === 'chooseOption' ? { kind: 'options', ids: [opp] } : undefined));
    expect(JSON.stringify(objOf(game, id))).toContain(opp);
    noManual(game);
  });
});

function drive1(game: GameImpl, player: PlayerId, _by: PlayerId) {
  const gen = drawCards(game.g, player, 1);
  let r = gen.next();
  while (!r.done) r = gen.next(botRespond(game, (r.value as { player: PlayerId }).player) as never);
}
describe('permissions for other players', () => {
  const labels = (game: GameImpl) => (pend(game).decision as { actions: { label: string }[] }).actions.map((a) => a.label);
  it('Aluren: anyone casts small creatures free and at instant speed', () => {
    const { game } = bare(['Aluren'], ['Grizzly Bears', 'Serra Angel'], ['Forest']);
    expect(labels(game).join('|')).toMatch(/Grizzly Bears \(Aluren: without paying/);
    expect(labels(game).join('|')).not.toMatch(/Serra Angel/);
  });
  it('Aluren: works for an opponent too, during another turn', () => {
    const s = setup([], [], ['Aluren']);
    s.game.g.s.lists[s.me].hand = [];
    createCardObject(s.game.g, c('Grizzly Bears').id, s.me, 'hand');
    s.game.g.touch(); s.game.refreshPending();
    expect(labels(s.game).join('|')).toMatch(/Aluren: without paying/);
  });
  it('Weftwalking: the first spell of the turn is free for the active player only', () => {
    const { game } = bare(['Weftwalking', 'Mountain'], ['Serra Angel', 'Grizzly Bears', 'Shock'], ['Forest']);
    expect(labels(game).join('|')).toMatch(/Serra Angel \(Weftwalking: without paying/);
    act(game, (a) => /Grizzly Bears \(Weftwalking/.test(a.label));
    expect(labels(game).join('|')).not.toMatch(/Weftwalking: without/);
  });
  it('Weftwalking: an opponent gets it on their own turn, not on yours', () => {
    const s = setup([], [], ['Weftwalking']);
    s.game.g.s.lists[s.me].hand = [];
    createCardObject(s.game.g, c('Serra Angel').id, s.me, 'hand');
    s.game.g.touch(); s.game.refreshPending();
    expect(labels(s.game).join('|')).toMatch(/Weftwalking: without paying/);
  });
  it('Uba Mask: each player may play what they exiled, not the others', () => {
    const { game, me, opp } = bare(['Uba Mask', 'Forest'], [], ['Grizzly Bears']);
    drive1(game, me, me);
    expect(game.g.inZone('exile', me).map((o) => game.g.nameOf(o))).toEqual(['Grizzly Bears']);
    game.g.touch(); game.refreshPending();
    expect(mayPlayGrants(game.g, me).size).toBe(1);
    expect(mayPlayGrants(game.g, opp).size).toBe(0);
  });
  it('Share the Spoils and Ian Malcolm: the active player may use the exiled cards, once', () => {
    for (const name of ['Share the Spoils', 'Ian Malcolm, Chaotician']) {
      const { game, me, opp } = bare([name, 'Mountain', 'Forest'], [], ['Forest']);
      const src = find(game, name, me);
      const theirs = createCardObject(game.g, c('Grizzly Bears').id, opp, 'exile');
      const mine = createCardObject(game.g, c('Hill Giant').id, me, 'exile');
      objOf(game, src).linked = [theirs.id, mine.id];
      game.g.touch(); game.refreshPending();
      const got = mayPlayGrants(game.g, me);
      // Ian Malcolm never lets you cast your own cards on your turn
      expect([...got.keys()].sort()).toEqual(name === 'Share the Spoils' ? [theirs.id, mine.id].sort() : [theirs.id]);
      expect(mayPlayGrants(game.g, opp).size).toBe(0);
      expect(labels(game).join('|')).toMatch(/Cast Grizzly Bears/);
      noManual(game);
    }
  });
});

describe('support', () => {
  it('counts these cards as automatic', () => {
    expect(['Esix, Fractal Bloom', 'Mirrormind Crown', 'Moonlit Meditation', 'Sephiroth, Fabled SOLDIER', 'Ludevic, Necrogenius', 'Zenos yae Galvus', 'Curse of Leeches', 'Aluren', 'Weftwalking', 'Uba Mask', 'Share the Spoils', 'Ian Malcolm, Chaotician', 'Sen Triplets', 'Xanathar, Guild Kingpin', 'Stromgald Spy', 'Lumbering Laundry', 'Firestorm Phoenix'].map((n) => [n, cardSupport(c(n))]).filter(([, r]) => JSON.stringify(r).includes(":[\""))).toEqual([]);
  });
});

function resolveEffect(game: GameImpl, me: PlayerId, name: string, svar: string, targets: PlayerId[] = [], extra: Record<string, unknown> = {}) {
  const src = objOf(game, find(game, name, me));
  const face = game.g.face(src);
  const ctx = ctxForSource(game.g, src, face.svars) as never as Record<string, unknown>;
  Object.assign(ctx, { controller: me, sourceName: name, targets: targets.map((id) => ({ kind: 'player', id })), allTargets: {}, remembered: [], imprinted: [], scratch: {}, x: 0, abKey: '', depth: 0 }, extra);
  const raw = parseInlineScript(face.svars[svar]!, 'DB')!;
  const gen = getEffect('Effect')!.resolve(ctx as never, raw);
  let r = gen.next();
  while (!r.done) r = gen.next(botRespond(game, (r.value as { player: PlayerId }).player) as never);
  game.g.touch(); game.refreshPending();
}

describe('hands revealed and played from', () => {
  it('Sen Triplets: see their hand, stop their spells, play their cards', () => {
    const { game, me, opp } = bare(['Sen Triplets', 'Forest', 'Forest', 'Mountain'], [], ['Forest']);
    createCardObject(game.g, c('Grizzly Bears').id, opp, 'hand');
    resolveEffect(game, me, 'Sen Triplets', 'SenEffect', [opp]);
    const theirs = game.g.inZone('hand', opp);
    const view = buildView(game.g, me);
    expect(theirs.every((o) => view.objects[o.id]?.name)).toBe(true);
    // a card that arrives later is covered too
    const late = createCardObject(game.g, c('Swamp').id, opp, 'hand');
    game.g.touch(); game.refreshPending();
    expect(mayPlayGrants(game.g, me).has(late.id)).toBe(true);
    const labels = (pend(game).decision as { actions: { label: string }[] }).actions.map((a) => a.label).join('|');
    expect(labels).toMatch(/Cast Grizzly Bears/);
    expect(labels).toMatch(/Play Swamp/);
    castName(game, 'Grizzly Bears');
    expect(named2(game, me, 'Grizzly Bears')).toBe(1);
    noManual(game);
  });
  it('Xanathar: look at and play the top card of their library with any mana', () => {
    const { game, me, opp } = bare(['Xanathar, Guild Kingpin', 'Forest', 'Forest'], [], ['Forest']);
    const top = createCardObject(game.g, c('Hill Giant').id, opp, 'library');
    resolveEffect(game, me, 'Xanathar, Guild Kingpin', 'XanEffect', [opp]);
    expect(buildView(game.g, me).objects[top.id]?.name).toBe('Hill Giant');
    expect(mayPlayGrants(game.g, me).get(top.id)?.anyMana).toBe('type');
    noManual(game);
  });
  it('Stromgald Spy: the defending player plays with their hand revealed', () => {
    const { game, me, opp } = bare(['Stromgald Spy'], [], ['Forest']);
    createCardObject(game.g, c('Grizzly Bears').id, opp, 'hand');
    resolveEffect(game, me, 'Stromgald Spy', 'TrigExile', [], { event: { type: 'AttackerUnblocked', defender: { kind: 'player', id: opp } } });
    const view = buildView(game.g, me);
    expect(game.g.inZone('hand', opp).every((o) => view.objects[o.id]?.name)).toBe(true);
    noManual(game);
  });
});
