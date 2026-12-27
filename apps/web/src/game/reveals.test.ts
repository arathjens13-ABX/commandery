import { describe, expect, it } from 'vitest';
import type { GameView } from '@commandery/shared';
import { interestingReveals, revealTitle } from './Reveals';

const obj = (id: string, owner: string, zone: string) => ({ id, owner, controller: owner, zone, name: id }) as never;
const base = (o: Partial<GameView>): GameView =>
  ({ you: 'a', players: [{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bob' }], objects: {}, revealed: [], ...o }) as GameView;

describe('reveal windows', () => {
  it('words a hand you look at, a public reveal and your own reveal', () => {
    const v = base({ objects: { h1: obj('h1', 'b', 'hand'), l1: obj('l1', 'b', 'library'), m1: obj('m1', 'a', 'hand') } });
    expect(revealTitle(v, { id: 1, cards: ['h1'], by: 'b', to: ['a'], reason: 'Peek' })).toBe("You look at Bob's hand");
    expect(revealTitle(v, { id: 2, cards: ['l1'], by: 'b', to: 'all', reason: 'explore' })).toBe('Bob explored a card');
    expect(revealTitle(v, { id: 3, cards: ['m1'], by: 'a', to: 'all', reason: 'x' })).toBe('You reveal your hand');
  });
  it('skips windows that only show me my own hand', () => {
    const v = base({
      objects: { m1: obj('m1', 'a', 'hand'), l1: obj('l1', 'a', 'library') },
      revealed: [
        { id: 1, cards: ['m1'], by: 'a', to: 'all', reason: '' },
        { id: 2, cards: ['l1'], by: 'a', to: 'all', reason: '' },
        { id: 3, cards: ['gone'], by: 'b', to: 'all', reason: '' },
      ],
    });
    expect(interestingReveals(v).map((r) => r.id)).toEqual([2]);
  });
});
