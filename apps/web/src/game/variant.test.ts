import { describe, it, expect } from 'vitest';
import type { GameView, LegalAction } from '@commandery/shared';
import { dieStatus, planarDieAction } from './Variant';

const view = (extra: Partial<GameView>): GameView => ({ you: 'a', activePlayer: 'a', players: [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Bo' }], ...extra } as unknown as GameView);

describe('planechase plaque helpers', () => {
  it('finds the planar die among the actions', () => {
    const acts: LegalAction[] = [
      { id: 'p', type: 'pass', label: 'Pass' },
      { id: 'd', type: 'special', card: 'o1', special: 'planarDie', label: 'Roll the planar die', costText: 'Free' },
    ];
    expect(planarDieAction(acts)?.id).toBe('d');
    expect(planarDieAction(acts.slice(0, 1))).toBeUndefined();
  });
  it('says what the next roll costs and who may roll', () => {
    const v = view({ variant: { kind: 'planechase', deckCount: 3, schemes: [], dieCost: 0 } });
    expect(dieStatus(v, true)).toBe('Roll the planar die (free)');
    expect(dieStatus({ ...v, variant: { ...v.variant!, dieCost: 2 } }, true)).toBe('Roll again for {2}');
    expect(dieStatus({ ...v, activePlayer: 'b' }, false)).toBe('Bo may roll in their main phase');
    expect(dieStatus(view({}), false)).toBe('');
  });
});
