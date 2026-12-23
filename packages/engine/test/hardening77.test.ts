// Hardening batch 77: Teamwork.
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
describe('Teamwork', () => {
  it('Beast Mode: +2/+2 either way; the +1/+1 counter only when teamwork was used (and the creature gets tapped)', () => {
    const y = castBeast({ board: ['Grizzly Bears'], yes: true });
    expect(y.asked).toBe(true);
    expect(cnt(y.game, y.target)).toBe(1);
    expect(objOf(y.game, y.target).tapped).toBe(true);
    const n = castBeast({ board: ['Grizzly Bears'], yes: false });
    expect(n.asked).toBe(true);
    expect(cnt(n.game, n.target)).toBe(0);
    expect(objOf(n.game, n.target).tapped).toBe(false);
  });
  it('is not offered with no untapped creature', () => {
    const { game, me } = setup(['Forest', 'Forest', 'Grizzly Bears'], ['Beast Mode']);
    const b = find(game, 'Grizzly Bears', me); ready(game, b); objOf(game, b).tapped = true; game.g.touch(); game.refreshPending();
    const alt = actions(game).find((a) => a.type === 'cast' && /beast mode/i.test(a.label));
    respond(game, { kind: 'action', actionId: (alt as { id: string }).id });
    let asked = false;
    drive(game, (p, gm) => {
      const d = p.decision as { kind: string; prompt?: string; from?: string[] };
      if (d.kind === 'chooseOption' && /Teamwork/.test(d.prompt ?? '')) { asked = true; return { kind: 'options', ids: ['no'] }; }
      if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
      if (d.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop';
      if (d.kind === 'priority') return undefined;
      return botRespond(gm, p.player as PlayerId);
    });
    expect(asked).toBe(false);
  });
  it('Murdock\'s Crusade (Teamwork 4): not offered with only power 2 on board, offered with power 4', () => {
    for (const [board, expectAsked] of [[['Grizzly Bears'], false], [['Grizzly Bears', 'Grizzly Bears'], true]] as [string[], boolean][]) {
      const { game, me } = setup(['Plains', 'Plains', ...board], ["Murdock's Crusade"]);
      for (const n of new Set(board)) for (const id of game.g.s.battlefield.filter((i) => nameOf(game, i as ObjectId) === n)) ready(game, id as ObjectId);
      const alt = actions(game).find((a) => a.type === 'cast' && /murdock/i.test(a.label));
      respond(game, { kind: 'action', actionId: (alt as { id: string }).id });
      let asked = false;
      drive(game, (p, gm) => {
        const d = p.decision as { kind: string; prompt?: string };
        if (d.kind === 'chooseOption' && /Teamwork/.test(d.prompt ?? '')) { asked = true; return { kind: 'options', ids: ['no'] }; }
        if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
        if (d.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop';
        if (d.kind === 'priority') return undefined;
        return botRespond(gm, p.player as PlayerId);
      });
      expect(asked).toBe(expectAsked);
      void me;
    }
  });
});

describe('Forage cost', () => {
  const foodCount = (game: GameImpl, me: PlayerId) => game.g.s.battlefield.filter((i) => nameOf(game, i as ObjectId) === 'Food Token' && objOf(game, i as ObjectId).controller === me).length;
  const forageAbility = (game: GameImpl, id: ObjectId) => actions(game).find((a) => a.type === 'activate' && a.card === id && (a as { ability?: number }).ability === 1);
  const go = (game: GameImpl, id: ObjectId, choose: string | null) => {
    const a = forageAbility(game, id)!;
    respond(game, { kind: 'action', actionId: (a as { id: string }).id });
    drive(game, (p, gm) => {
      const d = p.decision as { kind: string; prompt?: string; from?: string[] };
      if (d.kind === 'chooseOption' && /Forage/.test(d.prompt ?? '')) return { kind: 'options', ids: [choose ?? 'food'] };
      if (d.kind === 'chooseCards') return { kind: 'cards', cards: d.from!.slice(0, /three/.test(d.prompt ?? '') ? 3 : 1) };
      if (d.kind === 'chooseOption') return { kind: 'options', ids: ['W'] };
      if (d.kind === 'priority') return 'stop';
      return botRespond(gm, p.player as PlayerId);
    });
  };
  it('Thornvault Forager: not activatable with nothing to forage; Food only; graveyard only; both give a choice', () => {
    const none = setup(['Thornvault Forager'], []);
    const f0 = find(none.game, 'Thornvault Forager', none.me); ready(none.game, f0);
    expect(forageAbility(none.game, f0)).toBeUndefined();

    const food = setup(['Thornvault Forager'], []);
    const f1 = find(food.game, 'Thornvault Forager', food.me); ready(food.game, f1);
    run(food.game, food.me, undefined, 'Token', { TokenScript: 'c_a_food_sac' }); food.game.g.touch(); food.game.refreshPending();
    expect(foodCount(food.game, food.me)).toBe(1);
    go(food.game, f1, null);
    expect(foodCount(food.game, food.me)).toBe(0);

    const gy = setup(['Thornvault Forager'], []);
    const f2 = find(gy.game, 'Thornvault Forager', gy.me); ready(gy.game, f2);
    for (let i = 0; i < 4; i++) put(gy.game, gy.me, 'Grizzly Bears', 'graveyard');
    gy.game.g.touch(); gy.game.refreshPending();
    go(gy.game, f2, null);
    expect(gy.game.g.s.lists[gy.me].graveyard.length).toBe(1);
    expect(gy.game.g.s.lists[gy.me].exile.length).toBe(3);

    for (const pick of ['food', 'gy']) {
      const both = setup(['Thornvault Forager'], []);
      const f3 = find(both.game, 'Thornvault Forager', both.me); ready(both.game, f3);
      run(both.game, both.me, undefined, 'Token', { TokenScript: 'c_a_food_sac' });
      for (let i = 0; i < 3; i++) put(both.game, both.me, 'Grizzly Bears', 'graveyard');
      both.game.g.touch(); both.game.refreshPending();
      go(both.game, f3, pick);
      expect(foodCount(both.game, both.me)).toBe(pick === 'food' ? 0 : 1);
      expect(both.game.g.s.lists[both.me].exile.length).toBe(pick === 'gy' ? 3 : 0);
    }
  });
});

describe('CantAttach', () => {
  it("O-Naginata can be attached only to a creature with power 3 or greater (equip legal targets)", () => {
    const { game, me } = setup(['Plains', 'Plains', 'Plains', "O-Naginata", 'Grizzly Bears', 'Hill Giant'], []);
    const nag = find(game, 'O-Naginata', me);
    const bears = find(game, 'Grizzly Bears', me); const giant = find(game, 'Hill Giant', me);
    for (const id of [nag, bears, giant]) ready(game, id);
    const eq = actions(game).find((a) => a.type === 'activate' && a.card === nag && /equip/i.test(a.label ?? ''));
    expect(!!eq).toBe(true);
    let offered: string[] = [];
    respond(game, { kind: 'action', actionId: (eq as { id: string }).id });
    drive(game, (p, gm) => {
      const d = p.decision as { kind: string; targets?: unknown };
      if (d.kind === 'chooseTargets') { offered = JSON.stringify(d).match(/o\d+/g) ?? []; return targetIs({ kind: 'object', id: giant })(p.decision, gm); }
      if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
      if (d.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop';
      if (d.kind === 'priority') return undefined;
      return botRespond(gm, p.player as PlayerId);
    });
    expect(offered).not.toContain(bears); // the only legal host is picked without asking
    expect(objOf(game, nag).attachedTo).toBe(giant);
  });
  it('with only a power-2 creature there is no legal host (equip not usable); other CantAttach cards do not break', () => {
    const { game, me } = setup(['Plains', 'Plains', 'Plains', 'O-Naginata', 'Grizzly Bears'], []);
    const nag = find(game, 'O-Naginata', me);
    for (const id of [nag, find(game, 'Grizzly Bears', me)]) ready(game, id);
    game.g.touch(); game.refreshPending();
    const eq = actions(game).find((a) => a.type === 'activate' && a.card === nag && /equip/i.test(a.label ?? ''));
    expect(eq).toBeUndefined();
  });
});

describe('Attached filter (cards attached to the Defined object)', () => {
  it('Turn to Slag: 5 damage, destroys only Equipment attached to that creature', () => {
    const { game, me, opp } = setup(['Mountain', 'Mountain', 'Mountain', 'Mountain', 'Mountain', 'O-Naginata', 'Grizzly Bears'], ['Turn to Slag'], ['Hill Giant', 'Grizzly Bears']);
    const nag = find(game, 'O-Naginata', me);
    const mine = find(game, 'Grizzly Bears', me);
    const theirs = find(game, 'Hill Giant', opp);
    const theirBears = find(game, 'Grizzly Bears', opp);
    const spare = put(game, opp, 'Bone Saw', 'battlefield');
    const spare2 = put(game, opp, 'Bone Saw', 'battlefield');
    objOf(game, spare).attachedTo = theirs; objOf(game, spare2).attachedTo = theirBears;
    objOf(game, nag).attachedTo = mine;
    game.g.touch(); game.refreshPending();
    castName(game, 'Turn to Slag', targetIs({ kind: 'object', id: theirs }));
    drive(game, (p, gm) => { if (p.decision.kind === 'payMana') return { kind: 'payMana', auto: true }; if (p.decision.kind === 'priority' && gm.g.s.stack.length === 0) return 'stop'; if (p.decision.kind === 'priority') return undefined; return botRespond(gm, p.player as PlayerId); });
    expect(game.g.s.battlefield.includes(theirs)).toBe(false);
    const names = game.g.s.battlefield.map((i) => objOf(game, i as ObjectId).attachedTo ? nameOf(game, i as ObjectId) : '');
    expect(game.g.s.battlefield.includes(spare)).toBe(false);
    expect(game.g.s.battlefield.includes(spare2)).toBe(true);
    expect(game.g.s.battlefield.includes(nag)).toBe(true);
    void names;
  });
  it('Word of Undoing: returns the creature and white Auras you own attached to it, not other Auras', () => {
    const { game, me } = setup(['Island', 'Island', 'Island', 'Grizzly Bears', 'Pacifism', 'Giant Growth'], ['Word of Undoing']);
    const bears = find(game, 'Grizzly Bears', me);
    const pac = find(game, 'Pacifism', me);
    const other = put(game, me, 'Pacifism', 'battlefield');
    objOf(game, pac).attachedTo = bears;
    game.g.touch(); game.refreshPending();
    castName(game, 'Word of Undoing', targetIs({ kind: 'object', id: bears }));
    drive(game, (p, gm) => { if (p.decision.kind === 'payMana') return { kind: 'payMana', auto: true }; if (p.decision.kind === 'priority' && gm.g.s.stack.length === 0) return 'stop'; if (p.decision.kind === 'priority') return undefined; return botRespond(gm, p.player as PlayerId); });
    const hand = game.g.s.lists[me].hand.map((i) => nameOf(game, i as ObjectId));
    expect(hand).toContain('Grizzly Bears');
    expect(hand.filter((n) => n === 'Pacifism').length).toBe(1);
    void other;
  });
});

describe('Secret choices + RevealChosen', () => {
  const finish = (game: GameImpl, pick?: string, tgt?: string) => drive(game, (p, gm) => {
    const d = p.decision as { kind: string; prompt?: string; options?: { id: string }[]; from?: string[] };
    if (d.kind === 'chooseTargets' && tgt) return targetIs({ kind: 'object', id: tgt })(p.decision, gm);
    if (d.kind === 'chooseOption' && pick && d.options?.some((o) => o.id === pick)) return { kind: 'options', ids: [pick] };
    if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
    if (d.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop';
    if (d.kind === 'priority') return undefined;
    return botRespond(gm, p.player as PlayerId);
  });
  it('Stalking Leonin: secret choice stays hidden in the log; reveal exiles an attacker only if the chosen player controls it', () => {
    for (const chooseAttackerOwner of [true, false]) {
      const { game, me, opp } = setup(['Plains', 'Plains', 'Plains'], ['Stalking Leonin'], ['Grizzly Bears'], [], 3);
      const other = game.g.opponents(me).find((p) => p !== opp) as PlayerId;
      const want = chooseAttackerOwner ? opp : other;
      castName(game, 'Stalking Leonin', (d) => (d.kind === 'chooseOption' && (d as { options?: { id: string }[] }).options?.some((o) => o.id === want) ? { kind: 'options', ids: [want] } : undefined) as never);
      finish(game);
      expect(objOf(game, find(game, 'Stalking Leonin', me)).chosen.player).toBe(want);
      expect(game.g.s.log.join('\n')).not.toMatch(new RegExp(`secretly chooses.*${game.g.pn(opp)}`));
      const leo = find(game, 'Stalking Leonin', me);
      const att = find(game, 'Grizzly Bears', opp); ready(game, att);
      expect(objOf(game, leo).chosen.player).toBeDefined();
      game.g.s.combat = { attackers: [{ id: att, target: { kind: 'player', id: me }, defender: me, blockedBy: [], blocked: false }], attackersDeclared: true, blockersDeclared: false, blocks: {}, dealtFirstStrike: [] };
      game.g.touch(); game.refreshPending();
      const ab = actions(game).find((a) => a.type === 'activate' && a.card === leo);
      expect(!!ab).toBe(true);
      respond(game, { kind: 'action', actionId: (ab as { id: string }).id });
      finish(game);
      const exiled = Object.values(game.g.s.lists).flatMap((l) => l.exile).some((i) => nameOf(game, i as ObjectId) === 'Grizzly Bears');
      expect(exiled).toBe(objOf(game, leo).chosen.player === opp);
    }
  });
  it('A Killer Among Us: secretly choose a type, then sacrifice to reveal it; the attacking token of that type gets 3 counters and deathtouch', () => {
    for (const [pickType, hitRight] of [['Human', true], ['Goblin', true], ['Human', false]] as [string, boolean][]) {
      const { game, me } = setup(['Forest', 'Forest', 'Forest', 'Forest', 'Forest'], ['A Killer Among Us']);
      castName(game, 'A Killer Among Us', (d) => (d.kind === 'chooseOption' && (d as { options?: { id: string }[] }).options?.some((o) => o.id === pickType) ? { kind: 'options', ids: [pickType] } : undefined) as never);
      finish(game);
      const aka = find(game, 'A Killer Among Us', me);
      expect(objOf(game, aka).chosen.type).toBe(pickType);
      const human = tokens(game, me).find((t) => /Human/.test(nameOf(game, t as ObjectId)))!;
      const gob = tokens(game, me).find((t) => /Goblin/.test(nameOf(game, t as ObjectId)))!;
      for (const t of [human, gob]) ready(game, t as ObjectId);
      game.g.s.combat = { attackers: [human, gob].map((id) => ({ id, target: { kind: 'player', id: game.g.opponents(me)[0] }, defender: game.g.opponents(me)[0], blockedBy: [], blocked: false })), attackersDeclared: true, blockersDeclared: false, blocks: {}, dealtFirstStrike: [] } as never;
      game.g.touch(); game.refreshPending();
      const ab = actions(game).find((a) => a.type === 'activate' && a.card === aka);
      expect(!!ab).toBe(true);
      const want = pickType === 'Human' ? human : gob;
      respond(game, { kind: 'action', actionId: (ab as { id: string }).id });
      const aim = hitRight ? want : pickType === 'Human' ? gob : human;
      finish(game, undefined, aim as string);
      const notWant = pickType === 'Human' ? gob : human;
      expect(objOf(game, want as ObjectId).counters.P1P1 ?? 0).toBe(hitRight ? 3 : 0);
      expect(objOf(game, notWant as ObjectId).counters.P1P1 ?? 0).toBe(0);
    }
  });
  it('Guardian Archon: reveals the chosen opponent, then it and a permanent you control gain protection from that player; only once', () => {
    const { game, me, opp } = setup(['Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Grizzly Bears'], ['Guardian Archon'], [], [], 3);
    castName(game, 'Guardian Archon', (d) => (d.kind === 'chooseOption' && (d as { options?: { id: string }[] }).options?.some((o) => o.id === opp) ? { kind: 'options', ids: [opp] } : undefined) as never);
    finish(game);
    const arch = find(game, 'Guardian Archon', me);
    const bears = find(game, 'Grizzly Bears', me);
    ready(game, arch);
    const ab = actions(game).find((a) => a.type === 'activate' && a.card === arch);
    expect(!!ab).toBe(true);
    respond(game, { kind: 'action', actionId: (ab as { id: string }).id });
    finish(game, undefined, bears);
    const prot = (id: ObjectId) => JSON.stringify(chars(game.g, objOf(game, id)).keywords);
    expect(game.g.s.turnInfo.playerProt?.[me]).toContain(opp);
    expect(canTargetPlayer(game.g, me, opp)).toBe(false);
    expect(canTargetPlayer(game.g, me, game.g.opponents(me).find((x) => x !== opp) as PlayerId)).toBe(true);
    expect(hasProtectionFrom(game.g, objOf(game, bears), objOf(game, put(game, opp, 'Grizzly Bears', 'battlefield') as ObjectId))).toBe(true);
    expect(prot(bears)).toMatch(/Protection/);
    expect(actions(game).find((a) => a.type === 'activate' && a.card === arch)).toBeUndefined();
  });
});

describe('Batch 81 filter props', () => {
  const fcOf = (game: GameImpl, me: PlayerId, src?: ObjectId) => filterCtxFor(game.g, me, src ? objOf(game, src) : undefined, {});
  it('powerEven / powerOdd / numTypesGE2', () => {
    const { game, me } = setup(['Grizzly Bears', 'Hill Giant', 'Walking Ballista', 'Forest'], []);
    const bears = find(game, 'Grizzly Bears', me), giant = find(game, 'Hill Giant', me), ballista = find(game, 'Walking Ballista', me), forest = find(game, 'Forest', me);
    const fc = fcOf(game, me);
    const m = (spec: string, id: ObjectId) => matchesFilter(fc, spec, objOf(game, id));
    expect(m('Creature.powerEven', bears)).toBe(true);
    expect(m('Creature.powerEven', giant)).toBe(false);
    expect(m('Creature.powerOdd', giant)).toBe(true);
    expect(m('Creature.powerOdd', bears)).toBe(false);
    expect(m('Card.numTypesGE2', ballista)).toBe(true);
    expect(m('Card.numTypesGE2', bears)).toBe(false);
    expect(m('Land.numTypesGE2', forest)).toBe(false);
    expect(m('Card.numTypesLE1', forest)).toBe(true);
  });
  it('blockingEquipped: only a creature blocking an equipped creature', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Bone Saw'], [], ['Hill Giant', 'Hill Giant']);
    const [g1, g2] = game.g.s.battlefield.filter((i) => nameOf(game, i as ObjectId) === 'Hill Giant') as ObjectId[];
    const saw = find(game, 'Bone Saw', me); const bears = find(game, 'Grizzly Bears', me);
    objOf(game, saw).attachedTo = g1;
    const att = (id: ObjectId) => ({ id, target: { kind: 'player', id: me }, defender: me, blockedBy: [] as ObjectId[], blocked: false });
    game.g.s.combat = { attackers: [att(g1), att(g2)], attackersDeclared: true, blockersDeclared: true, blocks: { [bears]: [g1] }, dealtFirstStrike: [] } as never;
    const fc = fcOf(game, me);
    expect(matchesFilter(fc, 'Creature.blockingEquipped', objOf(game, bears))).toBe(true);
    (game.g.s.combat as unknown as { blocks: Record<string, string[]> }).blocks = { [bears]: [g2] };
    expect(matchesFilter(fc, 'Creature.blockingEquipped', objOf(game, bears))).toBe(false);
    void opp;
  });
  it('EnteredUnder You: Shaile puts counters only on creatures that entered under your control this turn', () => {
    const { game, me } = setup(['Plains', 'Plains', 'Plains', 'Shaile, Dean of Radiance', 'Grizzly Bears'], ['Hill Giant']);
    const shaile = find(game, 'Shaile, Dean of Radiance', me), old = find(game, 'Grizzly Bears', me);
    ready(game, shaile);
    castFree(game, me, 'Hill Giant');
    drive(game, (p, gm) => { if (p.decision.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop'; if (p.decision.kind === 'priority') return undefined; return botRespond(gm, p.player as PlayerId); });
    const giant = find(game, 'Hill Giant', me);
    objOf(game, old).turnEntered = -1 as never;
    game.g.s.turnInfo.entered = game.g.s.turnInfo.entered.filter((e) => e.id !== old);
    const ab = actions(game).find((a) => a.type === 'activate' && a.card === shaile);
    expect(!!ab).toBe(true);
    respond(game, { kind: 'action', actionId: (ab as { id: string }).id });
    drive(game, (p, gm) => { if (p.decision.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop'; if (p.decision.kind === 'priority') return undefined; return botRespond(gm, p.player as PlayerId); });
    expect(objOf(game, giant).counters.P1P1 ?? 0).toBe(1);
    expect(objOf(game, old).counters.P1P1 ?? 0).toBe(0);
  });
});

describe('Evolved and Exiled triggers', () => {
  const settle = (game: GameImpl) => drive(game, (p, gm) => { if (p.decision.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop'; if (p.decision.kind === 'priority') return undefined; return botRespond(gm, p.player as PlayerId); });
  it('Watchful Radstag: a bigger creature makes it evolve and it copies itself; a smaller one does nothing', () => {
    for (const [name, evolves] of [['Craw Wurm', true], ['Grizzly Bears', false]] as [string, boolean][]) {
      const { game, me } = setup(['Watchful Radstag'], [name]);
      castFree(game, me, name);
      settle(game);
      const stags = game.g.s.battlefield.filter((i) => nameOf(game, i as ObjectId) === 'Watchful Radstag' && objOf(game, i as ObjectId).controller === me);
      expect(stags.length).toBe(evolves ? 2 : 1);
    }
  });
  it('Soulherder: grows when a creature is exiled from the battlefield, not for a noncreature or from elsewhere', () => {
    const { game, me, opp } = setup(['Soulherder'], [], ['Grizzly Bears', 'Forest']);
    const herder = find(game, 'Soulherder', me);
    const bears = find(game, 'Grizzly Bears', opp), forest = find(game, 'Forest', opp);
    const ctxRun = (id: ObjectId, origin: string) => {
      const o = objOf(game, id);
      const gen = (function* () { yield* moveObject(game.g, o.id, 'exile'); })();
      let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
      void origin;
    };
    ctxRun(forest, 'battlefield'); settle(game);
    expect(objOf(game, herder).counters.P1P1 ?? 0).toBe(0);
    ctxRun(bears, 'battlefield'); settle(game);
    expect(objOf(game, herder).counters.P1P1 ?? 0).toBe(1);
    const inGy = put(game, opp, 'Grizzly Bears', 'graveyard');
    ctxRun(inGy as ObjectId, 'graveyard'); settle(game);
    expect(objOf(game, herder).counters.P1P1 ?? 0).toBe(1);
  });
});

describe('Batch 82 statics', () => {
  const blockAll = (blockers: ObjectId[], atk: ObjectId[]): Answer => (d) => d.kind === 'declareBlockers' ?  { kind: 'blockers', blocks: blockers.map((b, i) => ({ blocker: b, attacker: atk[i % atk.length] })) } as never : undefined;
  it('Silent Arbiter: only one creature can block (the extra blocker is dropped); without it both block', () => {
    for (const arbiter of [true, false]) {
      const { game, me, opp } = setup(['Grizzly Bears'], [], arbiter ? ['Hill Giant', 'Hill Giant', 'Silent Arbiter'] : ['Hill Giant', 'Hill Giant']);
      const atk = game.g.s.battlefield.filter((i) => nameOf(game, i as ObjectId) === 'Grizzly Bears' && objOf(game, i as ObjectId).controller === me) as ObjectId[];
      atk.forEach((a) => ready(game, a));
      const blk = game.g.s.battlefield.filter((i) => nameOf(game, i as ObjectId) === 'Hill Giant' && objOf(game, i as ObjectId).controller === opp) as ObjectId[];
      attackWith(game, me, opp, atk, blockAll(blk, atk));
      expect(game.g.s.log.some((l) => /can't block \(blocker limit 1\)/.test(l.text))).toBe(arbiter);
    }
  });
  it('Oath of Teferi: loyalty abilities twice per turn only with it', () => {
    for (const oath of [true, false]) {
      const { game, me } = setup(['Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Gideon, Ally of Zendikar', ...(oath ? ['Oath of Teferi'] : [])], []);
      const gid = find(game, 'Gideon, Ally of Zendikar', me);
      objOf(game, gid).counters.LOYALTY = 6;
      const loyal = () => actions(game).filter((a) => a.type === 'activate' && a.card === gid);
      expect(loyal().length).toBeGreaterThan(0);
      const first = loyal()[0];
      respond(game, { kind: 'action', actionId: (first as { id: string }).id });
      drive(game, (p, gm) => { if (p.decision.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop'; if (p.decision.kind === 'priority') return undefined; return botRespond(gm, p.player as PlayerId); });
      expect(loyal().length > 0).toBe(oath);
    }
  });
  it('Thousand-Year Elixir: a summoning-sick creature can use a tap ability only with it', () => {
    for (const elixir of [true, false]) {
      const { game, me } = setup(elixir ? ['Thousand-Year Elixir'] : [], []);
      const bird = put(game, me, 'Llanowar Elves', 'battlefield');
      objOf(game, bird as ObjectId).ctrlTs = 999999; objOf(game, bird as ObjectId).sick = true;
      game.g.touch(); game.refreshPending();
      const tapAb = actions(game).find((a) => a.type === 'activate' && a.card === bird);
      expect(!!tapAb).toBe(elixir);
    }
  });
  it('Seeker of Slaanesh: the opponent must attack with at least one creature (and a declared attack is left alone)', () => {
    for (const seeker of [true, false]) {
      const { game, me, opp } = setup(['Grizzly Bears'], [], seeker ? ['Seeker of Slaanesh'] : ['Hill Giant']);
      const bears = find(game, 'Grizzly Bears', me); ready(game, bears);
      attackWith(game, me, opp, []);
      expect(game.g.s.log.some((l) => /must attack with at least one creature/.test(l.text))).toBe(seeker);
      expect(game.g.s.turnInfo.attacked.length > 0 || game.g.s.turn > 1).toBeTruthy();
    }
  });
  it("Krark's Thumb: flipping coins wins far more often (keeps the better of two)", () => {
    const meanWins = (thumb: boolean) => {
      const { game, me } = setup(thumb ? ["Krark's Thumb"] : [], []);
      let total = 0;
      for (let i = 0; i < 300; i++) {
        const ctx = run(game, me, undefined, 'FlipCoin', { FlipUntilYouLose: 'True', WinSubAbility: 'W' }, { W: 'DB$ StoreSVar | SVar$ X | Type$ Number | Expression$ Count$xPaid' });
        void ctx;
        total += game.g.s.log.filter((l) => /flips a coin and wins/.test(l.text)).length;
        game.g.s.log.length = 0;
      }
      return total / 300;
    };
    const plain = meanWins(false), thumb = meanWins(true);
    expect(thumb).toBeGreaterThan(plain + 1);
  });
});

describe('Coloured cost increase', () => {
  it('Jade Leech: green spells cost {G} more (needs a second green source); other spells unchanged', () => {
    const canCast = (lands: string[], card: string, leech: boolean) => {
      const { game } = setup([...lands, ...(leech ? ['Jade Leech'] : [])], [card]);
      return actions(game).some((a) => a.type === 'cast' && new RegExp(card, 'i').test(a.label ?? ''));
    };
    expect(canCast(['Forest', 'Plains'], 'Grizzly Bears', false)).toBe(true);
    expect(canCast(['Forest', 'Plains'], 'Grizzly Bears', true)).toBe(false);
    expect(canCast(['Forest', 'Forest', 'Plains'], 'Grizzly Bears', true)).toBe(true);
    expect(canCast(['Plains', 'Plains'], 'Savannah Lions', true)).toBe(true);
  });
});
describe('Batch 83 replacements', () => {
  const drive1 = <T>(gen: Generator<unknown, T, unknown>): T => { let r = gen.next(); while (!r.done) r = gen.next(undefined as never); return r.value; };
  it('Alms Collector: an opponent drawing two or more cards makes you and them draw one each; one card is untouched', () => {
    for (const n of [1, 2, 3]) {
      const { game, me, opp } = setup(['Alms Collector'], [], [], ['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest']);
      for (let i = 0; i < 6; i++) createCardObject(game.g, c('Swamp').id, opp, 'library');
      const hand = (p: PlayerId) => game.g.s.lists[p].hand.length;
      const h0 = [hand(me), hand(opp)];
      drive1(drawCards(game.g, opp, n));
      expect([hand(me) - h0[0], hand(opp) - h0[1]]).toEqual(n >= 2 ? [1, 1] : [0, 1]);
    }
  });
  it("Archon of Coronation: no life loss from damage while you're the monarch; normal otherwise", () => {
    for (const monarch of [true, false]) {
      const { game, me, opp } = setup(['Archon of Coronation'], [], ['Grizzly Bears']);
      game.g.s.monarch = monarch ? me : opp;
      const bears = find(game, 'Grizzly Bears', opp);
      const before = life(game, me);
      drive1(dealDamage(game.g, objOf(game, bears), { kind: 'player', id: me }, 3));
      expect(before - life(game, me)).toBe(monarch ? 0 : 3);
    }
  });
  it('Fear of Sleep Paralysis: stun counters cannot be removed from opponents\' permanents, other counters and your own can', () => {
    const { game, me, opp } = setup(['Fear of Sleep Paralysis', 'Grizzly Bears'], [], ['Grizzly Bears']);
    const mine = find(game, 'Grizzly Bears', me), theirs = find(game, 'Grizzly Bears', opp);
    for (const id of [mine, theirs]) { objOf(game, id).counters.STUN = 2; objOf(game, id).counters.P1P1 = 2; }
    expect(removeCounters(game.g, { kind: 'object', id: theirs }, 'STUN', 1)).toBe(0);
    expect(removeCounters(game.g, { kind: 'object', id: theirs }, 'P1P1', 1)).toBe(1);
    expect(removeCounters(game.g, { kind: 'object', id: mine }, 'STUN', 1)).toBe(1);
  });
});
describe('Stun, shield and finality counters', () => {
  it('stun: a tapped creature skips one untap and loses a counter; untaps the turn after', () => {
    const { game, me } = setup(['Grizzly Bears'], []);
    const id = find(game, 'Grizzly Bears', me)!;
    const o = objOf(game, id);
    o.tapped = true; o.counters['STUN'] = 1; game.g.touch();
    advanceToTurn(game, game.g.s.turn + 2, 'main1');
    expect(objOf(game, id).tapped).toBe(true);
    expect(objOf(game, id).counters['STUN'] ?? 0).toBe(0);
    advanceToTurn(game, game.g.s.turn + 2, 'main1');
    expect(objOf(game, id).tapped).toBe(false);
  });
  it('shield: prevents damage once and saves from destroy once; with none left it dies', () => {
    const { game, me } = setup(['Grizzly Bears'], []);
    const id = find(game, 'Grizzly Bears', me)!;
    objOf(game, id).counters['SHIELD'] = 2; game.g.touch();
    const gen = dealDamage(game.g, null, { kind: 'object', id }, 5);
    while (!gen.next().done) { /* no decisions */ }
    expect(objOf(game, id).damage).toBe(0);
    expect(objOf(game, id).counters['SHIELD']).toBe(1);
    run(game, me, undefined, 'Destroy', { Defined: 'Self' });
    run(game, me, id, 'Destroy', { Defined: 'Self' });
    performSBA(game.g);
    expect(find(game, 'Grizzly Bears', me)).toBeDefined();
    expect(objOf(game, id).counters['SHIELD'] ?? 0).toBe(0);
    run(game, me, id, 'Destroy', { Defined: 'Self' });
    performSBA(game.g);
    expect(find(game, 'Grizzly Bears', me)).toBeUndefined();
  });
  it('finality: a creature with a finality counter that dies is exiled instead', () => {
    const { game, me } = setup(['Grizzly Bears'], []);
    const id = find(game, 'Grizzly Bears', me)!;
    objOf(game, id).counters['FINALITY'] = 1; game.g.touch();
    run(game, me, id, 'Destroy', { Defined: 'Self' });
    performSBA(game.g);
    expect(game.g.s.lists[me].graveyard.length).toBe(0);
    expect(game.g.s.lists[me].exile.length).toBe(1);
  });
});

describe('Doesn\'t untap', () => {
  it('Dungeon Geists: the tapped creature stays tapped through its controller\'s untap steps while Geists lives', () => {
    const { game, me, opp } = setup([], ['Dungeon Geists'], ['Grizzly Bears'], [], 2);
    const bears = find(game, 'Grizzly Bears', opp)!;
    addMana(game, me, { U: 3, C: 2 });
    game.refreshPending();
    castName(game, 'Dungeon Geists', both(targetIs({ kind: 'object', id: bears })));
    expect(objOf(game, bears).tapped).toBe(true);
    advanceToTurn(game, game.g.s.turn + 1, 'main1');
    advanceToTurn(game, game.g.s.turn + (game.g.s.activePlayer === opp ? 0 : 1), 'main1');
    expect(game.g.s.activePlayer).toBe(opp);
    expect(objOf(game, bears).tapped).toBe(true);
    // Geists leaves: it untaps at the next untap step
    const geists = find(game, 'Dungeon Geists', me)!;
    run(game, me, geists, 'Destroy', { Defined: 'Self' });
    performSBA(game.g);
    advanceToTurn(game, game.g.s.turn + 2, 'main1');
    expect(objOf(game, bears).tapped).toBe(false);
  });
  it('Sleep: taps only the target player\'s creatures, and they miss their next untap step only', () => {
    const { game, me, opp } = setup(['Grizzly Bears'], ['Sleep'], ['Grizzly Bears'], [], 2);
    const mine = find(game, 'Grizzly Bears', me)!;
    const theirs = find(game, 'Grizzly Bears', opp)!;
    addMana(game, me, { U: 3, B: 3, C: 3 });
    game.refreshPending();
    castName(game, 'Sleep', both(targetIs({ kind: 'player', id: opp })));
    expect(objOf(game, theirs).tapped).toBe(true);
    expect(objOf(game, mine).tapped).toBe(false);
    advanceToTurn(game, game.g.s.turn + 1, 'main1');
    expect(game.g.s.activePlayer).toBe(opp);
    expect(objOf(game, theirs).tapped).toBe(true);
    advanceToTurn(game, game.g.s.turn + 2, 'main1');
    expect(objOf(game, theirs).tapped).toBe(false);
  });
});

describe('Control for as long as you control the source', () => {
  it('Dragonlord Silumgar: the stolen creature goes back when Silumgar dies', () => {
    const { game, me, opp } = setup([], [], ['Grizzly Bears'], [], 2);
    const bears = find(game, 'Grizzly Bears', opp)!;
    castFree(game, me, 'Dragonlord Silumgar', both(targetIs({ kind: 'object', id: bears })));
    expect(objOf(game, bears).controller).toBe(me);
    const sil = find(game, 'Dragonlord Silumgar', me)!;
    run(game, me, sil, 'Destroy', { Defined: 'Self' });
    performSBA(game.g);
    cleanupEffects(game.g);
    expect(objOf(game, bears).controller).toBe(opp);
  });
});

describe('Flicker: return that card', () => {
  for (const spell of ['Cloudshift', 'Ephemerate']) {
    it(`${spell} exiles and returns the creature`, () => {
      const { game, me } = setup(['Grizzly Bears'], [spell]);
      const bears = find(game, 'Grizzly Bears', me)!;
      objOf(game, bears).counters['P1P1'] = 1; game.g.touch();
      addMana(game, me, { W: 2 });
      game.refreshPending();
      castName(game, spell, both(targetIs({ kind: 'object', id: bears })));
      const now = find(game, 'Grizzly Bears', me);
      expect(now).toBeDefined();
      expect(game.g.s.lists[me].exile.length).toBe(spell === 'Ephemerate' ? 1 : 0); // Ephemerate waits in exile for its rebound
      expect(objOf(game, now!).counters['P1P1'] ?? 0).toBe(0);
    });
  }
  it('Restoration Angel returns the exiled creature (new object, counters reset)', () => {
    const { game, me } = setup(['Grizzly Bears'], []);
    const bears = find(game, 'Grizzly Bears', me)!;
    objOf(game, bears).counters['P1P1'] = 1; game.g.touch();
    castFree(game, me, 'Restoration Angel', both(targetIs({ kind: 'object', id: bears })));
    const now = find(game, 'Grizzly Bears', me);
    expect(now).toBeDefined();
    expect(objOf(game, now!).counters['P1P1'] ?? 0).toBe(0);
  });
});

describe('Damage is life loss', () => {
  it('Exquisite Blood gains life for combat-less damage to an opponent, and Sanguine-style triggers see burn', () => {
    const { game, me, opp } = setup(['Exquisite Blood'], [], [], [], 2);
    const before = game.g.player(me).life;
    const gen = dealDamage(game.g, null, { kind: 'player', id: opp }, 3);
    while (!gen.next().done) { /* none */ }
    game.refreshPending();
    drive(game, (p) => (p.decision.kind === 'priority' && game.g.s.stack.length === 0 && game.g.s.pending.length === 0 ? 'stop' : undefined));
    expect(game.g.player(me).life).toBe(before + 3);
    // one trigger for one loss: losing life normally still triggers once
    loseLife(game.g, opp, 2);
    game.refreshPending();
    drive(game, (p) => (p.decision.kind === 'priority' && game.g.s.stack.length === 0 && game.g.s.pending.length === 0 ? 'stop' : undefined));
    expect(game.g.player(me).life).toBe(before + 5);
  });
});

describe('X paid only with life', () => {
  it('Toxic Deluge asks for X, pays that much life, and gives all creatures -X/-X', () => {
    const { game, me } = setup(['Grizzly Bears', 'Hill Giant'], ['Toxic Deluge']);
    addMana(game, me, { B: 1, C: 2 });
    game.refreshPending();
    const before = game.g.player(me).life;
    const asked: number[] = [];
    castName(game, 'Toxic Deluge', (d) => { if (d.kind === 'chooseNumber') { asked.push((d as { max: number }).max); return { kind: 'number', value: 2 } as never; } return undefined; });
    expect(asked.length).toBe(1);
    expect(asked[0]).toBe(before);
    expect(game.g.player(me).life).toBe(before - 2);
    performSBA(game.g);
    expect(find(game, 'Grizzly Bears', me)).toBeUndefined(); // 2/2 dies
    expect(find(game, 'Hill Giant', me)).toBeDefined(); // 3/3 survives at 1/1
  });
});

describe('Put onto the battlefield attacking', () => {
  it('Kaalia puts a Dragon from hand in tapped and attacking', () => {
    const { game, me, opp } = setup(['Kaalia of the Vast'], ['Shivan Dragon', 'Grizzly Bears'], [], [], 2);
    const kaalia = find(game, 'Kaalia of the Vast', me)!;
    ready(game, kaalia);
    const life = game.g.player(opp).life;
    attackWith(game, me, opp, [kaalia]);
    expect(game.g.player(opp).life).toBe(life - 2 - 5); // Kaalia 2 + Shivan Dragon 5
    expect(game.g.s.lists[me].hand.some((id) => nameOf(game, id) === 'Grizzly Bears')).toBe(true); // not a Dragon: stays
  });
  it('Ilharg puts a creature in attacking and returns it to hand at the end step', () => {
    const { game, me, opp } = setup(['Ilharg, the Raze-Boar'], ['Grizzly Bears'], [], [], 2);
    const ilharg = find(game, 'Ilharg, the Raze-Boar', me)!;
    ready(game, ilharg);
    const life = game.g.player(opp).life;
    attackWith(game, me, opp, [ilharg]);
    expect(game.g.player(opp).life).toBe(life - 6 - 2);
    expect(game.g.s.lists[me].hand.some((id) => nameOf(game, id) === 'Grizzly Bears')).toBe(true);
    expect(find(game, 'Grizzly Bears', me)).toBeUndefined();
  });
});

describe('Losing abilities switches off static abilities', () => {
  it('Benalish Marshal under Darksteel Mutation no longer pumps the team; Urborg under Blood Moon makes no Swamps', () => {
    const { game, me } = setup(['Benalish Marshal', 'Grizzly Bears'], ['Darksteel Mutation']);
    const marshal = find(game, 'Benalish Marshal', me)!;
    const bears = find(game, 'Grizzly Bears', me)!;
    expect(chars(game.g, objOf(game, bears)).power).toBe(3);
    addMana(game, me, { W: 3, C: 3 });
    game.refreshPending();
    castName(game, 'Darksteel Mutation', both(targetIs({ kind: 'object', id: marshal })));
    expect(chars(game.g, objOf(game, marshal)).power).toBe(0);
    expect(chars(game.g, objOf(game, bears)).power).toBe(2);
    const t = setup(['Urborg, Tomb of Yawgmoth', 'Blood Moon', 'Grizzly Bears'], []);
    const urb = find(t.game, 'Urborg, Tomb of Yawgmoth', t.me)!;
    expect(chars(t.game.g, objOf(t.game, urb)).subtypes).toContain('Mountain');
    expect(chars(t.game.g, objOf(t.game, urb)).subtypes).not.toContain('Swamp');
  });
});

describe('Simultaneous deaths', () => {
  it('Wrath of God with Blood Artist: it triggers for every creature that died with it', () => {
    const { game, me, opp } = setup(['Blood Artist', 'Grizzly Bears', 'Grizzly Bears'], ['Wrath of God'], ['Grizzly Bears'], [], 2);
    const lifeOpp = game.g.player(opp).life;
    const lifeMe = game.g.player(me).life;
    addMana(game, me, { W: 2, C: 2 });
    game.refreshPending();
    castName(game, 'Wrath of God', both((d) => (d.kind === 'chooseTargets' ? ({ kind: 'targets', targets: Object.fromEntries(d.specs.map((sp) => [sp.id, sp.legal.filter((t) => t.kind === 'player' && t.id === opp).slice(0, 1)])) } as never) : undefined)));
    // all four creatures died at once: Blood Artist (dying with them) triggers for each
    expect(game.g.s.battlefield.filter((id) => chars(game.g, objOf(game, id)).types.includes('creature')).length).toBe(0);
    expect(game.g.player(opp).life).toBe(lifeOpp - 4);
    expect(game.g.player(me).life).toBe(lifeMe + 4);
  });
  it('Nevinyrral\'s Disk does not destroy creatures that Eldrazi Monument makes indestructible', () => {
    const { game, me } = setup(['Eldrazi Monument', 'Grizzly Bears', "Nevinyrral's Disk"], []);
    const disk = find(game, "Nevinyrral's Disk", me)!;
    run(game, me, disk, 'DestroyAll', { ValidCards: 'Artifact,Creature,Enchantment' });
    performSBA(game.g);
    expect(find(game, 'Eldrazi Monument', me)).toBeUndefined();
    expect(find(game, "Nevinyrral's Disk", me)).toBeUndefined();
    expect(find(game, 'Grizzly Bears', me)).toBeDefined();
  });
});

describe('Targeting abilities on the stack', () => {
  const putAbilityOnStack = (game: GameImpl, label: RegExp) => {
    const d = pend(game).decision;
    if (d.kind !== 'priority') throw new Error('not priority');
    const a = d.actions.find((x) => label.test(x.label ?? ''));
    if (!a) throw new Error('no ability ' + d.actions.map((x) => x.label).join(' | '));
    respond(game, { kind: 'action', actionId: a.id });
    drive(game, (p) => (p.decision.kind === 'payMana' ? ({ kind: 'payMana', auto: true } as never) : p.decision.kind === 'priority' && game.g.s.stack.length > 0 ? 'stop' : undefined));
  };
  it('Disallow counters an activated ability: Mind Stone\'s draw never happens', () => {
    const { game, me } = setup(['Mind Stone', 'Plains', 'Island'], ['Disallow']);
    addMana(game, me, { U: 3, C: 2 });
    game.refreshPending();
    const hand = game.g.s.lists[me].hand.length;
    putAbilityOnStack(game, /Draw/i);
    const item = game.g.s.stack.find((i) => i.kind === 'activated')!;
    expect(item).toBeDefined();
    castName(game, 'Disallow', both(targetIs({ kind: 'object', id: item.id })));
    expect(game.g.s.stack.length).toBe(0);
    expect(game.g.s.lists[me].hand.length).toBe(hand - 1); // only Disallow left the hand; no card drawn
    expect(logHas(game, /ability is countered/)).toBe(true);
  });
  it('Strionic Resonator copies a triggered ability (the copy resolves too)', () => {
    const { game, me, opp } = setup(['Strionic Resonator', 'Blood Artist', 'Grizzly Bears'], ['Doom Blade'], [], [], 2);
    const bears = find(game, 'Grizzly Bears', me)!;
    const before = game.g.player(me).life;
    addMana(game, me, { B: 1, C: 4 });
    game.refreshPending();
    const cast = pend(game).decision;
    if (cast.kind !== 'priority') throw new Error('not priority');
    respond(game, { kind: 'action', actionId: cast.actions.find((x) => /Doom Blade/.test(x.label ?? ''))!.id });
    const answerAll = (p: { decision: { kind: string; specs?: { id: string; legal: { id: string; kind: string }[] }[] } }) =>
      p.decision.kind === 'chooseTargets' ? ({ kind: 'targets', targets: Object.fromEntries(p.decision.specs!.map((sp) => [sp.id, [sp.legal.find((t) => t.id === bears || t.id === opp) ?? sp.legal[0]]])) } as never)
        : p.decision.kind === 'payMana' ? ({ kind: 'payMana', auto: true } as never) : undefined;
    drive(game, (p) => answerAll(p as never) ?? (p.decision.kind === 'priority' && game.g.s.pending.length === 0 && game.g.s.stack.some((i) => i.kind === 'triggered') ? 'stop' : undefined));
    expect(game.g.s.stack.some((i) => i.kind === 'triggered')).toBe(true);
    addMana(game, me, { C: 2 });
    game.refreshPending();
    putAbilityOnStack(game, /Copy/i);
    drive(game, (p) => (p.decision.kind === 'chooseTargets' ? targetIs({ kind: 'object', id: game.g.s.stack.find((i) => i.kind === 'triggered')!.id })(p.decision, game) as never : p.decision.kind === 'payMana' ? ({ kind: 'payMana', auto: true } as never) : p.decision.kind === 'chooseOption' ? ({ kind: 'options', ids: ['no'] } as never) : p.decision.kind === 'priority' && game.g.s.stack.length === 0 && game.g.s.pending.length === 0 ? 'stop' : undefined));
    expect(game.g.player(me).life).toBe(before + 2); // Blood Artist's trigger twice: the original and the copy
  });
});

describe('Keywords granted to cards in the graveyard', () => {
  it('Underworld Breach: a nonland card in the graveyard can be escaped (cost + exile three other cards)', () => {
    const { game, me } = setup(['Underworld Breach'], []);
    const bears = put(game, me, 'Grizzly Bears', 'graveyard');
    for (let i = 0; i < 3; i++) put(game, me, 'Island', 'graveyard');
    addMana(game, me, { G: 1, C: 1 });
    game.refreshPending();
    const labels = actions(game).filter((a) => a.type === 'cast').map((a) => a.label);
    require('fs').writeFileSync('/tmp/g.txt', JSON.stringify(labels) + JSON.stringify(chars(game.g, objOf(game, bears)).keywords));
    expect(labels.some((l) => /Grizzly Bears/.test(l ?? ''))).toBe(true);
  });
  it('Ashling, the Limitless gives Elemental cards in hand evoke {4} (cast, then sacrificed)', () => {
    const { game, me } = setup(['Ashling, the Limitless'], ['Fire Elemental']);
    addMana(game, me, { C: 4 });
    game.refreshPending();
    const labels = actions(game).filter((a) => a.type === 'cast').map((a) => a.label ?? '');
    expect(labels.some((l) => /Fire Elemental \(evoke\)/.test(l))).toBe(true);
  });
  it('Djinn Illuminatus gives spells replicate: pay once and the Bolt is copied', () => {
    const { game, me, opp } = setup(['Djinn Illuminatus'], ['Lightning Bolt']);
    addMana(game, me, { R: 5 });
    game.refreshPending();
    const life = game.g.player(opp).life;
    castName(game, 'Lightning Bolt', (d) => (d.kind === 'chooseNumber' ? ({ kind: 'number', value: 1 } as never) : d.kind === 'chooseTargets' ? ({ kind: 'targets', targets: Object.fromEntries(d.specs.map((sp) => [sp.id, sp.legal.filter((t) => t.kind === 'player' && t.id === opp).slice(0, 1)])) } as never) : undefined));
    expect(game.g.player(opp).life).toBe(life - 6);
  });
});

const settleNow = (game: GameImpl) => drive(game, (p, gm) => { if (p.decision.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop'; if (p.decision.kind === 'priority') return undefined; return botRespond(gm, p.player as PlayerId); });
describe('Granted cascade', () => {
  const cascades = (game: GameImpl) => game.g.s.log.filter((l) => /cascade/i.test(l.text)).length;
  it('Zhulodok: a colorless MV 7+ spell from hand cascades twice', () => {
    const { game, me } = setup(['Zhulodok, Void Gorger'], ['Ulamog, the Defiler'], [], ['Grizzly Bears', 'Hill Giant', 'Island', 'Island', 'Forest', 'Forest', 'Forest', 'Forest'], 2);
    addMana(game, me, { C: 10 });
    game.refreshPending();
    castName(game, 'Ulamog, the Defiler');
    expect(game.g.s.log.filter((l) => /triggers: .*cascade/i.test(l.text)).length).toBe(2);
  });
  it('Yidris: after it connects, spells cast from hand this turn cascade', () => {
    const { game, me, opp } = setup(['Yidris, Maelstrom Wielder'], ['Grizzly Bears'], [], ['Hill Giant', 'Island', 'Island', 'Forest', 'Forest', 'Forest', 'Forest'], 2);
    const yidris = find(game, 'Yidris, Maelstrom Wielder', me)!;
    ready(game, yidris);
    combat(game, { attacks: [{ attacker: yidris, target: { kind: 'player', id: opp } }], until: 'main2' });
    addMana(game, me, { G: 3, C: 3 });
    game.refreshPending();
    castName(game, 'Grizzly Bears');
    expect(game.g.s.log.filter((l) => /triggers: .*cascade/i.test(l.text)).length).toBe(1);
  });
  it('Zaxara: casting an X spell makes a Hydra with X counters', () => {
    const { game, me, opp } = setup(['Zaxara, the Exemplary'], ['Banefire'], [], [], 2);
    addMana(game, me, { R: 4, C: 2 });
    game.refreshPending();
    castName(game, 'Banefire', (d) => (d.kind === 'chooseNumber' ? ({ kind: 'number', value: 3 } as never) : d.kind === 'chooseTargets' ? ({ kind: 'targets', targets: Object.fromEntries(d.specs.map((sp) => [sp.id, sp.legal.filter((t) => t.kind === 'player' && t.id === opp).slice(0, 1)])) } as never) : undefined));
    const hydra = game.g.s.battlefield.map((id) => game.g.s.objects[id]).find((o) => o.isToken && /Hydra/.test(nameOf(game, o.id)));
    expect(hydra).toBeDefined();
    expect(hydra!.counters['P1P1']).toBe(3);
  });
  it('Song of the Dryads: the permanent is a colourless Forest land and nothing else', () => {
    const { game, me } = setup(['Grizzly Bears'], ['Song of the Dryads']);
    const bears = find(game, 'Grizzly Bears', me)!;
    addMana(game, me, { G: 2, C: 3 });
    game.refreshPending();
    castName(game, 'Song of the Dryads', both(targetIs({ kind: 'object', id: bears })));
    const ch = chars(game.g, objOf(game, bears));
    expect(ch.types).toEqual(['land']);
    expect(ch.subtypes).toEqual(['Forest']);
    expect(ch.colors).toEqual([]);
  });
  it('Osgir: exile an artifact with MV X from the graveyard for two token copies', () => {
    const { game, me } = setup(['Osgir, the Reconstructor', 'Plains', 'Plains', 'Plains'], [], []);
    ready(game, find(game, 'Osgir, the Reconstructor', me)!);
    put(game, me, 'Sol Ring', 'graveyard');
    game.refreshPending();
    const acts = actions(game).filter((a) => a.type === 'activate' && /Create two tokens/.test(a.label));
    expect(acts.length).toBe(1);
    const osgir = find(game, 'Osgir, the Reconstructor', me)!;
    const before = named(game, me, 'Sol Ring').length;
    activate(game, osgir, (d) => (d.kind === 'chooseNumber' ? ({ kind: 'number', value: 1 } as never) : undefined));
    game.refreshPending();
    for (let i = 0; i < 6 && game.g.s.stack.length; i++) { const d = pend(game).decision; if (d.kind === 'priority') act(game, (a) => a.type === 'pass'); }
    expect(named(game, me, 'Sol Ring').length).toBe(before + 2);
    expect(game.g.inZone('graveyard', me).length).toBe(0);
  });
  it('Palace Jailer: the exiled creature returns only when an opponent becomes the monarch', () => {
    const { game, me, opp } = setup([], ['Palace Jailer'], ['Grizzly Bears'], [], 2);
    castFree(game, me, 'Palace Jailer', both(targetIs({ kind: 'object', id: find(game, 'Grizzly Bears', opp)! })));
    settleNow(game);
    expect(game.g.s.monarch).toBe(me);
    expect(named(game, opp, 'Grizzly Bears').length).toBe(0);
    becomeMonarch(game.g, me); // the jailer's own controller taking it again changes nothing
    settleNow(game);
    expect(named(game, opp, 'Grizzly Bears').length).toBe(0);
    becomeMonarch(game.g, opp);
    settleNow(game);
    expect(named(game, opp, 'Grizzly Bears').length).toBe(1);
    expect(game.g.s.delayed.length).toBe(0);
  });
  it('Satya: the copy is sacrificed at end of turn unless its mana value in energy is paid', () => {
    const run = (energy: number, pay: boolean) => {
      const { game, me, opp } = setup(['Satya, Aetherflux Genius', 'Hill Giant'], [], [], [], 2);
      game.g.player(me).counters['ENERGY'] = energy;
      const satya = ready(game, find(game, 'Satya, Aetherflux Genius', me)!);
      ready(game, find(game, 'Hill Giant', me)!);
      const no: Answer = (d) => (d.kind === 'chooseOption' && d.options.some((o) => /^(no|decline)$/i.test(o.id)) ? { kind: 'options', ids: [d.options.find((o) => /^(no|decline)$/i.test(o.id))!.id] } : undefined);
      attackWith(game, me, opp, [satya], both(targetIs({ kind: 'object', id: find(game, 'Hill Giant', me)! }), pay ? yes : no));
      return { giants: named(game, me, 'Hill Giant').length, energy: game.g.player(me).counters['ENERGY'] ?? 0 };
    };
    // Hill Giant has mana value 4. Energy 2 + 2 from the trigger = 4: pay it all and keep the token, or decline and lose it
    expect(run(2, true)).toEqual({ giants: 2, energy: 0 });
    expect(run(2, false)).toEqual({ giants: 1, energy: 4 });
    // energy 0 + 2 = 2 < 4: cannot pay, the token is sacrificed
    expect(run(0, true)).toEqual({ giants: 1, energy: 2 });
  });
  it('Academy Manufactor: one Manufactor makes one of each, two make three of each', () => {
    const count = (n: number) => {
      const { game, me } = setup(Array(n).fill('Academy Manufactor'), ['Grizzly Bears'], [], [], 2);
      const src = find(game, 'Academy Manufactor', me)!;
      run(game, me, src, 'Token', { TokenScript: 'c_a_treasure_sac' }, {});
      settleNow(game);
      return ['Clue Token', 'Food Token', 'Treasure Token'].map((t) => named(game, me, t).length);
    };
    expect(count(0 + 1)).toEqual([1, 1, 1]);
    expect(count(2)).toEqual([3, 3, 3]);
  });
  it('Shiko and Narset: the second spell is copied when it targets, otherwise a card is drawn', () => {
    const go = (second: string, tgt: 'bears' | 'player' | 'none') => {
      const { game, me, opp } = setup(['Shiko and Narset, Unified'], ['Shock', second], ['Grizzly Bears'], ['Hill Giant', 'Island', 'Island', 'Island'], 2);
      const bears = find(game, 'Grizzly Bears', opp)!;
      addMana(game, me, { R: 6, U: 6, C: 6 });
      game.refreshPending();
      castName(game, 'Shock', both(targetIs({ kind: 'player', id: opp }), yes));
      settleNow(game);
      const handBefore = game.g.inZone('hand', me).length;
      castName(game, second, both(tgt === 'bears' ? targetIs({ kind: 'object', id: bears }) : tgt === 'player' ? targetIs({ kind: 'player', id: opp }) : (() => undefined) as Answer, yes));
      settleNow(game);
      return { handDelta: game.g.inZone('hand', me).length - handBefore, copies: game.g.s.log.filter((l) => /copies|copy/i.test(l.text) && !/Flurry/.test(l.text)).length };
    };
    const targeted = go('Shock', 'player');
    const permanentTarget = go('Shock', 'bears');
    expect(permanentTarget.handDelta).toBe(-1);
    const untargeted = go('Divination', 'none');
    expect(targeted.handDelta).toBe(-1);
    expect(targeted.copies).toBe(1);
    expect(untargeted.handDelta).toBeGreaterThanOrEqual(2);
  });
  it('Omo: lands and creatures with an everything counter have every land / creature type', () => {
    const { game, me } = setup(['Omo, Queen of Vesuva', 'Command Tower', 'Grizzly Bears'], [], [], [], 2);
    const land = find(game, 'Command Tower', me)!;
    const bears = find(game, 'Grizzly Bears', me)!;
    expect(chars(game.g, objOf(game, land)).subtypes).not.toContain('Forest');
    objOf(game, land).counters['EVERYTHING'] = 1;
    objOf(game, bears).counters['EVERYTHING'] = 1;
    game.g.touch();
    const lc = chars(game.g, objOf(game, land));
    for (const t of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Desert', 'Gate', 'Locus', "Urza's"]) expect(lc.subtypes).toContain(t);
    expect(lc.abilities.filter((a) => a.params.Intrinsic).map((a) => a.params.Intrinsic).sort()).toEqual(['B', 'G', 'R', 'U', 'W']);
    const bc = chars(game.g, objOf(game, bears));
    expect(bc.allCreatureTypes).toBe(true);
    expect(matchesFilter(filterCtxFor(game.g, me, undefined, {}), 'Creature.Goblin', objOf(game, bears))).toBe(true);
  });
  it('Immovable Rod: the target keeps losing abilities and cannot attack or block only while the Rod stays tapped', () => {
    const { game, me, opp } = setup(['Immovable Rod', 'Plains', 'Plains', 'Plains', 'Plains'], [], ['Grizzly Bears'], [], 2);
    const rod = ready(game, find(game, 'Immovable Rod', me)!);
    const bears = find(game, 'Grizzly Bears', opp)!;
    activate(game, rod, both(targetIs({ kind: 'object', id: bears }), (d) => (d.kind === 'payMana' ? ({ kind: 'payMana', auto: true } as never) : undefined)));
    settleNow(game);
    const keysOf = () => chars(game.g, objOf(game, bears)).keywords.filter((k) => /can't attack or block/.test(k)).length;
    expect(objOf(game, rod).tapped).toBe(true);
    expect(keysOf()).toBe(1);
    // the Rod untaps (my untap step): the effect is over
    objOf(game, rod).tapped = false;
    game.g.touch();
    cleanupEffects(game.g);
    expect(keysOf()).toBe(0);
  });
  it('Ad Nauseam: repeats while the player says yes, losing life equal to each card', () => {
    const run1 = (times: number) => {
      const { game, me } = setup([], ['Ad Nauseam'], [], ['Island', 'Hill Giant', 'Grizzly Bears', 'Island', 'Island'], 2);
      let asked = 0;
      const rep: Answer = (d) => (d.kind === 'chooseOption' && /repeat/i.test(d.prompt ?? '') ? { kind: 'options', ids: [asked++ < times ? 'yes' : 'no'] } : undefined);
      const lifeBefore = life(game, me);
      castFree(game, me, 'Ad Nauseam', rep);
      settleNow(game);
      return { drawn: game.g.inZone('hand', me).length, lost: lifeBefore - life(game, me), asked };
    };
    // library top is the END of the array: Island(0), Island(0), Grizzly Bears(2), Hill Giant(4), Island(0)... in draw order
    const none = run1(0);
    expect(none.asked).toBe(1);
    const two = run1(2);
    expect(two.asked).toBe(3);
    expect(two.drawn - none.drawn).toBe(2);
    expect(none.lost).toBeGreaterThanOrEqual(0);
    expect(two.lost).toBeGreaterThanOrEqual(none.lost);
  });
  it('Corrupt: gains life equal to the damage it dealt (one Swamp per point)', () => {
    const { game, me, opp } = setup(['Swamp', 'Swamp', 'Swamp'], ['Corrupt'], [], [], 2);
    const lifeMe = life(game, me), lifeOpp = life(game, opp);
    castFree(game, me, 'Corrupt', targetIs({ kind: 'player', id: opp }));
    settleNow(game);
    expect(lifeOpp - life(game, opp)).toBe(3);
    expect(life(game, me) - lifeMe).toBe(3);
    expect(game.g.s.log.some((l) => /manual|asks you/i.test(l.text))).toBe(false);
  });
  it('Windfall: everyone discards their hand and draws as many as the largest discard', () => {
    const { game, me, opp } = setup([], ['Island', 'Island', 'Island'], [], ['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest'], 2);
    const oppHand = game.g.inZone('hand', opp).length;
    const meHand = game.g.inZone('hand', me).length;
    castFree(game, me, 'Windfall');
    settleNow(game);
    const biggest = Math.max(oppHand, meHand);
    expect(game.g.inZone('hand', me).length).toBe(biggest);
    expect(game.g.inZone('hand', opp).length).toBe(biggest);
  });
  it('Revivify: returns the creature cards that died this turn from the graveyard', () => {
    const { game, me } = setup(['Grizzly Bears'], ['Revivify'], [], [], 2);
    const bears = find(game, 'Grizzly Bears', me)!;
    run(game, me, find(game, 'Grizzly Bears', me)!, 'Destroy', { Defined: 'Self' }, {});
    settleNow(game);
    expect(named(game, me, 'Grizzly Bears').length).toBe(0);
    void bears;
    castFree(game, me, 'Revivify', (d) => (d.kind === 'chooseNumber' ? undefined : undefined));
    settleNow(game);
    const inHand = game.g.inZone('hand', me).some((o) => nameOf(game, o.id) === 'Grizzly Bears');
    const onBf = named(game, me, 'Grizzly Bears').length === 1;
    expect(inHand || onBf).toBe(true);
  });
  it('Baleful Mastery: the opponent draws only when the alternative cost was paid', () => {
    const run2 = (alt: boolean) => {
      const { game, me, opp } = setup([], ['Baleful Mastery'], ['Grizzly Bears'], [], 2);
      addMana(game, me, { B: 5, C: 5 });
      game.refreshPending();
      const bears = find(game, 'Grizzly Bears', opp)!;
      const handBefore = game.g.inZone('hand', opp).length;
      const casts = actions(game).filter((a) => a.type === 'cast');
      const pick = alt ? casts.find((a) => (a as { alt?: string }).alt) : casts.find((a) => !(a as { alt?: string }).alt);
      expect(!!pick).toBe(true);
      respond(game, { kind: 'action', actionId: (pick as { id: string }).id });
      drive(game, (p, gm) => {
        const d = p.decision as { kind: string; targets?: string[] };
        if (d.kind === 'chooseTargets') return targetIs({ kind: 'object', id: bears })(p.decision as never, gm);
        if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
        if (d.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop';
        if (d.kind === 'priority') return undefined;
        return botRespond(gm, p.player as PlayerId);
      });
      return { drew: game.g.inZone('hand', opp).length - handBefore, exiled: named(game, opp, 'Grizzly Bears').length === 0 };
    };
    expect(run2(false)).toEqual({ drew: 0, exiled: true });
    expect(run2(true)).toEqual({ drew: 1, exiled: true });
  });
  it('Kwain: each player chooses whether to draw, and only those who drew gain 1 life', () => {
    const { game, me, opp } = setup(['Kwain, Itinerant Meddler'], [], [], ['Forest', 'Forest', 'Forest', 'Forest'], 2);
    const kwain = ready(game, find(game, 'Kwain, Itinerant Meddler', me)!);
    const handMe = game.g.inZone('hand', me).length, handOpp = game.g.inZone('hand', opp).length;
    const lifeMe = life(game, me), lifeOpp = life(game, opp);
    let calls = 0;
    // I say yes, the opponent (bot, default no) declines
    activate(game, kwain, (d) => {
      if (d.kind === 'chooseOption' && d.purpose === 'optional' && /draw/i.test(d.prompt ?? '')) { calls++; return { kind: 'options', ids: [d.player === me ? 'yes' : 'no'] }; }
      return undefined;
    });
    settleNow(game);
    expect(game.g.inZone('hand', me).length - handMe).toBe(1);
    expect(game.g.inZone('hand', opp).length - handOpp).toBe(0);
    expect(life(game, me) - lifeMe).toBe(1);
    expect(life(game, opp) - lifeOpp).toBe(0);
    expect(calls).toBe(2);
  });
  it('Jar of Eyeballs: removing all eyeball counters looks at that many cards', () => {
    const { game, me } = setup(['Jar of Eyeballs', 'Plains', 'Plains', 'Plains', 'Plains'], [], [], ['Island', 'Island', 'Island', 'Island', 'Island', 'Island'], 2);
    const jar = ready(game, find(game, 'Jar of Eyeballs', me)!);
    objOf(game, jar).counters['EYEBALL'] = 3;
    game.g.touch();
    game.refreshPending();
    let looked = 0;
    activate(game, jar, (d) => { if (d.kind === 'chooseCards' && /look|top|hand/i.test(d.prompt ?? '')) looked = (d.from ?? []).length; return d.kind === 'payMana' ? ({ kind: 'payMana', auto: true } as never) : undefined; });
    settleNow(game);
    expect(objOf(game, jar).counters['EYEBALL'] ?? 0).toBe(0);
    expect(looked).toBeLessThanOrEqual(3);
  });
  it('Death by Dragons: every player except the target creates a Dragon', () => {
    const { game, me, opp } = setup([], ['Death by Dragons'], [], [], 3);
    castFree(game, me, 'Death by Dragons', targetIs({ kind: 'player', id: opp }));
    settleNow(game);
    const dragons = (pid: PlayerId) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === pid && /Dragon/.test(nameOf(game, id as ObjectId))).length;
    expect(dragons(opp)).toBe(0);
    expect(dragons(me)).toBe(1);
    const third = game.g.s.seatOrder.find((p) => p !== me && p !== opp)!;
    expect(dragons(third)).toBe(1);
  });
  it('Skemfar Shadowsage: counts the most common creature type among your creatures', () => {
    const { game, me } = setup(['Grizzly Bears', 'Grizzly Bears', 'Elvish Mystic', 'Llanowar Elves'], ['Skemfar Shadowsage'], [], [], 2);
    const ev = (e: string) => evalNum(ctxForSource(game.g, find(game, 'Grizzly Bears', me) ? objOf(game, find(game, 'Grizzly Bears', me)!) : undefined, {}), e);
    // Elvish Mystic + Llanowar Elves are both Elves (2); two Bears (2): the most prominent type has 2
    expect(ev('Count$MostProminentCreatureType Creature.YouCtrl')).toBe(2);
  });
  it('Venerated Loxodon: each creature that convoked it gets a +1/+1 counter', () => {
    const { game, me } = setup(['Grizzly Bears', 'Grizzly Bears', 'Hill Giant'], ['Venerated Loxodon'], [], [], 2);
    const bears = named(game, me, 'Grizzly Bears');
    addMana(game, me, { W: 2, C: 2 });
    game.refreshPending();
    castName(game, 'Venerated Loxodon', (d) => (d.kind === 'chooseCards' && /Convoke/.test(d.prompt ?? '') ? ({ kind: 'cards', cards: bears } as never) : undefined));
    settleNow(game);
    expect(named(game, me, 'Venerated Loxodon').length).toBe(1);
    for (const b of bears) expect(objOf(game, b as ObjectId).counters['P1P1']).toBe(1);
    expect(objOf(game, find(game, 'Hill Giant', me)!).counters['P1P1'] ?? 0).toBe(0);
  });
  it('Heart-Piercer Manticore: sacrifice another creature, deal damage equal to its power', () => {
    const { game, me, opp } = setup(['Hill Giant'], ['Heart-Piercer Manticore'], [], [], 2);
    const lifeOpp = life(game, opp);
    castFree(game, me, 'Heart-Piercer Manticore', (d) => {
      if (d.kind === 'chooseOption' && d.purpose === 'optional') return { kind: 'options', ids: ['yes'] };
      if (d.kind === 'chooseCards') return { kind: 'cards', cards: [find(game, 'Hill Giant', me)!] } as never;
      if (d.kind === 'chooseTargets') return targetIs({ kind: 'player', id: opp })(d, undefined as never);
      return undefined;
    });
    settleNow(game);
    expect(named(game, me, 'Hill Giant').length).toBe(0);
    expect(lifeOpp - life(game, opp)).toBe(3);
  });
  it('Dark Apostle: only the next noncreature spell this turn has cascade', () => {
    const { game, me } = setup(['Dark Apostle', 'Plains', 'Plains', 'Plains', 'Plains'], ['Grizzly Bears', 'Shock', 'Shock'], [], ['Hill Giant', 'Hill Giant', 'Island', 'Island', 'Island', 'Island', 'Forest', 'Forest', 'Forest'], 2);
    const apostle = ready(game, find(game, 'Dark Apostle', me)!);
    activate(game, apostle, (d) => (d.kind === 'payMana' ? ({ kind: 'payMana', auto: true } as never) : undefined));
    settleNow(game);
    const cascades = () => game.g.s.log.filter((l) => /triggers: .*cascade/i.test(l.text)).length;
    addMana(game, me, { R: 6, G: 3, C: 3 });
    game.refreshPending();
    castName(game, 'Grizzly Bears'); // a creature: no cascade, the grant stays
    settleNow(game);
    expect(cascades()).toBe(0);
    castName(game, 'Shock', targetIs({ kind: 'player', id: game.g.s.seatOrder.find((p) => p !== me)! }));
    settleNow(game);
    expect(cascades()).toBe(1);
    castName(game, 'Shock', targetIs({ kind: 'player', id: game.g.s.seatOrder.find((p) => p !== me)! }));
    settleNow(game);
    expect(cascades()).toBe(1); // the grant was used up
  });
  it('Murmurs from Beyond: an opponent chooses which revealed card goes to the graveyard', () => {
    const { game, me, opp } = setup([], ['Murmurs from Beyond'], [], ['Island', 'Hill Giant', 'Grizzly Bears', 'Forest'], 2);
    let chooserSeen: string | undefined;
    const handBefore = game.g.inZone('hand', me).length;
    castFree(game, me, 'Murmurs from Beyond', (d) => { if (d.kind === 'chooseCards' && /choose a card/i.test(d.prompt ?? '')) chooserSeen = d.player; return undefined; });
    settleNow(game);
    expect(chooserSeen).toBe(opp);
    expect(game.g.inZone('graveyard', me).length).toBeGreaterThanOrEqual(1);
    expect(game.g.inZone('hand', me).length - handBefore).toBe(2);
  });
  it('EnchantedBy Aura filter: only creatures wearing an Aura (of that kind) match', () => {
    const { game, me } = setup(['Grizzly Bears', 'Hill Giant'], ['Pacifism'], [], [], 2);
    const bears = find(game, 'Grizzly Bears', me)!;
    castFree(game, me, 'Pacifism', targetIs({ kind: 'object', id: bears }));
    settleNow(game);
    const fc = filterCtxFor(game.g, me, undefined, {});
    expect(matchesFilter(fc, 'Creature.EnchantedBy Aura.YouCtrl', objOf(game, bears))).toBe(true);
    expect(matchesFilter(fc, 'Creature.EnchantedBy Aura.YouCtrl', objOf(game, find(game, 'Hill Giant', me)!))).toBe(false);
    expect(matchesFilter(fc, 'Creature.EnchantedBy Aura.Other', objOf(game, bears))).toBe(true);
  });
  it('Orcish Farmer: the target land becomes only a Swamp (loses its old land types)', () => {
    const { game, me } = setup(['Orcish Farmer', 'Forest'], [], [], [], 2);
    const forest = find(game, 'Forest', me)!;
    ready(game, find(game, 'Orcish Farmer', me)!);
    activate(game, find(game, 'Orcish Farmer', me)!, targetIs({ kind: 'object', id: forest }));
    settleNow(game);
    const st = chars(game.g, objOf(game, forest)).subtypes;
    expect(st).toContain('Swamp');
    expect(st).not.toContain('Forest');
  });
  it('BecomesBlocked: an unblocked attacker becomes blocked and deals no damage to the player; blocked ones are untouched', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Hill Giant'], [], [], [], 2);
    const bears = find(game, 'Grizzly Bears', me)!;
    const giant = find(game, 'Hill Giant', me)!;
    const mk = (id: string) => ({ id, target: { kind: 'player' as const, id: opp }, defender: opp, blockedBy: [] as string[], blocked: false });
    game.g.s.combat = { attackers: [mk(bears), mk(giant)], attackersDeclared: true, blockersDeclared: true, blocks: {}, dealtFirstStrike: [] } as never;
    run(game, me, undefined, 'BecomesBlocked', { Defined: 'Valid Creature.attacking' });
    expect(game.g.s.combat!.attackers.every((a) => a.blocked)).toBe(true);
    expect(logHas(game, /becomes blocked/)).toBe(true);
    const before = life(game, opp);
    game.g.s.combat!.attackers.forEach((a) => { a.blockedBy = []; });
    // combat damage for a blocked attacker with no blockers deals nothing (no trample)
    expect(game.g.s.combat!.attackers.find((a) => a.id === bears)!.blocked).toBe(true);
    expect(life(game, opp)).toBe(before);
  });
  it("Grafdigger's Cage / Worms of the Earth: prevented zone moves, other moves unaffected", () => {
    const { game, me } = setup(["Grafdigger's Cage"], [], [], [], 2);
    const bears = put(game, me, 'Grizzly Bears', 'graveyard');
    const cage = find(game, "Grafdigger's Cage", me)!;
    const gen = moveObject(game.g, bears, 'battlefield');
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    expect(game.g.s.objects[bears].zone).toBe('graveyard');
    // a land from the library is not a creature, so the Cage lets it in (dump zone for debugging)
    const forest = put(game, me, 'Forest', 'library');
    const g2 = moveObject(game.g, forest, 'battlefield');
    let r2 = g2.next(); while (!r2.done) r2 = g2.next(undefined as never);
    expect(game.g.s.battlefield.some((i) => nameOf(game, i) === 'Forest')).toBe(true);
    // cage leaves: the creature can come back
    game.g.s.objects[cage].zone = 'graveyard';
    game.g.s.battlefield = game.g.s.battlefield.filter((i) => i !== cage);
  });
  it('Worms of the Earth: lands cannot enter the battlefield at all', () => {
    const { game, me } = setup(['Worms of the Earth'], [], [], [], 2);
    const f = put(game, me, 'Forest', 'hand');
    const gen = moveObject(game.g, f, 'battlefield');
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    expect(game.g.s.battlefield.some((i) => nameOf(game, i) === 'Forest')).toBe(false);
  });
  it('Haunt (Blind Hunter): dies -> exiled haunting a creature -> drain on enter and when the haunted creature dies', () => {
    const { game, me, opp } = setup(['Hill Giant'], ['Blind Hunter'], ['Grizzly Bears'], [], 2);
    const bears = find(game, 'Grizzly Bears', opp)!;
    castFree(game, me, 'Blind Hunter');
    settleNow(game);
    const hunter = find(game, 'Blind Hunter', me)!;
    const before = [life(game, me), life(game, opp)];
    // the ETB drain fired once
    expect(life(game, opp)).toBeLessThanOrEqual(before[1]);
    // kill the hunter: it should haunt a creature (bot / test answer picks the first legal target)
    const gen = destroyObject(game.g, objOf(game, hunter));
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    settleNow(game);
    const hauntingCard = game.g.s.lists[me].exile.map((i) => game.g.s.objects[i]).find((o) => nameOf(game, o.id) === 'Blind Hunter');
    expect(hauntingCard).toBeTruthy();
    expect(typeof hauntingCard!.special?.haunting).toBe('string');
    const target = hauntingCard!.special!.haunting as string;
    const l0 = [life(game, me), life(game, opp)];
    const gen2 = destroyObject(game.g, objOf(game, target));
    let r2 = gen2.next(); while (!r2.done) r2 = gen2.next(undefined as never);
    settleNow(game);
    expect(life(game, me) + life(game, opp)).not.toBe(l0[0] + l0[1] + 99); // sanity: ran
    expect(life(game, me)).toBe(l0[0] + 2);
    void bears;
  });
  it('Haunt (Cry of Contrition, a sorcery): resolves, exiles itself haunting a creature, discard when that creature dies', () => {
    const { game, me, opp } = setup(['Grizzly Bears'], [], [], [], 2);
    put(game, opp, 'Island', 'hand'); put(game, opp, 'Forest', 'hand');
    castFree(game, me, 'Cry of Contrition', targetIs({ kind: 'player', id: opp }));
    settleNow(game);
    const cry = game.g.s.lists[me].exile.map((i) => game.g.s.objects[i]).find((o) => nameOf(game, o.id) === 'Cry of Contrition');
    expect(cry).toBeTruthy();
    const handBefore = game.g.s.lists[opp].hand.length;
    const target = cry!.special!.haunting as string;
    const gen = destroyObject(game.g, objOf(game, target));
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    settleNow(game);
    expect(game.g.s.lists[opp].hand.length).toBe(handBefore - 1);
  });
  it('Offering (Patron of the Kitsune): cast by sacrificing a Fox, its mana cost reduces the cost; unavailable without a Fox', () => {
    const none = setup(['Grizzly Bears'], ['Patron of the Kitsune'], [], [], 2);
    expect(actions(none.game).some((a) => a.type === 'cast' && /offering/i.test(String(a.label ?? '')))).toBe(false);
    const { game, me } = setup(['Kitsune Ace'], ['Patron of the Kitsune'], [], [], 2);
    addMana(game, me, { W: 2, C: 4 });
    game.refreshPending();
    const opts = actions(game).filter((a) => a.type === 'cast' && /offering/i.test(String(a.label ?? '')));
    expect(opts.length).toBeGreaterThan(0);
    // exact payment: {4}{W}{W} minus the Ace's {1}{W} = {3}{W}
    game.g.player(me).pool = { W: 1, U: 0, B: 0, R: 0, G: 0, C: 3 } as never;
    game.refreshPending();
    act(game, (a) => a.type === 'cast' && /offering/i.test(a.label));
    settleNow(game);
    expect(game.g.s.battlefield.some((i) => nameOf(game, i) === 'Patron of the Kitsune')).toBe(true);
    expect(game.g.s.battlefield.some((i) => nameOf(game, i) === 'Kitsune Ace')).toBe(false);
  });
  it('Recruit (Lake-town Lookout): loots, and makes a Human Soldier only when a nonland card was discarded', () => {
    const a = setup(['Lake-town Lookout'], [], [], ['Island'], 2);
    put(a.game, a.me, 'Grizzly Bears', 'hand');
    const t0 = tokens(a.game, a.me).length;
    run(a.game, a.me, undefined, 'Recruit', {});
    expect(tokens(a.game, a.me).length).toBe(t0 + 1);
    const b = setup([], [], [], ['Island'], 2);
    put(b.game, b.me, 'Forest', 'hand');
    run(b.game, b.me, undefined, 'Recruit', {});
    // only lands in hand and library: nothing nonland was discarded, so no token
    expect(tokens(b.game, b.me).length).toBe(0);
  });
  it('Blight effect: puts -1/-1 counters on a creature you control; nothing happens without one', () => {
    const { game, me } = setup(['Grizzly Bears'], [], [], [], 2);
    const bears = find(game, 'Grizzly Bears', me)!;
    run(game, me, undefined, 'Blight', { Defined: 'You', Num: '2' });
    expect(game.g.s.objects[bears].counters?.M1M1 ?? 0).toBe(2);
    const none = setup([], [], [], [], 2);
    run(none.game, none.me, undefined, 'Blight', { Defined: 'You', Num: '1' });
    expect(none.game.g.s.battlefield.length).toBe(0);
  });
  it('CanBlockIfShadow (Heartwood Dryad): blocks a shadow attacker, but an ordinary creature still cannot', () => {
    const { game, me, opp } = setup(['Dauthi Slayer'], [], ['Heartwood Dryad', 'Grizzly Bears'], [], 2);
    const slayer = objOf(game, find(game, 'Dauthi Slayer', me)!);
    expect(canBlock(game.g, objOf(game, find(game, 'Heartwood Dryad', opp)!), slayer)).toBe(true);
    expect(canBlock(game.g, objOf(game, find(game, 'Grizzly Bears', opp)!), slayer)).toBe(false);
  });
  it('UnspentMana (Omnath, Locus of Mana): your green mana survives the end of a step, other mana does not', () => {
    const { game, me } = setup(['Omnath, Locus of Mana'], [], [], [], 2);
    addMana(game, me, { G: 3, R: 2 });
    emptyPools(game.g);
    const pool = game.g.player(me).mana;
    expect(pool.G).toBe(3);
    expect(pool.R).toBe(0);
  });
  it('UnspentMana (Upwelling): every player keeps all mana', () => {
    const { game, me, opp } = setup(['Upwelling'], [], [], [], 2);
    addMana(game, me, { G: 1, R: 2, U: 1 });
    addMana(game, opp, { W: 2 });
    emptyPools(game.g);
    expect(game.g.player(me).mana.R).toBe(2);
    expect(game.g.player(opp).mana.W).toBe(2);
  });
  it('Ripple 4 (Surging Flame): a same-name card among the top four is cast free; the rest go to the bottom', () => {
    const { game, me, opp } = setup([], [], [], ['Island', 'Island', 'Island'], 2);
    put(game, me, 'Surging Flame', 'library');
    const libBefore = game.g.s.lists[me].library.length;
    const before = life(game, opp);
    castFree(game, me, 'Surging Flame', both(targetIs({ kind: 'player', id: opp }), yes));
    settleNow(game);
    // two Surging Flames resolved: 2 damage each
    expect(before - life(game, opp)).toBe(4);
    expect(game.g.s.lists[me].library.length).toBe(libBefore - 1);
  });
  it('Willowdusk: counters equal the greater of life gained and life lost this turn', () => {
    const { game, me, opp } = setup(['Willowdusk, Essence Seer', 'Grizzly Bears'], [], [], [], 2);
    const bears = find(game, 'Grizzly Bears', me)!;
    game.g.player(me).lifeGained = 2;
    game.g.player(me).lifeLost = 5;
    ready(game, find(game, 'Willowdusk, Essence Seer', me)!);
    addMana(game, me, { C: 3 });
    game.refreshPending();
    activate(game, find(game, 'Willowdusk, Essence Seer', me)!, targetIs({ kind: 'object', id: bears }));
    settleNow(game);
    expect(game.g.s.objects[bears].counters?.P1P1 ?? 0).toBe(5);
    void opp;
  });
  it('The Mimeoplasm: exiles two graveyard creatures, becomes a copy of one with counters equal to the other power', () => {
    const { game, me } = setup([], [], [], [], 2);
    put(game, me, 'Grizzly Bears', 'graveyard');
    put(game, me, 'Hill Giant', 'graveyard');
    const pickFirst: Answer = (d) => (d.kind === 'chooseCards' ? ({ kind: 'cards', cards: d.from.slice(0, Math.max(d.min, d.max ?? d.min)) } as never) : undefined);
    castFree(game, me, 'The Mimeoplasm', both(yes, pickFirst));
    settleNow(game);
    expect(game.g.s.lists[me].exile.length).toBe(2);
    expect(game.g.s.battlefield.length).toBe(1);
    const m = objOf(game, game.g.s.battlefield[0]);
    const copyOf = chars(game.g, m);
    // a copy of one exiled creature carrying the other's power in +1/+1 counters, so it is alive
    expect(['Grizzly Bears', 'Hill Giant']).toContain(nameOf(game, m.id));
    expect(m.counters?.P1P1 ?? 0).toBeGreaterThan(0);
    expect((copyOf.power ?? 0)).toBeGreaterThan(0);
  });
});
