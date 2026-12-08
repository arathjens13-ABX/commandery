// Hardening pass batch 13: extra combat triggers, Debuff, ThirdUp, player conditions.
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

describe('batch 13', () => {
  it('Dire Fleet Ravager: each player loses a third of their life, rounded up (ThirdUp)', () => {
    const { game, me, opp } = setup([], ['Dire Fleet Ravager']);
    addMana(game, me, { B: 2, C: 3 }); game.refreshPending();
    castName(game, 'Dire Fleet Ravager');
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.player(me).life).toBe(40 - 14);
    expect(game.g.player(opp).life).toBe(40 - 14);
  });
  it('Canopy Claws: target creature loses flying until end of turn', () => {
    const { game, me, opp } = setup([], ['Canopy Claws'], ['Serra Angel']);
    addMana(game, me, { G: 1 }); game.refreshPending();
    const angel = find(game, 'Serra Angel', opp);
    castName(game, 'Canopy Claws', targetIs({ kind: 'object', id: angel }));
    expect(game.g.manualReasons.length).toBe(0);
    expect(chars(game.g, game.g.mustObj(angel)).keywords).not.toContain('Flying');
    myMain(game, me, 1);
    expect(chars(game.g, game.g.mustObj(angel)).keywords).toContain('Flying');
  });
  it('World at War-style extra combat: the delayed "at the beginning of that combat" trigger is armed with the extra phase', () => {
    const { game, me } = setup(['Grizzly Bears'], ['World at War']);
    addMana(game, me, { R: 2, C: 3 }); game.refreshPending();
    castName(game, 'World at War');
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.s.extraPhases?.[0]?.delayed?.mode).toBe('Phase');
  });
  it('PlayerCountOpponents$ConditionGE1 SpellsCastThisTurn counts opponents meeting the condition', () => {
    const { game, me, opp } = setup(['Grizzly Bears'], []);
    const ctx = ctxForSource(game.g, game.g.mustObj(find(game, 'Grizzly Bears')));
    expect(evalNum(ctx, 'PlayerCountOpponents$ConditionGE1 SpellsCastThisTurn')).toBe(0);
    game.g.s.turnInfo.cast[opp] = [{ id: 'x', cardId: null, types: [], cmc: 1, colors: [] }];
    expect(evalNum(ctx, 'PlayerCountOpponents$ConditionGE1 SpellsCastThisTurn')).toBe(1);
    void me;
  });
});

describe('effects on cards outside the battlefield', () => {
  it('Past in Flames gives the Lightning Bolt in your graveyard flashback', () => {
    const { game, me, opp } = setup([], ['Past in Flames']);
    createCardObject(game.g, c('Lightning Bolt').id, me, 'graveyard');
    addMana(game, me, { R: 5 }); game.refreshPending();
    castName(game, 'Past in Flames');
    expect(game.g.manualReasons.length).toBe(0);
    const life0 = game.g.player(opp).life;
    castName(game, 'Lightning Bolt', targetIs({ kind: 'player', id: opp }));
    expect(game.g.player(opp).life).toBe(life0 - 3);
    expect(namesIn(game, 'exile', me)).toContain('Lightning Bolt');
  });
});
