// Hardening batch 182.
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



const g0 = (perms: string[], hand: string[] = [], opp: string[] = [], lib: string[] = []) => setup(perms, hand, opp, lib);
const turnOf = (game: GameImpl) => game.g.s.turn;

describe("can't pay life", () => {
  it('Angel of Jubilation: no paying life or sacrificing creatures for costs; fine without it', () => {
    for (const angel of [true, false]) {
      const { game, me } = g0(['Grizzly Bears'], [], angel ? ['Angel of Jubilation'] : []);
      const bears = find(game, 'Grizzly Bears', me);
      expect(canPayParts(game.g, me, objOf(game, bears), parseCosts('PayLife<3>'))).toBe(!angel);
      expect(canPayParts(game.g, me, objOf(game, bears), parseCosts('Sac<1/Creature>'))).toBe(!angel);
    }
  });
  it("Yasharn stops fetchland-style life costs, and Karn's Sylex leaves mana abilities alone", () => {
    const { game, me } = g0(['Bloodstained Mire'], [], ['Yasharn, Implacable Earth']);
    const mire = find(game, 'Bloodstained Mire', me);
    expect(actions(game).some((a) => a.type === 'activate' && a.card === mire)).toBe(false);
    const { game: sylex, me: p } = g0(['Grizzly Bears'], [], ["Karn's Sylex"]);
    const src = objOf(sylex, find(sylex, 'Grizzly Bears', p));
    expect(canPayParts(sylex.g, p, src, parseCosts('PayLife<1>'))).toBe(false);
    expect(canPayParts(sylex.g, p, src, { ...parseCosts('PayLife<1>'), mana: true })).toBe(true);
  });
});

describe('Flagbearers', () => {
  const offered = (bearer: boolean, mine: boolean) => {
    const { game, me } = g0(mine ? ['Standard Bearer', 'Grizzly Bears'] : ['Grizzly Bears'], ['Lightning Bolt'], bearer && !mine ? ['Standard Bearer', 'Hill Giant'] : ['Hill Giant']);
    addMana(game, me, { R: 1 }); game.refreshPending();
    const seen: string[] = [];
    castName(game, 'Lightning Bolt', (d, gm) => {
      if (d.kind !== 'chooseTargets') return undefined;
      seen.push(...d.specs[0].legal.map((t) => (t.kind === 'player' ? 'player' : nameOf(game, t.id as ObjectId))));
      return { kind: 'targets', targets: { [d.specs[0].id]: [d.specs[0].legal[0]] } };
    });
    return { game, seen };
  };
  it("an opponent's spell must target the Flagbearer (no other choice is offered)", () => {
    const { game, seen } = offered(true, false);
    expect(seen.filter((n) => n !== 'Standard Bearer')).toEqual([]);
    expect(named(game, game.g.s.seatOrder.find((x) => x !== game.g.s.activePlayer)!, 'Standard Bearer').length).toBe(0);
  });
  it('my own Flagbearer, or none at all, leaves the choice free', () => {
    expect(offered(true, true).seen).toContain('Hill Giant');
    expect(offered(false, false).seen).toContain('Hill Giant');
  });
});

describe('ability-triggered watchers', () => {
  it('Strict Proctor counters an enter trigger unless its controller pays {2}', () => {
    for (const pay of [false, true]) {
      const { game, me } = g0([], [], ['Strict Proctor']);
      const before = game.g.s.lists[me].hand.length;
      castFree(game, me, 'Elvish Visionary', (d) => (d.kind === 'chooseOption' ? { kind: 'options', ids: [d.options.find((o) => (pay ? /^(yes|pay)/i : /^(no|decline|don)/i).test(o.id))?.id ?? d.options[0].id] } : undefined));
      expect(game.g.s.lists[me].hand.length).toBe(before + (pay ? 1 : 0));
      expect(logHas(game, /ability is countered/)).toBe(!pay);
    }
  });
  it('Aboleth Spawn may copy an opponent creature\'s own enter trigger', () => {
    const { game, me, opp } = g0([], [], ['Aboleth Spawn']);
    const before = game.g.s.lists[opp].hand.length;
    castFree(game, me, 'Elvish Visionary', yes);
    expect(game.g.s.lists[opp].hand.length).toBe(before + 1);
  });
  it("Historian's Boon makes an Angel when a final chapter triggers, not on earlier ones", () => {
    const { game, me } = g0(["Historian's Boon"], [], []);
    castFree(game, me, 'History of Benalia');
    expect(tokens(game, me).map((i) => nameOf(game, i as ObjectId)).filter((n) => /Angel/.test(n))).toEqual([]);
    playUntil(game, (gm) => logHas(game, /Angel Token/) || gm.g.s.turn > 8);
    expect(tokens(game, me).some((i) => /Angel/.test(nameOf(game, i as ObjectId)))).toBe(true);
  });
});

