// Batch 192: effects that give your spells keywords (cascade, affinity, convoke, storm...).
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
const noManual = (game: GameImpl) => expect(game.g.manualReasons.map((m) => `${m.source}: ${m.why}`)).toEqual([]);
const svarsOf = (name: string) => (c(name).faces[0] as unknown as { svars: Record<string, string> }).svars;
/** Run the Effect a card creates, as that card's ability would. */
function effectOf(game: GameImpl, me: PlayerId, card: string, params: Record<string, string>) {
  const id = createCardObject(game.g, c(card).id, me, 'battlefield').id;
  run(game, me, id, 'Effect', params, svarsOf(card));
  game.g.touch(); game.refreshPending();
  return id;
}
const canCast = (game: GameImpl, name: string) => actions(game).some((a) => a.type === 'cast' && !!a.card && game.g.nameOf(game.g.s.objects[a.card as ObjectId]) === name);
const cascades = (game: GameImpl) => game.g.s.log.filter((l) => /cascade/i.test(l.text) && !/next|spells like/.test(l.text)).length;

describe('spells gaining keywords from an effect', () => {
  it('Yidris: every spell cast from hand this turn cascades, not just the first', () => {
    const { game, me } = bare(['Mountain', 'Mountain', 'Mountain', 'Mountain'], ['Hill Giant', 'Grizzly Bears'], ['Forest', 'Llanowar Elves', 'Forest', 'Llanowar Elves', 'Forest', 'Llanowar Elves']);
    effectOf(game, me, 'Yidris, Maelstrom Wielder', { StaticAbilities: 'GrantCascade' });
    addMana(game, me, { R: 4, G: 4, C: 4 }); game.refreshPending();
    castName(game, 'Hill Giant', yes); settle(game, yes);
    addMana(game, me, { R: 4, G: 4, C: 4 }); game.refreshPending();
    castName(game, 'Grizzly Bears', yes); settle(game, yes);
    expect(game.g.inZone('battlefield').filter((o) => game.g.nameOf(o) === 'Llanowar Elves').length).toBe(2);
    noManual(game);
  });
  it('Ral emblem: instants and sorceries keep having storm on later turns', () => {
    const { game, me, opp } = bare(['Mountain', 'Mountain'], ['Lightning Bolt', 'Lightning Bolt'], ['Forest', 'Forest', 'Forest']);
    effectOf(game, me, 'Ral, Crackling Wit', { StaticAbilities: 'STWit', Duration: 'Permanent' });
    game.g.s.nextSpellGrants![0].turn -= 1;
    const atOpp = targetIs({ kind: 'player', id: opp });
    for (let i = 0; i < 2; i++) { castName(game, 'Lightning Bolt', atOpp); }
    // first Bolt: no earlier spell; second: one copy
    expect(game.g.player(opp).life).toBe(40 - 9);
    noManual(game);
  });
  it('Saheeli: the next spell is cheaper by each artifact, and only that one', () => {
    const { game, me } = bare(['Forest', 'Forest', 'Sol Ring', 'Mind Stone', 'Ornithopter'], ['Craw Wurm', 'Craw Wurm'], []);
    for (const o of game.g.inZone('battlefield')) if (game.g.nameOf(o) !== 'Forest') o.tapped = true;
    game.g.touch(); game.refreshPending();
    expect(canCast(game, 'Craw Wurm')).toBe(false);
    effectOf(game, me, 'Saheeli, the Gifted', { StaticAbilities: 'GrantAffinity', Triggers: 'TrigCastSpell' });
    addMana(game, me, { G: 2, C: 1 }); game.refreshPending();
    // {4}{G}{G}: three artifacts plus Saheeli's card leave {1}{G}{G} at most
    expect(canCast(game, 'Craw Wurm')).toBe(true);
    castName(game, 'Craw Wurm'); settle(game);
    addMana(game, me, { G: 2, C: 1 }); game.refreshPending();
    expect(canCast(game, 'Craw Wurm')).toBe(false);
    noManual(game);
  });
  it('Wand of the Worldsoul: the next spell can be paid by convoke', () => {
    const { game, me } = bare(['Forest', 'Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears'], ['Craw Wurm'], []);
    expect(canCast(game, 'Craw Wurm')).toBe(false);
    effectOf(game, me, 'Wand of the Worldsoul', { StaticAbilities: 'GrantConvoke', ForgetOnCast: 'Card.YouCtrl' });
    expect(canCast(game, 'Craw Wurm')).toBe(true);
    const tapAll: Answer = (d) => (d.kind === 'chooseCards' && /Convoke/.test(d.prompt) ? { kind: 'cards', cards: d.from.slice(0, d.max) } : undefined);
    castName(game, 'Craw Wurm', tapAll); settle(game, tapAll);
    expect(game.g.inZone('battlefield').filter((o) => game.g.nameOf(o) === 'Craw Wurm').length).toBe(1);
    noManual(game);
  });
  it('Hidden Retreat: the targeted spell deals no damage', () => {
    const { game, me } = bare(['Hidden Retreat'], ['Lightning Bolt', 'Grizzly Bears'], ['Forest', 'Forest']);
    addMana(game, me, { R: 1 }); game.refreshPending();
    const a = actions(game).find((x) => x.type === 'cast' && /Lightning Bolt/.test(x.label))!;
    respond(game, { kind: 'action', actionId: (a as { id: string }).id });
    let used = false;
    drive(game, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'chooseTargets') {
        const out: Record<string, { kind: 'object' | 'player'; id: string }[]> = {};
        for (const sp of d.specs) out[sp.id] = sp.legal.filter((t) => (used ? t.kind === 'object' : t.id === me)).slice(0, 1);
        return { kind: 'targets', targets: out };
      }
      if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
      if (d.kind === 'chooseCards') return { kind: 'cards', cards: d.from.slice(0, 1) };
      if (d.kind !== 'priority') return botRespond(gm, p.player as PlayerId);
      const use = d.actions.find((x) => x.type === 'activate' && /prevent/i.test(x.label));
      if (!used && use && gm.g.s.stack.length === 1) { used = true; return { kind: 'action', actionId: use.id }; }
      return gm.g.s.stack.length === 0 ? 'stop' : undefined;
    });
    expect(used).toBe(true);
    expect(game.g.player(me).life).toBe(40);
    noManual(game);
  });
});

describe('a choice about a targeted permanent is made by the caster', () => {
  it('Crystal Spray still draws its card', () => {
    const { game, me } = bare(['Island', 'Island', 'Island'], ['Crystal Spray'], ['Forest', 'Forest']);
    addMana(game, me, { U: 3 }); game.refreshPending();
    castName(game, 'Crystal Spray');
    expect(game.g.inZone('hand', me).length).toBe(1);
  });
  it("Nature's Blessing puts a counter on the creature", () => {
    const { game, me } = bare(["Nature's Blessing", 'Grizzly Bears'], ['Forest'], []);
    const bear = find(game, 'Grizzly Bears', me);
    addMana(game, me, { G: 1, W: 1 }); game.refreshPending();
    const answer = both(targetIs({ kind: 'object', id: bear }), pickOpt(/\+1\/\+1/));
    act(game, (a) => a.type === 'activate', answer);
    expect(objOf(game, bear).counters.P1P1).toBe(1);
    noManual(game);
  });
});
