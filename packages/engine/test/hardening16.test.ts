// Hardening pass batch 16: ChooseCard ChooseEach/ControlledByPlayer, Clone GainThisAbility, ImprintedController.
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


describe('batch 16', () => {
  it('Cataclysm: each player keeps one artifact, creature, enchantment and land, and sacrifices the rest', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Llanowar Elves', 'Sol Ring', 'Forest', 'Forest'], ['Cataclysm'], ['Serra Angel', 'Grizzly Bears', 'Plains', 'Plains']);
    addMana(game, me, { W: 4 }); game.refreshPending();
    castName(game, 'Cataclysm');
    expect(game.g.manualReasons).toEqual([]);
    if (namesIn(game, 'battlefield', me).length < 3) throw new Error(JSON.stringify([namesIn(game, 'battlefield'), namesIn(game, 'graveyard')]) + game.g.s.log.slice(-10).map((l) => String((l as { text?: string }).text ?? l)).join('\n'));
    const mine = namesIn(game, 'battlefield', me).filter((n) => n !== 'Kenrith, the Returned King');
    const theirs = namesIn(game, 'battlefield', opp).filter((n) => n !== 'Kenrith, the Returned King');
    expect(mine.length).toBe(3); // one creature, Sol Ring, one Forest
    expect(mine).toContain('Sol Ring');
    expect(mine.filter((n) => n === 'Forest').length).toBe(1);
    expect(theirs.length).toBe(2);
  });
  it('Curse of the Swine: each exiled creature\'s controller gets the Boar', () => {
    const { game, me, opp } = setup([], ['Curse of the Swine'], ['Serra Angel']);
    addMana(game, me, { U: 4 }); game.refreshPending();
    const angel = find(game, 'Serra Angel', opp);
    castName(game, 'Curse of the Swine', both(pickOpt(/^1$/), targetIs({ kind: 'object', id: angel }), (d) => (d.kind === 'chooseNumber' ? { kind: 'number', value: 1 } as never : undefined)));
    expect(game.g.manualReasons).toEqual([]);
    const boars = game.g.s.battlefield.map((id) => game.g.s.objects[id]).filter((o) => o.isToken);
    if (boars.length !== 1) throw new Error(JSON.stringify(namesIn(game, 'battlefield')) + game.g.s.log.slice(-8).map((l) => String((l as { text?: string }).text ?? l)).join('\n'));
    expect(boars.length).toBe(1);
    expect(boars[0].controller).toBe(opp);
  });
  it('Mizzium Transreliquat: becomes a copy of an artifact and keeps the copy ability', () => {
    const { game, me } = setup(['Mizzium Transreliquat', 'Sol Ring'], []);
    addMana(game, me, { U: 2, R: 2, C: 2 }); game.refreshPending();
    const mt = find(game, 'Mizzium Transreliquat', me);
    const ring = find(game, 'Sol Ring', me);
    const d = pend(game).decision;
    if (d.kind !== 'priority') throw new Error('not priority');
    const a = d.actions.find((x) => x.type === 'activate' && 'card' in x && x.card === mt && /copy of target artifact, except it has this ability/.test(x.label));
    if (!a) throw new Error(d.actions.map((x) => x.label).join(' | '));
    act(game, (x) => (x as { label: string }).label === a.label, targetIs({ kind: 'object', id: ring }));
    expect(game.g.manualReasons).toEqual([]);
    const ch = chars(game.g, game.g.mustObj(mt));
    expect(ch.name).toBe('Sol Ring');
    expect(ch.abilities.some((x) => /except it has this ability/.test(x.params.SpellDescription ?? ''))).toBe(true);
  });
  it('The Ur-Dragon: draws one card per attacking Dragon, not per attacker', () => {
    const { game, me, opp } = setup(['The Ur-Dragon', 'Shivan Dragon', 'Grizzly Bears'], []);
    const ids = ['The Ur-Dragon', 'Shivan Dragon', 'Grizzly Bears'].map((n) => find(game, n, me));
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.step === 'main1');
    const lib0 = game.g.s.lists[me].library.length;
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => (pid === me ? ids.map((a) => ({ attacker: a, target: { kind: 'player' as const, id: opp } })) : []));
    expect(game.g.manualReasons).toEqual([]);
    expect(lib0 - game.g.s.lists[me].library.length).toBe(2);
  });
  it('Scroll of Fate: manifests a card from your hand', () => {
    const { game, me } = setup(['Scroll of Fate'], ['Grizzly Bears']);
    activate(game, find(game, 'Scroll of Fate', me));
    expect(game.g.manualReasons).toEqual([]);
    const fd = game.g.s.battlefield.map((id) => game.g.s.objects[id]).filter((o) => o.faceDown);
    expect(fd.length).toBe(1);
    expect(fd[0].cardId).toBe(c('Grizzly Bears').id);
    expect(chars(game.g, fd[0]).power).toBe(2);
  });
});