describe('Epic', () => {
  it('Endless Swarm: no more spells for its caster, and it happens again each upkeep', () => {
    const { game, me } = g0([], ['Grizzly Bears'], []);
    castFree(game, me, 'Endless Swarm');
    const first = tokens(game, me).length;
    expect(first).toBeGreaterThan(0);
    addMana(game, me, { G: 2 }); game.refreshPending();
    expect(actions(game).some((a) => a.type === 'cast')).toBe(false);
    const turn = game.g.s.turn;
    playUntil(game, (gm) => gm.g.s.turn > turn && gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0);
    expect(tokens(game, me).length).toBeGreaterThan(first);
    expect(actions(game).some((a) => a.type === 'cast')).toBe(false);
  });
});

describe('chapter wording', () => {
  it('the Angel arrives exactly once for History of Benalia', () => {
    const { game, me } = g0(["Historian's Boon"]);
    castFree(game, me, 'History of Benalia');
    playUntil(game, (gm) => gm.g.s.turn > 8);
    expect(tokens(game, me).filter((i) => /Angel/.test(nameOf(game, i as ObjectId))).length).toBe(1);
  });
});

describe('other paths', () => {
  it('Flagbearer does not steer a triggered ability', () => {
    const { game, me } = g0([], [], ['Standard Bearer', 'Hill Giant']);
    const seen: string[] = [];
    castFree(game, me, 'Flametongue Kavu', (d) => {
      if (d.kind !== 'chooseTargets') return undefined;
      seen.push(...d.specs[0].legal.map((t) => nameOf(game, t.id as ObjectId)));
      return { kind: 'targets', targets: { [d.specs[0].id]: [d.specs[0].legal[0]] } };
    });
    expect(seen).toContain('Hill Giant');
  });
  it('Phyrexian mana cannot be paid with life under Angel of Jubilation', () => {
    for (const angel of [true, false]) {
      const { game, me } = g0([], ['Gitaxian Probe'], angel ? ['Angel of Jubilation'] : []);
      game.g.touch(); game.refreshPending();
      expect(actions(game).some((a) => a.type === 'cast' && /Probe/.test(a.label))).toBe(!angel);
    }
  });
  it('Firebender Ascension counts an attack trigger of my creature', () => {
    const { game, me, opp } = g0(['Firebender Ascension', 'Goblin Guide']);
    const rm = ready(game, find(game, 'Goblin Guide', me));
    const asc = find(game, 'Firebender Ascension', me);
    attackWith(game, me, opp, [rm]);
    expect(objOf(game, asc).counters['QUEST'] ?? 0).toBeGreaterThan(0);
  });
  it('Undying Flames (epic with a target) asks for a target again at the next upkeep', () => {
    const { game, me, opp } = g0([]);
    let asked = 0;
    const face: Answer = (d) => { if (d.kind !== 'chooseTargets') return undefined; asked++; return targetIs({ kind: 'player', id: opp })(d, game); };
    castFree(game, me, 'Undying Flames', face);
    const turn = game.g.s.turn;
    const after = life(game, opp);
    playUntil(game, (gm) => gm.g.s.turn > turn && gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0, undefined, face);
    expect(asked).toBeGreaterThanOrEqual(1);
    expect(life(game, opp)).toBeLessThanOrEqual(after);
    expect(logHas(game, /\(epic\): copy it/)).toBe(true);
  });
});
