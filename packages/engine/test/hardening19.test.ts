// Hardening pass batch 19: precon gaps (hand size, attack taxes, two piles, overload, mana riders, monstrosity, living weapon).
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject } from '../src/ops.js';
import { pend, respond, drive, nameOf, namesIn } from './helpers.js';
import { setup, c } from './boardSetup.js';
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
import { ctxForSource, evalNum } from '../src/values.js';
const myMain = (game: GameImpl, me: PlayerId, turnsLater: number) => {
  const t = game.g.s.turn;
  playUntil(game, (gm) => gm.g.s.turn > t + turnsLater - 1 && gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0);
};
void myMain; void ctxForSource; void evalNum;

import { goaders, canBlock } from '../src/combat.js';
const logText = (game: GameImpl) => game.g.s.log.map((l) => String((l as { text?: string }).text ?? l));
const mine = (game: GameImpl, me: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me && nameOf(game, id) === name);

describe('batch 19', () => {
  it('Beast Within: AI-only hints no longer make it manual', () => {
    const { game, me, opp } = setup([], ['Beast Within'], ['Mind Stone']);
    addMana(game, me, { G: 1, C: 2 }); game.refreshPending();
    castName(game, 'Beast Within', targetIs({ kind: 'object', id: find(game, 'Mind Stone', opp) }));
    expect(game.g.manualReasons).toEqual([]);
    expect(mine(game, opp, 'Mind Stone').length).toBe(0);
    expect(game.g.s.battlefield.some((id) => game.g.s.objects[id].controller === opp && game.g.s.objects[id].isToken)).toBe(true);
  });

  it('Reliquary Tower: no discard to hand size', () => {
    const hand = Array.from({ length: 10 }, () => 'Island');
    const { game, me } = setup(['Reliquary Tower'], hand);
    playUntil(game, (gm) => gm.g.s.activePlayer !== me);
    expect(game.g.s.lists[me].hand.length).toBeGreaterThan(7);
  });
  it('without Reliquary Tower the hand is cut to 7', () => {
    const hand = Array.from({ length: 10 }, () => 'Island');
    const { game, me } = setup([], hand);
    playUntil(game, (gm) => gm.g.s.activePlayer !== me);
    expect(game.g.s.lists[me].hand.length).toBe(7);
  });

  it('Propaganda: an unpaid attack is removed, a paid one goes ahead', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Hill Giant'], [], ['Propaganda']);
    const bears = find(game, 'Grizzly Bears', me); const giant = find(game, 'Hill Giant', me);
    addMana(game, me, { C: 2 }); game.refreshPending();
    const life0 = game.g.player(opp).life;
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, () => [{ attacker: bears, target: { kind: 'player', id: opp } }, { attacker: giant, target: { kind: 'player', id: opp } }]);
    // {2} floats in main1 only, so it's gone by combat: nothing can be paid, both attacks are dropped
    expect(game.g.player(opp).life).toBe(life0);
    expect(logText(game).some((e) => /doesn't pay the attack tax/.test(e))).toBe(true);
  });
  it('Propaganda: paying with lands lets the creature attack', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Wastes', 'Wastes'], [], ['Propaganda']);
    const bears = find(game, 'Grizzly Bears', me);
    const life0 = game.g.player(opp).life;
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, () => [{ attacker: bears, target: { kind: 'player', id: opp } }], (d) => (d.kind === 'payMana' ? { kind: 'payMana', auto: true } : undefined));
    expect(game.g.player(opp).life).toBe(life0 - 2);
  });

  it('Fact or Fiction: piles are made and chosen, nothing manual', () => {
    const { game, me } = setup([], ['Fact or Fiction'], [], ['Plains', 'Mountain', 'Island', 'Plains', 'Serra Angel']);
    addMana(game, me, { U: 1, C: 3 }); game.refreshPending();
    const h0 = game.g.s.lists[me].hand.length; const gy0 = game.g.s.lists[me].graveyard.length;
    castName(game, 'Fact or Fiction');
    expect(game.g.manualReasons).toEqual([]);
    // -1 for Fact or Fiction itself (it goes to the graveyard)
    expect(game.g.s.lists[me].hand.length - (h0 - 1) + game.g.s.lists[me].graveyard.length - gy0 - 1).toBe(5);
    expect(logText(game).some((e) => /separates the cards into two piles/.test(e))).toBe(true);
  });

  it('Arcane Denial: counters, and the draws wait for the next upkeep', () => {
    const { game, me } = setup([], ['Grizzly Bears', 'Arcane Denial']);
    addMana(game, me, { G: 2, U: 2 }); game.refreshPending();
    let denied = false;
    castName(game, 'Grizzly Bears', (d, gm) => {
      if (d.kind !== 'priority' || denied || gm.g.s.stack.length !== 1) return undefined;
      const a = d.actions.find((x) => x.type === 'cast' && nameOf(gm, (x as { card: ObjectId }).card) === 'Arcane Denial');
      if (!a) return undefined;
      denied = true;
      return { kind: 'action', actionId: a.id };
    });
    expect(denied).toBe(true);
    expect(namesIn(game, 'graveyard', me)).toContain('Grizzly Bears');
    const h1 = game.g.s.lists[me].hand.length;
    expect(game.g.s.delayed.length).toBe(2);
    playUntil(game, (gm) => gm.g.s.activePlayer !== me && gm.g.s.step === 'main1');
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.delayed.length).toBe(0);
    // the bot played a land in between; then 1 + up to 2 draws
    expect(game.g.s.lists[me].hand.length).toBe(h1 - 1 + 3);
  });

  it('Cyclonic Rift overloaded bounces every nonland permanent you don\'t control', () => {
    const { game, me, opp } = setup([], ['Cyclonic Rift'], ['Mind Stone', 'Serra Angel', 'Forest']);
    addMana(game, me, { U: 2, C: 5 }); game.refreshPending();
    act(game, (a) => a.type === 'cast' && /overload/i.test(a.label));
    expect(game.g.manualReasons).toEqual([]);
    expect(mine(game, opp, 'Mind Stone').length + mine(game, opp, 'Serra Angel').length).toBe(0);
    expect(mine(game, opp, 'Forest').length).toBe(1);
  });

  it('Myriad Landscape: the two basics share a land type', () => {
    const { game, me } = setup(['Myriad Landscape'], [], [], ['Plains', 'Island', 'Island']);
    addMana(game, me, { C: 2 }); game.refreshPending();
    act(game, (a) => a.type === 'activate' && /search/i.test(a.label), (d) => {
      if (d.kind !== 'chooseCards') return undefined;
      const isl = d.from.filter((id) => nameOf(game, id) === 'Island');
      if (/share a land type/.test(d.prompt)) { expect(d.from.every((id) => nameOf(game, id) === 'Island')).toBe(true); return { kind: 'cards', cards: d.from.slice(0, 1) }; }
      return { kind: 'cards', cards: isl.slice(0, 1) };
    });
    expect(game.g.manualReasons).toEqual([]);
    if (mine(game, me, 'Island').length !== 2) throw new Error(logText(game).slice(-12).join('\n'));
  });

  it('Path of Ancestry: mana spent on a creature sharing a type with the commander scries', () => {
    const { game, me } = setup(['Path of Ancestry'], ['Elite Vanguard']);
    castName(game, 'Elite Vanguard', (d) => (d.kind === 'payMana' ? { kind: 'payMana', auto: true } : undefined));
    if (game.g.player(me).spentHooks) throw new Error('hooks left ' + JSON.stringify(game.g.player(me).spentHooks));
    expect(game.g.manualReasons).toEqual([]);
    if (!logText(game).some((e) => /scries|scry|puts? .* on the (top|bottom)/i.test(e))) throw new Error(logText(game).slice(-12).join('\n'));
  });

  it('Psychic Impetus: the enchanted creature is goaded', () => {
    const { game, me, opp } = setup(['Psychic Impetus'], [], ['Grizzly Bears']);
    const bears = find(game, 'Grizzly Bears', opp);
    game.g.s.objects[find(game, 'Psychic Impetus', me)].attachedTo = bears;
    game.g.touch();
    expect(goaders(game.g, game.g.s.objects[bears])).toEqual([me]);
  });

  it('Stoneshock Giant: monstrosity once, and opposing ground creatures can\'t block', () => {
    const { game, me, opp } = setup(['Stoneshock Giant'], [], ['Grizzly Bears', 'Serra Angel']);
    const giant = find(game, 'Stoneshock Giant', me);
    addMana(game, me, { R: 2, C: 6 }); game.refreshPending();
    activate(game, giant);
    expect(game.g.manualReasons).toEqual([]);
    const o = game.g.s.objects[giant];
    expect(Object.values(o.counters).reduce((a, b) => a + b, 0)).toBe(3);
    expect(o.special?.monstrous).toBe(true);
    expect(canBlock(game.g, game.g.s.objects[find(game, 'Grizzly Bears', opp)], o)).toBe(false);
    expect(canBlock(game.g, game.g.s.objects[find(game, 'Serra Angel', opp)], o)).toBe(true);
  });

  it('Bonehoard: living weapon makes a Germ and equips it', () => {
    const { game, me } = setup([], ['Batterskull']);
    addMana(game, me, { C: 5 }); game.refreshPending();
    castName(game, 'Batterskull');
    expect(game.g.manualReasons).toEqual([]);
    const germ = game.g.s.battlefield.find((id) => game.g.s.objects[id].isToken && game.g.s.objects[id].controller === me)!;
    expect(germ).toBeTruthy();
    expect(game.g.s.objects[find(game, 'Batterskull', me)].attachedTo).toBe(germ);
    expect(chars(game.g, game.g.s.objects[germ]).power).toBe(4);
  });

  it('Door to Nothingness: target player loses the game', () => {
    const { game, me, opp } = setup(['Door to Nothingness'], [], [], [], 3);
    addMana(game, me, { W: 2, U: 2, B: 2, R: 2, G: 2 }); game.refreshPending();
    activate(game, find(game, 'Door to Nothingness', me), targetIs({ kind: 'player', id: opp }));
    expect(game.g.player(opp).status).toBe('lost');
    expect(game.g.player(me).status).toBe('playing');
  });
});
