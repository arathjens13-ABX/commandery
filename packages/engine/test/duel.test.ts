// Duel Commander: the rules that differ from Commander (duelcommander.org, comprehensive rules of 2025-09-29).
import { describe, it, expect } from 'vitest';
import { actions, advanceTo, advanceToTurn, castSpell, combat, findObj, life, nameOf, newGame, objs, pend, put, resolveStack, respond, status } from './helpers.js';

const CMD = 'Isamaru, Hound of Konda', OTHER = 'Llanowar Elves';
const duel = (commanders?: string[]) => newGame({ format: 'duel-commander', commanders: [commanders, commanders] });
const setup = (commanders?: string[]) => {
  const g = duel(commanders);
  const me = g.g.s.activePlayer;
  return { g, me, opp: me === 'p1' ? 'p2' : 'p1' };
};

describe('duel commander', () => {
  it('starts at 20 life, and the starting player skips their first draw', () => {
    const { g, me, opp } = setup();
    expect([life(g, me), life(g, opp)]).toEqual([20, 20]);
    advanceTo(g, 'main1');
    expect(objs(g, 'hand', me)).toHaveLength(7);
    advanceToTurn(g, 2);
    expect(objs(g, 'hand', opp)).toHaveLength(8);
  });

  it('has no free mulligan', () => {
    const g = newGame({ format: 'duel-commander', keep: false });
    const { player, decision } = pend(g);
    expect(decision.kind).toBe('mulligan');
    respond(g, { kind: 'mulligan', keep: false });
    for (let i = 0; i < 6 && g.g.s.status === 'mulligan'; i++) {
      const d = pend(g).decision;
      if (d.kind === 'arrange') respond(g, { kind: 'arrange', piles: { bottom: d.cards.slice(0, d.piles[0]!.min) } });
      else respond(g, { kind: 'mulligan', keep: true });
    }
    expect(objs(g, 'hand', player)).toHaveLength(6);
  });

  it('commander damage does not kill', () => {
    const { g, me, opp } = setup();
    const dog = put(g, me, CMD);
    const p = g.g.player(opp);
    p.cmdrDamage[g.g.player(me).commanderKeys[0]!] = 30;
    g.g.touch();
    combat(g, { attacks: [{ attacker: dog, target: { kind: 'player', id: opp } }], until: 'main2' });
    expect(life(g, opp)).toBe(18);
    expect(status(g, opp)).toBe('playing');
    expect(g.g.s.log.some((l) => /commander damage/i.test(l.text))).toBe(false);
  });

  for (const [format, locked] of [['duel-commander', true], ['commander', false]] as const) {
    it(`${format}: after the first of two commanders is cast from the command zone, the other ${locked ? 'can no longer' : 'can still'} be cast from there`, () => {
      const g = newGame({ format, commanders: [[CMD, OTHER], [CMD, OTHER]] });
      const me = g.g.s.activePlayer;
      for (let i = 0; i < 6; i++) { put(g, me, 'Plains'); put(g, me, 'Forest'); }
      advanceTo(g, 'main1');
      const offered = () => [...new Set(actions(g).filter((a) => a.type === 'cast').map((a) => nameOf(g, (a as { card: string }).card)))].filter((n) => n === CMD || n === OTHER).sort();
      const shown = (n: string) => g.view(me).players.find((p) => p.id === me)!.commanders.find((c) => c.name === n)!;
      expect(offered()).toEqual([CMD, OTHER]);
      expect(shown(OTHER).locked).toBeUndefined();
      castSpell(g, CMD);
      resolveStack(g);
      expect(offered()).toEqual(locked ? [] : [OTHER]);
      expect(shown(OTHER).locked).toBe(locked || undefined);
      if (!locked) return;
      expect(shown(OTHER).cost).toBeUndefined();
      // the first one can come back, with tax
      put(g, me, 'Mountain');
      put(g, me, 'Lightning Bolt', 'hand');
      castSpell(g, 'Lightning Bolt', { obj: findObj(g, me, CMD, 'battlefield')! });
      resolveStack(g, (p) => (p.decision.kind === 'chooseOption' && p.decision.purpose === 'commanderZone' ? { kind: 'options', ids: ['yes'] } : undefined));
      expect(findObj(g, me, CMD, 'command')).toBeTruthy();
      expect(offered()).toEqual([CMD]);
      expect(shown(CMD)).toMatchObject({ tax: 2, cost: '{2}{W}' });
      // the other one can be cast from the hand
      put(g, me, OTHER, 'hand');
      expect(offered()).toEqual([CMD, OTHER]);
    });
  }
});
