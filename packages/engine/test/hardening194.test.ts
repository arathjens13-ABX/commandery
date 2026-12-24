// Batch 193: damage redirection ("the next N damage ... is dealt to X instead").
// Hardening batch 188: cards the bot games still handed to the player.
import { emit } from '../src/events.js';
import { dealDamage } from '../src/ops.js';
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
const noManual = (game: GameImpl) => expect(game.g.manualReasons.map((m) => `${m.source}: ${m.why}`)).toEqual([]);
/** Answer target choices in order (one want per prompt / spec), and card choices by name. */
function aim(game: GameImpl, wants: string[], source?: string): Answer {
  const left = [...wants];
  return (d) => {
    if (d.kind === 'chooseTargets') {
      const out: Record<string, { kind: 'object' | 'player'; id: string }[]> = {};
      for (const sp of d.specs) {
        const w = left.shift() ?? wants.at(-1)!;
        out[sp.id] = sp.legal.filter((t) => t.id === w).slice(0, 1);
      }
      return { kind: 'targets', targets: out };
    }
    if (d.kind === 'chooseCards' && source) return { kind: 'cards', cards: [d.from.find((id) => game.g.nameOf(game.g.s.objects[id]) === source) ?? d.from[0]] };
    return undefined;
  };
}
const hit = (game: GameImpl, src: ObjectId, target: { kind: 'object' | 'player'; id: string }, n: number) => {
  const gen = dealDamage(game.g, game.g.s.objects[src], target, n);
  let r = gen.next();
  while (!r.done) r = gen.next(undefined as never);
};
const dmg = (game: GameImpl, id: ObjectId) => game.g.s.objects[id].damage;
const pl = (game: GameImpl, p: PlayerId) => game.g.player(p).life;
const pays = (game: GameImpl, me: PlayerId) => { addMana(game, me, { W: 5, R: 5, C: 8 }); game.refreshPending(); };

