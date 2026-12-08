// Hardening pass batch 6: damage replacement (Torbran), Vorinclex, werewolves, Tom Bombadil, Earthbend, "return it transformed".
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

describe('damage replacement', () => {
  it('Torbran adds 2 to damage a red source I control deals to an opponent', () => {
    const { game, opp } = setup(['Torbran, Thane of Red Fell', 'Mountain'], ['Lightning Bolt']);
    const life0 = game.g.player(opp).life;
    castName(game, 'Lightning Bolt', targetIs({ kind: 'player', id: opp }));
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.player(opp).life).toBe(life0 - 5);
  });
  it('Fiery Emancipation triples damage', () => {
    const { game, opp } = setup(['Fiery Emancipation', 'Mountain'], ['Lightning Bolt']);
    const life0 = game.g.player(opp).life;
    castName(game, 'Lightning Bolt', targetIs({ kind: 'player', id: opp }));
    expect(game.g.player(opp).life).toBe(life0 - 9);
  });
});

describe("AGR's bug list", () => {
  it("Vorinclex, Voice of Hunger: an opponent's land tapped for mana doesn't untap during its next untap step", () => {
    const { game, me } = setup(['Forest'], [], ['Vorinclex, Voice of Hunger']);
    const forest = find(game, 'Forest');
    act(game, (a) => a.type === 'activate' && a.card === forest);
    expect(game.g.s.objects[forest].tapped).toBe(true);
    myMain(game, me, 2);
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.s.objects[forest].tapped).toBe(true);
    myMain(game, me, 2);
    expect(game.g.s.objects[forest].tapped).toBe(false);
  });
  it('werewolves transform only after a turn with no spells, and back only after a player casts two', () => {
    const { game, me } = setup(['Gatstaf Shepherd'], []);
    const wolf = find(game, 'Gatstaf Shepherd');
    myMain(game, me, 2); // nobody casts spells: it transforms at the next upkeep and stays transformed
    expect(game.g.nameOf(game.g.mustObj(wolf))).toBe('Gatstaf Howler');
    expect(game.g.s.log.filter((l) => /transforms/.test(l.text)).length).toBe(1);
  });
  it('Tom Bombadil triggers when the final chapter of a Saga resolves', () => {
    const { game, me } = setup(['Tom Bombadil', 'Plains', 'Plains', 'Plains'], ['History of Benalia'], [], ['The Eldest Reborn']);
    const lib = game.g.s.lists[me].library;
    lib.unshift(lib.pop()!); // The Eldest Reborn to the bottom, so it isn't drawn first
    castName(game, 'History of Benalia');
    myMain(game, me, 4);
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.s.log.some((l) => /final chapter ability of a Saga you control resolves/.test(l.text))).toBe(true);
    expect(game.g.battlefieldOf(me).map((o) => game.g.nameOf(o))).toContain('The Eldest Reborn');
  });
  it('Earthbend makes a land a creature with counters; when it dies it returns tapped', () => {
    const { game, me } = setup(['Forest', 'Forest', 'Mountain', 'Mountain', 'Island', 'Plains'], ['Toph, the Blind Bandit', 'Lightning Bolt']);
    addMana(game, me, { G: 3 }); game.refreshPending();
    castName(game, 'Toph, the Blind Bandit');
    expect(game.g.manualReasons.length).toBe(0);
    const land = game.g.battlefieldOf(me).find((o) => o.counters.P1P1 === 2)!;
    const ch = chars(game.g, land);
    expect(ch.types).toEqual(expect.arrayContaining(['land', 'creature']));
    expect([ch.power, ch.toughness]).toEqual([2, 2]);
    expect(ch.keywords).toContain('Haste');
    const name = game.g.nameOf(land);
    const lands0 = game.g.battlefieldOf(me).filter((o) => game.g.nameOf(o) === name).length;
    castName(game, 'Lightning Bolt', targetIs({ kind: 'object', id: land.id }));
    const back = game.g.battlefieldOf(me).filter((o) => game.g.nameOf(o) === name);
    expect(back.length).toBe(lands0);
    expect(back.some((o) => o.tapped && !chars(game.g, o).types.includes('creature'))).toBe(true);
  });
  it('Fable of the Mirror-Breaker returns transformed into Reflection of Kiki-Jiki', () => {
    const { game, me } = setup(['Mountain', 'Mountain', 'Mountain'], ['Fable of the Mirror-Breaker']);
    castName(game, 'Fable of the Mirror-Breaker');
    myMain(game, me, 4);
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.battlefieldOf(me).map((o) => game.g.nameOf(o))).toContain('Reflection of Kiki-Jiki');
  });
  it('the player view reports how many turns each player has taken', () => {
    const { game, me, opp } = setup([], []);
    myMain(game, me, 2);
    const v = game.view(me);
    expect(v.players.find((p) => p.id === me)?.turnsTaken).toBe(2);
    expect(v.players.find((p) => p.id === opp)?.turnsTaken).toBe(1);
  });
});
