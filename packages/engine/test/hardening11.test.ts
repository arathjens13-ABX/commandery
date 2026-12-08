// Hardening pass batch 11: EachDamage, SkipPhase, EndOfTurn, and more.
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

describe('EachDamage', () => {
  it('Band Together: two creatures you control each deal damage equal to their power to another target creature', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Hill Giant'], ['Band Together'], ['Serra Angel']);
    addMana(game, me, { G: 1, C: 2 }); game.refreshPending();
    const angel = find(game, 'Serra Angel', opp);
    const mine = [find(game, 'Grizzly Bears', me), find(game, 'Hill Giant', me)];
    castName(game, 'Band Together', (d) => {
      if (d.kind !== 'chooseTargets') return undefined;
      const out: Record<string, unknown[]> = {};
      d.specs.forEach((sp, i) => { out[sp.id] = sp.legal.filter((t) => (i === 0 ? mine.includes(t.id) : t.id === angel)); });
      return { kind: 'targets', targets: out };
    });
    expect(game.g.manualReasons.length).toBe(0);
    expect(namesIn(game, 'graveyard', opp)).toContain('Serra Angel');
  });
  it('Wave of Reckoning: each creature deals damage to itself equal to its power', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Wall of Stone'], ['Wave of Reckoning'], ['Serra Angel']);
    addMana(game, me, { W: 1, C: 4 }); game.refreshPending();
    castName(game, 'Wave of Reckoning');
    expect(game.g.manualReasons.length).toBe(0);
    expect(namesIn(game, 'graveyard', me)).toContain('Grizzly Bears');
    expect(namesIn(game, 'graveyard', opp)).toContain('Serra Angel');
    expect(namesIn(game, 'battlefield', me)).toContain('Wall of Stone');
  });
});

describe('skipping steps, end-of-turn sacrifice, coin flips', () => {
  it('Fatigue: the target player skips their next draw step', () => {
    const { game, me, opp } = setup([], ['Fatigue']);
    addMana(game, me, { U: 1, C: 1 }); game.refreshPending();
    castName(game, 'Fatigue', targetIs({ kind: 'player', id: opp }));
    expect(game.g.manualReasons.length).toBe(0);
    playUntil(game, (gm) => gm.g.s.activePlayer === opp && gm.g.s.step === 'main1');
    expect(game.g.player(opp).cardsDrawn).toBe(0);
    expect(game.g.s.log.map((l) => l.text).join('\n')).toMatch(/P\d skips their draw step/);
    // only the next one
    playUntil(game, (gm) => gm.g.s.activePlayer === opp && gm.g.s.step === 'main1' && gm.g.player(opp).cardsDrawn > 0);
    expect(game.g.player(opp).skipSteps).toBeUndefined();
  });
  it('Brackwater Elemental is sacrificed at the end step after it attacks', () => {
    const { game, me, opp } = setup(['Brackwater Elemental'], []);
    const el = find(game, 'Brackwater Elemental');
    const t = game.g.s.turn;
    playUntil(game, (gm) => gm.g.s.turn > t, (gm, pid) => (pid === me && gm.g.s.turn === t ? [{ attacker: el, target: { kind: 'player', id: opp } }] : []));
    expect(game.g.manualReasons.length).toBe(0);
    expect(namesIn(game, 'graveyard', me)).toContain('Brackwater Elemental');
  });
  it('Crazed Firecat flips until it loses: one +1/+1 counter per win, and Chance Encounter counts the wins', () => {
    const { game, me } = setup(['Chance Encounter'], ['Crazed Firecat']);
    addMana(game, me, { R: 2, C: 5 }); game.refreshPending();
    castName(game, 'Crazed Firecat');
    expect(game.g.manualReasons.length).toBe(0);
    const wins = game.g.s.log.filter((l) => /wins the flip/.test(l.text)).length;
    expect(game.g.s.log.filter((l) => /loses the flip/.test(l.text)).length).toBe(1);
    expect(game.g.mustObj(find(game, 'Crazed Firecat')).counters.P1P1 ?? 0).toBe(wins);
    expect(game.g.mustObj(find(game, 'Chance Encounter')).counters.LUCK ?? 0).toBe(wins);
  });
  it('PlayerCountPropertyYou$SacrificedThisTurn / CardsDiscardedThisTurn / OpponentsAttackedThisTurn', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Llanowar Elves'], []);
    const bears = find(game, 'Grizzly Bears');
    const ctx = ctxForSource(game.g, game.g.mustObj(bears));
    game.g.s.turnInfo.tally = { [`disc:${me}`]: 2, [`attacked:${me}>${opp}`]: 1 };
    game.g.s.turnInfo.sacrificedIds = [{ by: me, id: find(game, 'Llanowar Elves') }];
    expect(evalNum(ctx, 'PlayerCountPropertyYou$CardsDiscardedThisTurn')).toBe(2);
    expect(evalNum(ctx, 'PlayerCountPropertyYou$SacrificedThisTurn Creature')).toBe(1);
    expect(evalNum(ctx, 'PlayerCountPropertyYou$SacrificedThisTurn Artifact')).toBe(0);
    expect(evalNum(ctx, 'PlayerCountPropertyYou$OpponentsAttackedThisTurn')).toBe(1);
  });
});