describe('damage redirection', () => {
  it('en-Kor: each activation moves one more damage to the chosen creature', () => {
    const { game, me, opp } = setup(['Nomads en-Kor', 'Craw Wurm'], [], ['Hill Giant']);
    const nomad = find(game, 'Nomads en-Kor', me), wurm = find(game, 'Craw Wurm', me), giant = find(game, 'Hill Giant', opp);
    pays(game, me);
    for (let i = 0; i < 2; i++) activate(game, nomad, aim(game, [wurm]));
    hit(game, giant, { kind: 'object', id: nomad }, 3);
    expect([dmg(game, nomad), dmg(game, wurm)]).toEqual([1, 2]);
    hit(game, giant, { kind: 'object', id: nomad }, 1);
    expect([dmg(game, nomad), dmg(game, wurm)]).toEqual([2, 2]);
    noManual(game);
  });
  it("Harm's Way: 2 damage from the chosen source moves, spread over two hits; other sources are untouched", () => {
    const { game, me, opp } = setup(['Craw Wurm'], ["Harm's Way"], ['Hill Giant', 'Grizzly Bears']);
    const giant = find(game, 'Hill Giant', opp), bears = find(game, 'Grizzly Bears', opp);
    pays(game, me);
    castName(game, "Harm's Way", aim(game, [opp], 'Hill Giant'));
    const [mine, theirs] = [pl(game, me), pl(game, opp)];
    hit(game, bears, { kind: 'player', id: me }, 2);
    expect([pl(game, me), pl(game, opp)]).toEqual([mine - 2, theirs]);
    hit(game, giant, { kind: 'player', id: me }, 1);
    hit(game, giant, { kind: 'player', id: me }, 3);
    expect([pl(game, me), pl(game, opp)]).toEqual([mine - 4, theirs - 2]);
    noManual(game);
  });
  it('Daughter of Autumn takes 1 damage for the white creature', () => {
    const { game, me, opp } = setup(['Daughter of Autumn', 'Savannah Lions'], [], ['Hill Giant']);
    const d = find(game, 'Daughter of Autumn', me), lions = find(game, 'Savannah Lions', me), giant = find(game, 'Hill Giant', opp);
    pays(game, me);
    activate(game, d, aim(game, [lions]));
    hit(game, giant, { kind: 'object', id: lions }, 2);
    expect([dmg(game, lions), dmg(game, d)]).toEqual([1, 1]);
    noManual(game);
  });
  it("Vassal's Duty: you take 1 damage for your legend", () => {
    const { game, me, opp } = setup(["Vassal's Duty", 'Isamaru, Hound of Konda'], [], ['Hill Giant']);
    const dog = find(game, 'Isamaru, Hound of Konda', me), giant = find(game, 'Hill Giant', opp);
    pays(game, me);
    activate(game, find(game, "Vassal's Duty", me), aim(game, [dog]));
    const life = pl(game, me);
    hit(game, giant, { kind: 'object', id: dog }, 1);
    expect([dmg(game, dog), pl(game, me)]).toEqual([0, life - 1]);
    noManual(game);
  });
  it('Ward of Piety and Zhalfirin Crusader send it to any target', () => {
    for (const [card, shielded] of [['Zhalfirin Crusader', 'Zhalfirin Crusader']] as const) {
      const { game, me, opp } = setup([card], [], ['Hill Giant']);
      const me1 = find(game, shielded, me), giant = find(game, 'Hill Giant', opp);
      pays(game, me);
      activate(game, me1, aim(game, [opp]));
      const life = pl(game, opp);
      hit(game, giant, { kind: 'object', id: me1 }, 1);
      expect([dmg(game, me1), pl(game, opp)]).toEqual([0, life - 1]);
      noManual(game);
    }
  });
  it('Carom moves 1 damage from one creature to another and draws', () => {
    const { game, me, opp } = setup(['Craw Wurm'], ['Carom'], ['Hill Giant', 'Grizzly Bears']);
    const wurm = find(game, 'Craw Wurm', me), bears = find(game, 'Grizzly Bears', opp), giant = find(game, 'Hill Giant', opp);
    pays(game, me);
    castName(game, 'Carom', aim(game, [wurm, bears]));
    hit(game, giant, { kind: 'object', id: wurm }, 2);
    expect([dmg(game, wurm), dmg(game, bears)]).toEqual([1, 1]);
    noManual(game);
  });
  it('Razia moves 3 damage', () => {
    const { game, me, opp } = setup(['Razia, Boros Archangel', 'Craw Wurm'], [], ['Hill Giant', 'Grizzly Bears']);
    const razia = find(game, 'Razia, Boros Archangel', me), wurm = find(game, 'Craw Wurm', me), bears = find(game, 'Grizzly Bears', opp), giant = find(game, 'Hill Giant', opp);
    ready(game, razia);
    activate(game, razia, aim(game, [wurm, bears]));
    hit(game, giant, { kind: 'object', id: wurm }, 5);
    expect([dmg(game, wurm), dmg(game, bears)]).toEqual([2, 3]);
    noManual(game);
  });
  it("Captain's Maneuver moves X damage", () => {
    const { game, me, opp } = setup(['Craw Wurm'], ["Captain's Maneuver"], ['Hill Giant', 'Grizzly Bears']);
    const wurm = find(game, 'Craw Wurm', me), bears = find(game, 'Grizzly Bears', opp), giant = find(game, 'Hill Giant', opp);
    pays(game, me);
    const wants = aim(game, [wurm, bears]);
    castName(game, "Captain's Maneuver", both((d) => (d.kind === 'chooseNumber' ? { kind: 'number', value: 2 } : undefined), wants));
    hit(game, giant, { kind: 'object', id: wurm }, 3);
    expect([dmg(game, wurm), dmg(game, bears)]).toEqual([1, 2]);
    noManual(game);
  });
  it('Hazduhr takes X damage for a white creature', () => {
    const { game, me, opp } = setup(['Hazduhr the Abbot', 'Savannah Lions'], [], ['Hill Giant']);
    const h = find(game, 'Hazduhr the Abbot', me), lions = find(game, 'Savannah Lions', me), giant = find(game, 'Hill Giant', opp);
    ready(game, h); pays(game, me);
    activate(game, h, both((d) => (d.kind === 'chooseNumber' ? { kind: 'number', value: 2 } : undefined), aim(game, [lions])));
    hit(game, giant, { kind: 'object', id: lions }, 3);
    expect([dmg(game, lions), dmg(game, h)]).toEqual([1, 2]);
    noManual(game);
  });
  it('Ward of Piety moves 1 damage off the enchanted creature', () => {
    const { game, me, opp } = setup(['Craw Wurm', 'Ward of Piety'], [], ['Hill Giant']);
    const wurm = find(game, 'Craw Wurm', me), ward = find(game, 'Ward of Piety', me), giant = find(game, 'Hill Giant', opp);
    game.g.s.objects[ward].attachedTo = wurm; game.g.s.objects[wurm].attachments = [ward]; game.g.touch(); pays(game, me);
    activate(game, ward, aim(game, [opp]));
    const life = pl(game, opp);
    hit(game, giant, { kind: 'object', id: wurm }, 2);
    expect([dmg(game, wurm), pl(game, opp)]).toEqual([1, life - 1]);
    noManual(game);
  });
  it("Personal Incarnation gives 1 damage to its owner, and Vassal-style shields don't move a second time", () => {
    const { game, me, opp } = setup(['Personal Incarnation'], [], ['Hill Giant']);
    const inc = find(game, 'Personal Incarnation', me), giant = find(game, 'Hill Giant', opp);
    pays(game, me);
    activate(game, inc);
    const life = pl(game, me);
    hit(game, giant, { kind: 'object', id: inc }, 1);
    hit(game, giant, { kind: 'object', id: inc }, 1);
    expect([dmg(game, inc), pl(game, me)]).toEqual([1, life - 1]);
    noManual(game);
  });
  it('Shining Shoal: X damage from the chosen source goes elsewhere', () => {
    const { game, me, opp } = setup([], ['Shining Shoal'], ['Hill Giant']);
    const giant = find(game, 'Hill Giant', opp);
    pays(game, me);
    castName(game, 'Shining Shoal', both((d) => (d.kind === 'chooseNumber' ? { kind: 'number', value: 3 } : undefined), aim(game, [opp], 'Hill Giant')));
    const [mine, theirs] = [pl(game, me), pl(game, opp)];
    hit(game, giant, { kind: 'player', id: me }, 5);
    expect([pl(game, me), pl(game, opp)]).toEqual([mine - 2, theirs - 3]);
    noManual(game);
  });
  it('Martyrdom: the creature can take damage for a player this turn', () => {
    const { game, me, opp } = setup(['Craw Wurm'], ['Martyrdom'], ['Hill Giant']);
    const wurm = find(game, 'Craw Wurm', me), giant = find(game, 'Hill Giant', opp);
    pays(game, me);
    castName(game, 'Martyrdom', aim(game, [wurm]));
    activate(game, wurm, aim(game, [me]));
    const life = pl(game, me);
    hit(game, giant, { kind: 'player', id: me }, 2);
    expect([pl(game, me), dmg(game, wurm)]).toEqual([life - 1, 1]);
    noManual(game);
  });
});
