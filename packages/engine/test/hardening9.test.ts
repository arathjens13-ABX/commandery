// Hardening pass batch 9: the Ring tempts you, Count$ResolvedThisTurn, and more.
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


describe('the Ring tempts you', () => {
  it('Frodo entering tempts you; your creature becomes a legendary Ring-bearer', () => {
    const { game, me } = setup(['Plains', 'Plains'], ['Frodo Baggins']);
    addMana(game, me, { G: 1 }); game.refreshPending();
    castName(game, 'Frodo Baggins');
    expect(game.g.manualReasons.length).toBe(0);
    const frodo = find(game, 'Frodo Baggins');
    expect(game.g.player(me).ringTempted).toBe(1);
    expect(game.g.player(me).ringBearer).toBe(frodo);
    expect(chars(game.g, game.g.mustObj(frodo)).keywords).toContain('Ring-bearer:1');
  });
  it('a level-4 Ring-bearer loots when it attacks and drains each opponent for 3 on combat damage', () => {
    const { game, me, opp } = setup(['Grizzly Bears'], []);
    const bears = find(game, 'Grizzly Bears');
    game.g.player(me).ringTempted = 4; game.g.player(me).ringBearer = bears; game.g.touch(); game.refreshPending();
    const life0 = game.g.player(opp).life;
    const t = game.g.s.turn;
    playUntil(game, (gm) => gm.g.s.turn > t, (gm, pid) => (pid === me && gm.g.s.turn === t ? [{ attacker: bears, target: { kind: 'player', id: opp } }] : []));
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.player(opp).life).toBe(life0 - 2 - 3);
    expect(game.g.s.log.some((l) => /draw a card, then discard a card/.test(l.text))).toBe(true);
  });
});

describe('"the second time this ability has resolved this turn"', () => {
  it('Elrond tempts you only on the second resolution', () => {
    const { game, me } = setup(['Elrond, Lord of Rivendell', 'Forest', 'Forest', 'Forest', 'Forest'], ['Grizzly Bears', 'Grizzly Bears']);
    castName(game, 'Grizzly Bears');
    expect(game.g.player(me).ringTempted ?? 0).toBe(0);
    castName(game, 'Grizzly Bears');
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.player(me).ringTempted).toBe(1);
  });
});

describe('Discover, rad counters, remove all counters', () => {
  it('Discover 5 exiles to a nonland card with mana value 5 or less and casts it for free; the rest go to the bottom', () => {
    const { game, me } = setup(['Mountain', 'Mountain', 'Mountain', 'Mountain', 'Mountain', 'Mountain'], ['Trumpeting Carnosaur'], [], ['Grizzly Bears', 'Island']);
    const yes: Answer = (d) => (d.kind === 'chooseOption' && d.options.some((o) => o.id === 'yes') ? { kind: 'options', ids: ['yes'] } : undefined);
    castName(game, 'Trumpeting Carnosaur', yes);
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.battlefieldOf(me).map((o) => game.g.nameOf(o))).toContain('Grizzly Bears');
    expect(nameOf(game, game.g.s.lists[me].library[0])).toBe('Island');
  });
  it('rad counters mill at the precombat main phase; each nonland card milled costs 1 life and a rad counter', () => {
    // three Bears on top: one is drawn in the draw step, the next two are milled
    const { game, me } = setup([], [], [], ['Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears']);
    game.g.player(me).counters.RAD = 3; game.g.touch();
    const life0 = game.g.player(me).life;
    myMain(game, me, 2);
    expect(game.g.s.log.some((l) => /has 3 rad counters: mills 3/.test(l.text))).toBe(true);
    // two nonland cards (Bears) and one land milled: lose 2 life, remove 2 rad counters
    expect(game.g.player(me).life).toBe(life0 - 2);
    expect(game.g.player(me).counters.RAD).toBe(1);
  });
  it('Feral Ghoul gives each opponent rad counters equal to its power when it dies', () => {
    const { game, opp } = setup(['Feral Ghoul', 'Mountain'], ['Lightning Bolt']);
    const ghoul = find(game, 'Feral Ghoul');
    castName(game, 'Lightning Bolt', targetIs({ kind: 'object', id: ghoul }));
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.player(opp).counters.RAD ?? 0).toBeGreaterThan(0);
  });
});
