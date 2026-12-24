// Batch 191: "each player may ..." asks every player (Snort), and who did it is remembered.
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

/** Cast `name` from player `me`, answering each "may" from `say` (by player) and recording who was asked. */
function castMay(game: GameImpl, me: PlayerId, name: string, say: (p: PlayerId, offered: { id: string; botSkip?: boolean }[]) => string) {
  const asked: PlayerId[] = [];
  const hint: Record<string, boolean> = {};
  const answer: Answer = (d) => {
    if (d.kind !== 'chooseOption' || d.purpose !== 'optional') return undefined;
    const who = (d as unknown as { player: PlayerId }).player;
    asked.push(who); hint[who] = !!d.options[0].botSkip;
    return { kind: 'options', ids: [say(who, d.options)] };
  };
  addMana(game, me, { W: 4, U: 4, B: 4, R: 4, G: 4, C: 6 }); game.refreshPending();
  castName(game, name, answer);
  settle(game, answer);
  return { asked, hint };
}
const hand = (game: GameImpl, p: PlayerId) => game.g.inZone('hand', p).length;

function table(card: string, seats = 3) {
  const s = setup([], [card], [], [], seats);
  const ids = s.game.g.alivePlayers().map((p) => (typeof p === "string" ? p : (p as { id: string }).id)) as PlayerId[];
  return { ...s, ids, others: ids.filter((p) => p !== s.me) };
}

describe('Snort', () => {
  it('asks every player, and only those who say yes discard, draw five and take damage', () => {
    const { game, me, ids, others } = table('Snort');
    const [a, b] = others;
    const before = Object.fromEntries(ids.map((p) => [p, hand(game, p)]));
    const bCards = [...game.g.inZone('hand', b)];
    const { asked } = castMay(game, me, 'Snort', (p) => (p === b ? 'no' : 'yes'));
    expect(asked.sort()).toEqual([...ids].sort());
    expect(hand(game, me)).toBe(5);
    expect(hand(game, a)).toBe(5);
    expect(hand(game, b)).toBe(before[b]);
    expect(game.g.inZone('hand', b).map((o: unknown) => (o as { id?: string }).id ?? o)).toEqual(bCards.map((o: unknown) => (o as { id?: string }).id ?? o));
    // damage: only opponents who discarded, never the caster
    expect(life(game, a)).toBe(35);
    expect(life(game, b)).toBe(40);
    expect(life(game, me)).toBe(40);
    noManual(game);
  });
  it('nobody says yes: nothing happens to anyone', () => {
    const { game, me, ids } = table('Snort');
    const before = ids.map((p) => [hand(game, p), life(game, p)]);
    castMay(game, me, 'Snort', () => 'no');
    expect(ids.map((p) => [hand(game, p), life(game, p)])).toEqual(before.map(([h, l], i) => [ids[i] === me ? h - 1 : h, l]));
    noManual(game);
  });
  it('an empty hand can still be "discarded": draws five and takes the damage', () => {
    const { game, me, others } = table('Snort', 2);
    game.g.s.lists[others[0]].hand = [];
    castMay(game, me, 'Snort', () => 'yes');
    expect(hand(game, others[0])).toBe(5);
    expect(life(game, others[0])).toBe(35);
  });
  it('flashback does the same', () => {
    const { game, me, others } = table('Mountain', 2);
    createCardObject(game.g, c('Snort').id, me, 'graveyard');
    game.g.touch();
    const { asked } = castMay(game, me, 'Snort', () => 'yes');
    expect(asked.length).toBe(2);
    expect(hand(game, others[0])).toBe(5);
    expect(life(game, others[0])).toBe(35);
  });
  it('tells a bot to keep a big hand and to dump a small one', () => {
    const { game, me, others } = table('Snort', 2);
    game.g.s.lists[others[0]].hand = game.g.s.lists[others[0]].hand.slice(0, 2);
    const { hint } = castMay(game, me, 'Snort', () => 'no');
    expect(hint[others[0]]).toBe(false);
    expect(hint[me]).toBe(true); // 7 cards
  });
});

