import { describe, expect, it } from 'vitest';
import { nextStep, SIZE_STEPS, steadyWidth } from './steadySize';

/** Height of a board with this many rows at the normal size (two rows just fit in 100). */
const rows = (n: number) => (step: number) => n * 48 * SIZE_STEPS[step]!;

describe('steady card size', () => {
  it('depends on the room, never on the cards', () => {
    expect(steadyWidth(180, 900, false, 96)).toBe(66);
    expect(steadyWidth(1000, 900, false, 96)).toBe(96);
    expect(steadyWidth(40, 900, false, 96)).toBe(30);
    expect(steadyWidth(180, 330, false, 96)).toBe(53);
  });
  it('holds while a board gains and loses rows that fit', () => {
    expect([0, 1, 2, 1, 2].reduce((s, n) => nextStep(s, 100, rows(n)), 0)).toBe(0);
  });
  it('steps down when full and does not bounce back when a card leaves', () => {
    const full = nextStep(0, 100, rows(3));
    expect(full).toBeGreaterThan(0);
    expect(nextStep(full, 100, rows(2))).toBe(full);
    expect(nextStep(full, 100, rows(3))).toBe(full);
  });
  it('returns to the normal size once the board is nearly cleared', () => {
    expect(nextStep(3, 100, rows(1))).toBe(0);
    expect(nextStep(3, 100, rows(0))).toBe(0);
  });
  it('stops at the smallest step', () => {
    expect(nextStep(0, 100, rows(40))).toBe(SIZE_STEPS.length - 1);
  });
});
