// Hardening pass batch 15: restricted mana for its spell (Pillar of Origins), choosing mana off the stack (Domri), face-down view.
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

import { buildView } from '../src/view.js';

describe('batch 15', () => {
  it('Pillar of Origins: its mana pays for a creature spell of the chosen type, not for others', () => {
    const { game, me } = setup(['Pillar of Origins'], ['Grizzly Bears', 'Llanowar Elves']);
    const pillar = find(game, 'Pillar of Origins', me);
    game.g.mustObj(pillar).chosen.type = 'Bear';
    addMana(game, me, { C: 1 }); game.refreshPending();
    const d = pend(game).decision;
    if (d.kind !== 'priority') throw new Error('not priority');
    const casts = d.actions.filter((a) => a.type === 'cast').map((a) => a.label);
    expect(casts).toContain('Cast Grizzly Bears');
    expect(casts).not.toContain('Cast Llanowar Elves');
    castName(game, 'Grizzly Bears');
    expect(namesIn(game, 'battlefield', me)).toContain('Grizzly Bears');
    expect(game.g.mustObj(pillar).tapped).toBe(true);
  });
  it('Domri, Anarch of Bolas: +1 lets you choose red or green', () => {
    const { game, me } = setup(['Domri, Anarch of Bolas'], []);
    const domri = find(game, 'Domri, Anarch of Bolas', me);
    let offered: string[] = [];
    activate(game, domri, (d) => {
      if (d.kind !== 'chooseOption') return undefined;
      offered = d.options.map((o) => o.label);
      const g = d.options.find((o) => o.label === '{G}');
      return g ? { kind: 'options', ids: [g.id] } : undefined;
    });
    expect(offered).toEqual(['{R}', '{G}']);
    expect(game.g.player(me).mana.G).toBe(1);
    expect(game.g.player(me).mana.R).toBe(0);
  });
  it('a manifested card shows as itself (face down) to its controller and stays hidden from opponents', () => {
    const { game, me, opp } = setup([], ['Soul Summons'], [], ['Grizzly Bears']);
    addMana(game, me, { W: 2 }); game.refreshPending();
    castName(game, 'Soul Summons');
    const fd = game.g.s.battlefield.find((id) => game.g.s.objects[id].faceDown)!;
    expect(fd).toBeTruthy();
    const mine = buildView(game.g, me, null).objects[fd]!;
    expect(mine.name).toBe('Grizzly Bears');
    expect(mine.faceDown).toBe(true);
    expect(mine.power).toBe(2);
    expect(mine.text).toMatch(/manifested/);
    const theirs = buildView(game.g, opp, null).objects[fd]!;
    expect(theirs.name).toBeUndefined();
    expect(theirs.cardId).toBeUndefined();
  });
});
