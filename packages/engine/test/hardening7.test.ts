// Hardening pass batch 7: trigger conditions that used to be ignored (the trigger fired too often).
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
const myMain = (game: GameImpl, me: PlayerId, turnsLater: number) => {
  const t = game.g.s.turn;
  playUntil(game, (gm) => gm.g.s.turn > t + turnsLater - 1 && gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0);
};

const trig = (game: GameImpl, re: RegExp) => game.g.s.log.filter((l) => re.test(l.text) && /triggers/.test(l.text)).length;

describe('trigger conditions', () => {
  it("Orcish Bowmasters ignores the first card an opponent draws in their draw step", () => {
    const { game, me, opp } = setup(['Orcish Bowmasters'], []);
    const t = game.g.s.turn;
    playUntil(game, (gm) => gm.g.s.turn > t && gm.g.s.activePlayer === opp && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0);
    expect(trig(game, /Bowmasters|opponent draws/)).toBe(0);
    void me;
  });
  it('valiant triggers only the first time each turn', () => {
    const { game } = setup(['Heartfire Hero', 'Forest', 'Forest'], ['Giant Growth', 'Giant Growth']);
    const hero = find(game, 'Heartfire Hero');
    const pick = targetIs({ kind: 'object', id: hero });
    castName(game, 'Giant Growth', pick);
    castName(game, 'Giant Growth', pick);
    expect(game.g.s.objects[hero].counters.P1P1).toBe(1);
  });
  it("Legion's Landing doesn't transform when only one creature attacks", () => {
    const { game, me, opp } = setup(["Legion's Landing", 'Grizzly Bears'], []);
    const bears = find(game, 'Grizzly Bears');
    const t = game.g.s.turn;
    playUntil(game, (gm) => gm.g.s.turn === t && gm.g.s.step === 'main2', (gm, pid) => (pid === me ? [{ attacker: bears, target: { kind: 'player', id: opp } }] : []));
    expect(game.g.battlefieldOf(me).map((o) => game.g.nameOf(o))).toContain("Legion's Landing");
  });
  it("Hidden Stockpile's revolt trigger needs a permanent to have left the battlefield", () => {
    const { game, me } = setup(['Hidden Stockpile'], []);
    const t = game.g.s.turn;
    playUntil(game, (gm) => gm.g.s.turn > t);
    expect(game.g.battlefieldOf(me).some((o) => o.isToken)).toBe(false);
  });
});