describe('other "each player may" cards', () => {
  it('Will of the Jeskai: draws for those who discarded', () => {
    const { game, me, others } = table('Will of the Jeskai', 2);
    const n = hand(game, others[0]);
    castMay(game, me, 'Will of the Jeskai', (p) => (p === me ? 'yes' : 'no'));
    expect(hand(game, me)).toBe(5);
    expect(hand(game, others[0])).toBe(n);
    noManual(game);
  });
  it('Will the Wise: opponents choose; the ones who decline lose life, you get a clue per one who did plus one', () => {
    const { game, me, others } = table('Will the Wise', 3);
    const [a, b] = others;
    const { asked } = castMay(game, me, 'Will the Wise', (p) => (p === a ? 'yes' : 'no'));
    expect(asked.sort()).toEqual([...others].sort());
    expect(tokens(game, a).length).toBe(1);
    expect(tokens(game, b).length).toBe(0);
    expect(tokens(game, me).length).toBe(2);
    expect(life(game, a)).toBe(40);
    expect(life(game, b)).toBe(39);
    noManual(game);
  });
  it('Will the Wise: all decline', () => {
    const { game, me, others } = table('Will the Wise', 3);
    castMay(game, me, 'Will the Wise', () => 'no');
    expect(tokens(game, me).length).toBe(1);
    for (const p of others) expect(life(game, p)).toBe(39);
  });
});
const noManual = (game: GameImpl) => expect(game.g.manualReasons.map((m) => `${m.source}: ${m.why}`)).toEqual([]);

/** Play until the triggered abilities are done, answering "may" by player; records who was asked. */
function may(game: GameImpl, asked: PlayerId[], say: (p: PlayerId) => string): Answer {
  void game;
  return (d) => {
    if (d.kind !== 'chooseOption' || d.purpose !== 'optional') return undefined;
    const who = (d as unknown as { player: PlayerId }).player;
    asked.push(who);
    return { kind: 'options', ids: [say(who)] };
  };
}
const lands = (game: GameImpl, p: PlayerId) => game.g.inZone('battlefield').filter((o) => o.controller === p && /Forest|Swamp/.test(game.g.nameOf(o))).length;

describe('each player may: other shapes', () => {
  for (const [card, each] of [['Tempt with Glory', 'counter'], ['Tempt with Vengeance', 'token']] as const) {
    it(`${card}: each opponent decides, and you get the bonus once per taker`, () => {
      const { game, me, others } = table(card, 3);
      const [a, b] = others;
      for (const p of [me, a, b]) createCardObject(game.g, c('Grizzly Bears').id, p, 'battlefield');
      game.g.touch(); game.refreshPending();
      const asked: PlayerId[] = [];
      addMana(game, me, { W: 4, R: 4, G: 4, C: 6 }); game.refreshPending();
      const answer = both(may(game, asked, (p) => (p === a ? 'yes' : 'no')), (d) => (d.kind === 'chooseNumber' ? { kind: 'number', value: 3 } : undefined));
      castName(game, card, answer);
      settle(game, answer);
      expect(asked.sort()).toEqual([...others].sort());
      if (each === 'counter') {
        const bear = (p: PlayerId) => game.g.inZone('battlefield').find((o) => o.controller === p && game.g.nameOf(o) === 'Grizzly Bears')!.counters.P1P1 ?? 0;
        expect([bear(me), bear(a), bear(b)]).toEqual([2, 1, 0]);
      } else {
        const x = tokens(game, a).length;
        expect(x).toBeGreaterThan(0);
        expect(tokens(game, b).length).toBe(0);
        expect(tokens(game, me).length).toBe(2 * x);
      }
      noManual(game);
    });
  }
  it('Tempt with Discovery: an opponent who searches earns you another land', () => {
    const { game, me, others } = table('Tempt with Discovery', 3);
    const [a, b] = others;
    const asked: PlayerId[] = [];
    const n = [lands(game, me), lands(game, a), lands(game, b)];
    addMana(game, me, { G: 4, C: 6 }); game.refreshPending();
    const answer = both(may(game, asked, (p) => (p === a ? 'yes' : 'no')), (d) => (d.kind === 'chooseCards' && d.from.length ? { kind: 'cards', cards: d.from.slice(0, d.max) } : undefined));
    castName(game, 'Tempt with Discovery', answer);
    settle(game, answer);
    expect(asked.sort()).toEqual([...others].sort());
    expect([lands(game, me) - n[0], lands(game, a) - n[1], lands(game, b) - n[2]]).toEqual([2, 1, 0]);
    noManual(game);
  });
  it('Desecration Demon: each opponent is asked, the demon grows once if anyone sacrifices', () => {
    for (const takers of [0, 1, 2]) {
      const { game, me, ids } = table('Forest', 3);
      const others = ids.filter((p) => p !== me);
      const demon = createCardObject(game.g, c('Desecration Demon').id, me, 'battlefield').id;
      for (const p of others) createCardObject(game.g, c('Grizzly Bears').id, p, 'battlefield');
      game.g.touch(); game.refreshPending();
      const asked: PlayerId[] = [];
      const answer = may(game, asked, (p) => (others.indexOf(p) < takers ? 'yes' : 'no'));
      playUntil(game, (gm) => asked.length >= 2 && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0, undefined, answer);
      expect(asked.length).toBe(2);
      expect(game.g.inZone('battlefield').filter((o) => game.g.nameOf(o) === 'Grizzly Bears').length).toBe(2 - takers);
      expect(cnt(game, demon)).toBe(takers ? 1 : 0);
      expect(game.g.s.objects[demon].tapped).toBe(!!takers);
    }
  });
  it('Veteran Explorer: every player chooses whether to fetch lands', () => {
    const { game, me, ids } = table('Forest', 3);
    const others = ids.filter((p) => p !== me);
    const vet = createCardObject(game.g, c('Veteran Explorer').id, me, 'battlefield').id;
    game.g.touch(); game.refreshPending();
    const asked: PlayerId[] = [];
    const before = ids.map((p) => lands(game, p));
    const answer = both(may(game, asked, (p) => (p === others[0] ? 'no' : 'yes')), (d) => (d.kind === 'chooseCards' && d.from.length ? { kind: 'cards', cards: d.from.slice(0, d.max) } : undefined));
    addMana(game, me, { B: 3, C: 3 }); createCardObject(game.g, c('Murder').id, me, 'hand'); game.g.touch(); game.refreshPending();
    castName(game, 'Murder', both(targetIs({ kind: 'object', id: vet }), answer));
    settle(game, answer);
    expect(asked.sort()).toEqual([...ids].sort());
    expect(ids.map((p, i) => lands(game, p) - before[i])).toEqual(ids.map((p) => (p === others[0] ? 0 : 2)));
    noManual(game);
  });
});

