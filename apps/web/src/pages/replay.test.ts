import { describe, expect, it } from 'vitest';
import { stepTurn, turnStarts } from './Replay';

const frames = [1, 1, 1, 2, 2, 3, 3, 3].map((turn) => ({ turn }));

describe('replay turn navigation', () => {
  it('finds where each turn starts', () => {
    expect(turnStarts(frames)).toEqual([{ turn: 1, at: 0 }, { turn: 2, at: 3 }, { turn: 3, at: 5 }]);
  });
  it('steps by turn', () => {
    const s = turnStarts(frames);
    expect(stepTurn(s, 0, 1)).toBe(3);
    expect(stepTurn(s, 4, 1)).toBe(5);
    expect(stepTurn(s, 7, 1)).toBe(7);
    expect(stepTurn(s, 6, -1)).toBe(5); // middle of turn 3: back to its start
    expect(stepTurn(s, 5, -1)).toBe(3); // start of turn 3: back to turn 2
    expect(stepTurn(s, 0, -1)).toBe(0);
  });
});
