import { describe, expect, it } from 'vitest';
import type { Decision } from '@commandery/shared';
import { fewerClicksToKeep, handChoice, keepView } from './handPick';

const hand = ['a', 'b', 'c', 'd', 'e'];
const ask = (o: object) => ({ id: 1, player: 'p', kind: 'chooseCards', purpose: 'other', prompt: 'Discard 3 cards', from: hand, min: 3, max: 3, cancellable: false, ...o }) as Decision;

describe('hand window choices', () => {
  it('offers "keep" only for an exact discard of several cards', () => {
    expect(handChoice(ask({}), hand)).toMatchObject({ discard: true, canKeep: true });
    expect(handChoice(ask({ min: 0 }), hand)?.canKeep).toBe(false);
    expect(handChoice(ask({ min: 1, max: 1 }), hand)?.canKeep).toBe(false);
    expect(handChoice(ask({ min: 5, max: 5 }), hand)?.canKeep).toBe(false);
    expect(handChoice(ask({ rule: { text: 'Each card must have a different name' } }), hand)?.canKeep).toBe(false);
    expect(handChoice(ask({ prompt: 'Choose 3 cards to put on top of your library' }), hand)).toMatchObject({ discard: false, canKeep: false });
  });
  it('leaves choices among other cards alone', () => {
    expect(handChoice(ask({ from: ['a', 'z'] }), hand)).toBeNull();
    expect(handChoice(ask({ kind: 'priority' }), hand)).toBeNull();
    expect(handChoice(null, hand)).toBeNull();
  });
  it('starts with whichever way takes fewer clicks', () => {
    expect(fewerClicksToKeep(20, 13)).toBe(true);
    expect(fewerClicksToKeep(14, 7)).toBe(true);
    expect(fewerClicksToKeep(9, 2)).toBe(false);
  });
  it('follows changes made on the table', () => {
    expect(keepView(hand, 3, ['a'], [])).toEqual({ need: 2, keep: ['a'], foreign: false });
    expect(keepView(hand, 3, ['a', 'b'], ['c', 'd', 'e'])).toEqual({ need: 2, keep: ['a', 'b'], foreign: false });
    expect(keepView(hand, 3, ['a', 'b'], ['c', 'd']).foreign).toBe(true);
    expect(keepView(hand, 3, [], ['a']).foreign).toBe(true);
    expect(keepView(hand, 3, ['a', 'b'], []).keep).toEqual([]);
  });
});
