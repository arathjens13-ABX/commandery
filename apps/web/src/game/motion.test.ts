import { describe, expect, it } from 'vitest';
import type { GameView } from '@commandery/shared';
import { damageDeltas, leftBattlefield, isRush } from './motion';

const v = (objects: Record<string, { zone: string; damage: number }>, gameId = 'g'): GameView =>
  ({ gameId, objects: Object.fromEntries(Object.entries(objects).map(([id, o]) => [id, { id, ...o }])) }) as unknown as GameView;

describe('combat motion diffs', () => {
  it('reports new damage on permanents only', () => {
    const a = v({ x: { zone: 'battlefield', damage: 0 }, y: { zone: 'battlefield', damage: 2 }, h: { zone: 'hand', damage: 0 } });
    const b = v({ x: { zone: 'battlefield', damage: 3 }, y: { zone: 'battlefield', damage: 0 }, h: { zone: 'hand', damage: 1 } });
    expect(damageDeltas(a, b)).toEqual({ x: 3 });
    expect(damageDeltas(null, b)).toEqual({});
  });
  it('lists permanents that left the battlefield, but not across games', () => {
    const a = v({ x: { zone: 'battlefield', damage: 0 }, y: { zone: 'battlefield', damage: 0 } });
    const b = v({ y: { zone: 'battlefield', damage: 0 } });
    expect(leftBattlefield(a, b)).toEqual(['x']);
    expect(leftBattlefield(a, v({}, 'other'))).toEqual([]);
  });
});

describe('turns that fly by', () => {
  it('are three turns within three seconds, not one long turn or a quick pass', () => {
    expect(isRush([0, 900, 1500, 2100], 2200)).toBe(true);
    expect(isRush([1500, 2100], 2200)).toBe(false);
    expect(isRush([0, 5000, 9000, 9400], 9500)).toBe(false);
  });
  it('end when the game slows down again', () => expect(isRush([0, 900, 1500, 2100], 3100)).toBe(false));
});
