// Hardening pass batch 12: cast copies of cards, and more.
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

describe('casting a copy of a card (CopyCard)', () => {
  it('Isochron Scepter casts a free copy of the imprinted Lightning Bolt; the card stays in exile', () => {
    const { game, me, opp } = setup([], ['Isochron Scepter', 'Lightning Bolt']);
    addMana(game, me, { C: 4 }); game.refreshPending();
    castName(game, 'Isochron Scepter', (d, gm) => {
      if (d.kind === 'chooseCards') return { kind: 'cards', cards: d.from.filter((id) => nameOf(gm, id as ObjectId) === 'Lightning Bolt') };
      return pickOpt(/^yes$/i)(d, gm);
    });
    expect(namesIn(game, 'exile', me)).toContain('Lightning Bolt');
    const life0 = game.g.player(opp).life;
    activate(game, find(game, 'Isochron Scepter'), both(pickOpt(/^yes$/i), targetIs({ kind: 'player', id: opp })));
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.player(opp).life).toBe(life0 - 3);
    expect(namesIn(game, 'exile', me)).toContain('Lightning Bolt');
    expect(namesIn(game, 'graveyard', me)).not.toContain('Lightning Bolt');
  });
});

describe('counter choices and ExiledWith counts', () => {
  it('Wingfold Pteron enters with your choice of a flying or hexproof counter', () => {
    const { game, me } = setup([], ['Wingfold Pteron']);
    addMana(game, me, { U: 1, C: 5 }); game.refreshPending();
    castName(game, 'Wingfold Pteron', pickOpt(/Hexproof/));
    expect(game.g.manualReasons.length).toBe(0);
    const o = game.g.mustObj(find(game, 'Wingfold Pteron'));
    expect(o.counters.HEXPROOF).toBe(1);
    expect(o.counters.FLYING ?? 0).toBe(0);
    // keyword counters grant the keyword (122.1b)
    expect(chars(game.g, o).keywords).toContain('Hexproof');
    expect(chars(game.g, o).keywords).not.toContain('Flying');
  });
  it('ExiledWith$DifferentCardManaCost counts the cards exiled with the source', () => {
    const { game, me } = setup(['Grizzly Bears'], [], [], []);
    const bears = game.g.mustObj(find(game, 'Grizzly Bears'));
    const a = createCardObject(game.g, c('Lightning Bolt').id, me, 'exile');
    const b = createCardObject(game.g, c('Hill Giant').id, me, 'exile');
    const d = createCardObject(game.g, c('Shock').id, me, 'exile');
    bears.linked = [a.id, b.id, d.id];
    const ctx = ctxForSource(game.g, bears);
    expect(evalNum(ctx, 'ExiledWith$Amount')).toBe(3);
    expect(evalNum(ctx, 'ExiledWith$DifferentCardManaCost')).toBe(2);
  });
});
