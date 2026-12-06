import { describe, expect, it } from 'vitest';
import type { GameView } from '@commandery/shared';
import { damageDeltas, leftBattlefield } from './motion';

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