describe('"target opponent may draw"', () => {
  for (const say of ['yes', 'no']) {
    it(`Phelddagrif asks only the targeted opponent (${say})`, () => {
      const { game, me, ids } = table('Forest', 3);
      const [, b] = ids.filter((p) => p !== me);
      const id = createCardObject(game.g, c('Phelddagrif').id, me, 'battlefield').id;
      addMana(game, me, { G: 2, W: 2, U: 2 }); game.g.touch(); game.refreshPending();
      const asked: PlayerId[] = [];
      const n = hand(game, b);
      const answer = both(targetIs({ kind: 'player', id: b }), may(game, asked, () => say));
      act(game, (a) => a.type === 'activate' && a.card === id && /draw/i.test(a.label), answer);
      settle(game, answer);
      expect(asked).toEqual([b]);
      expect(hand(game, b) - n).toBe(say === 'yes' ? 1 : 0);
      noManual(game);
    });
  }
});

describe('Braids, Arisen Nightmare', () => {
  it('each opponent decides: the one who declines loses 2 life and you draw', () => {
    const { game, me, ids } = table('Forest', 3);
    const [a, b] = ids.filter((p) => p !== me);
    createCardObject(game.g, c('Braids, Arisen Nightmare').id, me, 'battlefield');
    createCardObject(game.g, c('Sol Ring').id, me, 'battlefield');
    for (const p of [a, b]) createCardObject(game.g, c('Sol Ring').id, p, 'battlefield');
    game.g.touch(); game.refreshPending();
    const asked: PlayerId[] = [];
    const answer = both(may(game, asked, (p) => (p === b ? 'no' : 'yes')), (d) => (d.kind === 'chooseCards' && d.max === 1 ? { kind: 'cards', cards: [d.from.find((id) => game.g.nameOf(game.g.s.objects[id]) === 'Sol Ring') ?? d.from[0]] } : undefined));
    playUntil(game, (gm) => { return asked.length >= 3 && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0; }, undefined, answer);
    expect(asked).toContain(a);
    expect(asked).toContain(b);
    expect(life(game, a)).toBe(40);
    expect(life(game, b)).toBe(38);
    // one draw, for the one opponent who declined
    expect(game.g.s.log.filter((l) => /^P1 draws 1 card/.test(l.text) || /^P1 loses 2 life|^P2 loses 2 life/.test(l.text)).length).toBe(1);
    noManual(game);
  });
});
