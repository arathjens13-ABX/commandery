import { describe, expect, it } from 'vitest';
import type { CardView, GameView, PlayState } from '@commandery/shared';
import { canPlayNow, fullWhy, shortWhy, yoursToPlay } from './playWhy';

const card = (play?: PlayState, zone = 'exile') => ({ id: 'c1', name: 'Pawn of Ulamog', zone, play }) as unknown as CardView;
const view = (o: CardView, over: Partial<GameView> = {}, actions: object[] = []) => ({
  you: 'me', activePlayer: 'me', step: 'main1', objects: { c1: o }, zones: { me: { exile: ['c1'], graveyard: [] }, op: { exile: [], graveyard: [] } },
  pending: { mine: true, decision: { kind: 'priority', actions } }, ...over,
}) as unknown as GameView;

describe('why a card waits', () => {
  it('names the missing mana', () => {
    const o = card({ cost: '{1}{B}{B}', wait: 'mana', short: '{B}' });
    expect(shortWhy(view(o), o)).toBe('Needs {B} more');
    expect(fullWhy(view(o), o)).toBe("Pawn of Ulamog can't be cast now: it costs {1}{B}{B} and you still need {B}.");
  });
  it('says when', () => {
    const o = card({ cost: '{B}', wait: 'timing' });
    expect(shortWhy(view(o, { activePlayer: 'op' }), o)).toBe('On your turn');
    expect(shortWhy(view(o, { step: 'upkeep' }), o)).toBe('In your main phase');
    expect(shortWhy(view(o), o)).toBe('After the stack');
  });
  it('a land is played, not cast', () => {
    const o = card({ wait: 'landUsed' });
    expect(fullWhy(view(o), o)).toBe("Pawn of Ulamog can't be played now: you already played a land this turn.");
  });
  it('silent when it can be played, or needs nothing', () => {
    const o = card({ cost: '{B}' });
    const v = view(o, {}, [{ type: 'cast', card: 'c1' }]);
    expect(canPlayNow(v, 'c1')).toBe(true);
    expect(shortWhy(v, o)).toBeNull();
    expect(yoursToPlay(v, 'me', 'exile')).toEqual(['c1']);
    expect(yoursToPlay(view(card()), 'me', 'exile')).toEqual([]);
  });
});
