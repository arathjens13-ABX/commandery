// Hardening pass batch 8: Buyback, Disturb, Foretell, Madness, Suspend.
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
import { moveObject } from '../src/ops.js';
const myMain = (game: GameImpl, me: PlayerId, turnsLater: number) => {
  const t = game.g.s.turn;
  playUntil(game, (gm) => gm.g.s.turn > t + turnsLater - 1 && gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0);
};

const castLabel = (game: GameImpl, re: RegExp, answer?: Answer) => act(game, (a) => a.type === 'cast' && re.test(a.label), answer);
const yes: Answer = (d) => (d.kind === 'chooseOption' && d.options.some((o) => o.id === 'yes') ? { kind: 'options', ids: ['yes'] } : undefined);

describe('alternative casting mechanics', () => {
  it('Buyback returns the spell to hand', () => {
    const { game, me, opp } = setup(['Island', 'Island', 'Island', 'Island', 'Island', 'Island'], ['Capsize'], ['Grizzly Bears']);
    const bears = find(game, 'Grizzly Bears', opp);
    castLabel(game, /Capsize \(with buyback\)/, targetIs({ kind: 'object', id: bears }));
    expect(game.g.manualReasons.length).toBe(0);
    expect(namesIn(game, 'hand', opp)).toContain('Grizzly Bears');
    expect(namesIn(game, 'hand', me)).toContain('Capsize');
  });
  it('Disturb casts the back face from the graveyard, and it is exiled instead of dying', () => {
    const { game, me } = setup(['Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains'], []);
    createCardObject(game.g, c('Beloved Beggar').id, me, 'graveyard'); game.g.touch(); game.refreshPending();
    castLabel(game, /Generous Soul \(disturb\)/);
    expect(game.g.manualReasons.length).toBe(0);
    const soul = game.g.battlefieldOf(me).find((o) => game.g.nameOf(o) === 'Generous Soul')!;
    expect(soul).toBeTruthy();
    const it = moveObject(game.g, soul.id, 'graveyard', {}); while (!it.next().done) { /* no decisions */ }
    expect(namesIn(game, 'exile', me)).toContain('Beloved Beggar');
  });
  it('Foretell exiles the card face down for {2}; it can be cast for its foretell cost on a later turn', () => {
    const { game, me, opp } = setup(['Mountain', 'Mountain'], ['Demon Bolt'], ['Grizzly Bears']);
    const card = game.g.s.lists[me].hand.find((id) => nameOf(game, id) === 'Demon Bolt')!;
    activate(game, card);
    expect(game.g.manualReasons.length).toBe(0);
    const ex = game.g.s.lists[me].exile.map((id) => game.g.s.objects[id]).find((o) => o.foretoldTurn !== undefined)!;
    expect(ex.faceDown).toBe(true);
    // not castable this turn
    expect((pend(game).decision as { actions: { label: string }[] }).actions.some((a) => /foretold/.test(a.label))).toBe(false);
    myMain(game, me, 2);
    const bears = find(game, 'Grizzly Bears', opp);
    castLabel(game, /Demon Bolt \(foretold\)/, targetIs({ kind: 'object', id: bears }));
    expect(namesIn(game, 'graveyard', opp)).toContain('Grizzly Bears');
  });
  it('Madness: a discarded Fiery Temper is exiled and may be cast for its madness cost', () => {
    const { game, me, opp } = setup(['Mountain', 'Mountain', 'Mountain'], ['Tormenting Voice', 'Fiery Temper']);
    const life0 = game.g.player(opp).life;
    const temper = game.g.s.lists[me].hand.find((id) => nameOf(game, id) === 'Fiery Temper')!;
    castName(game, 'Tormenting Voice', both((d) => (d.kind === 'chooseCards' ? { kind: 'cards', cards: [temper] } : undefined), yes, targetIs({ kind: 'player', id: opp })));
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.player(opp).life).toBe(life0 - 3);
    expect(namesIn(game, 'graveyard', me)).toContain('Fiery Temper');
  });
  it('Suspend: Rift Bolt is cast for free when its last time counter is removed', () => {
    const { game, me, opp } = setup(['Mountain'], ['Rift Bolt']);
    const card = game.g.s.lists[me].hand.find((id) => nameOf(game, id) === 'Rift Bolt')!;
    const life0 = game.g.player(opp).life;
    activate(game, card);
    expect(game.g.s.lists[me].exile.map((id) => game.g.s.objects[id]).find((o) => o.suspended)?.counters.TIME).toBe(1);
    const t = game.g.s.turn;
    playUntil(game, (gm) => gm.g.s.turn > t + 1 && gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0, undefined, targetIs({ kind: 'player', id: opp }));
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.player(opp).life).toBe(life0 - 3);
  });
});

describe('additional costs written into a spell', () => {
  it('Fling sacrifices a creature as it is cast and deals damage equal to its power', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Mountain', 'Mountain'], ['Fling']);
    const life0 = game.g.player(opp).life;
    const bears = find(game, 'Grizzly Bears');
    castName(game, 'Fling', both((d) => (d.kind === 'chooseCards' ? { kind: 'cards', cards: [bears] } : undefined), targetIs({ kind: 'player', id: opp })));
    expect(game.g.manualReasons.length).toBe(0);
    expect(namesIn(game, 'graveyard', me)).toContain('Grizzly Bears');
    expect(game.g.player(opp).life).toBe(life0 - 2);
  });
  it("a spell whose additional cost can't be paid isn't castable", () => {
    const { game } = setup(['Mountain', 'Mountain'], ['Fling']);
    expect((pend(game).decision as { actions: { label: string }[] }).actions.some((a) => /Cast Fling/.test(a.label))).toBe(false);
  });
});
