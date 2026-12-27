// Found while playing the site as a new player (Dec 27 review): conceding in the middle of a cast, and convoke with too few creatures tapped.
import { describe, expect, it } from 'vitest';
import type { GameImpl } from '../src/game.js';
import { newGame, put, advanceTo, pend, respond, status, choose, objs, drive } from './helpers.js';
import { defineCard } from './fixtures/cards.js';

defineCard(`Name:Test Beast
ManaCost:4 G G
Types:Creature Beast
PT:6/6`);
defineCard(`Name:Test Seeds
ManaCost:3 G G
Types:Instant
K:Convoke
A:SP$ GainLife | LifeAmount$ 3 | SpellDescription$ You gain 3 life.`);

/** In the active player's main phase, half way through casting Test Beast: the cost is being asked for. */
function midCast(players: number): { g: GameImpl; me: string; others: string[] } {
  const g = newGame({ players });
  const me = g.g.s.activePlayer;
  for (let i = 0; i < 7; i++) put(g, me, 'Forest');
  put(g, me, 'Mountain');
  put(g, me, 'Test Beast', 'hand');
  advanceTo(g, 'main1');
  g.setStops(me, { myTurn: ['main1', 'main2'], opponentsTurn: [], autoPay: 'never' });
  choose(g, (a) => a.type === 'cast', 'cast');
  expect(pend(g).decision.kind).toBe('payMana');
  return { g, me, others: g.g.s.players.map((p) => p.id).filter((id) => id !== me) };
}

describe('conceding while a spell is being paid for', () => {
  it('ends a duel', () => {
    const { g, me } = midCast(2);
    expect(g.concede(me).ok).toBe(true);
    expect(status(g, me)).toBe('conceded');
    expect(g.isOver()).toBe(true);
  });
  it('takes the caster out of a pod for good, and the game goes on', () => {
    const { g, me } = midCast(4);
    expect(g.concede(me).ok).toBe(true);
    expect(status(g, me)).toBe('conceded');
    expect(objs(g, 'battlefield', me)).toEqual([]);
    expect(pend(g).player).not.toBe(me);
    expect(g.concede(me).ok).toBe(false);
  });
  it('an opponent who gave up meanwhile does not come back when the caster cancels', () => {
    const { g, me, others } = midCast(4);
    g.concede(others[0]);
    expect(pend(g).player).toBe(me);
    respond(g, { kind: 'cancel' });
    expect(status(g, others[0])).toBe('conceded');
    expect(pend(g).player).toBe(me);
    expect(pend(g).decision.kind).toBe('priority');
  });
});

describe('convoke when the lands do not cover the rest', () => {
  const board = (lands: number) => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    for (let i = 0; i < lands; i++) put(g, me, 'Forest');
    for (let i = 0; i < 2; i++) put(g, me, 'Grizzly Bears', 'battlefield', { sick: true });
    put(g, me, 'Test Seeds', 'hand'); // {3}{G}{G}
    advanceTo(g, 'main1');
    choose(g, (a) => a.type === 'cast', 'cast');
    const d = pend(g).decision;
    if (d.kind !== 'chooseCards') throw new Error(d.kind);
    return { g, me, d };
  };
  it('asks for at least as many creatures as it takes, and then the spell can be paid for', () => {
    const { g, me, d } = board(4);
    expect(d.min).toBe(1);
    expect(d.prompt).toContain('at least 1');
    respond(g, { kind: 'cards', cards: d.from.slice(0, 1) });
    drive(g, (p) => (p.decision.kind === 'payMana' ? { kind: 'payMana', auto: true } : p.decision.kind === 'priority' && g.g.s.stack.length === 0 ? 'stop' : undefined));
    expect(g.g.player(me).life).toBe(43);
  });
  it('leaves the choice free when the lands are enough', () => {
    const { d } = board(5);
    expect(d.min).toBe(0);
    expect(d.prompt).not.toContain('at least');
  });
});
