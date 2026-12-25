import { describe, expect, it } from 'vitest';
import type { GameView, LogEntry } from '@commandery/shared';
import { newPicks, pickedLine } from './lastPicks';
import { groupPermanents } from './stack';

const line = (seq: number, player?: string, type = 'Elf', source = "Patriarch's Bidding", turn = 3): LogEntry => ({ seq, turn, kind: 'game', text: 'x', ...(player ? { choice: { player, type, source } } : {}) });
const view = (log: LogEntry[]) => ({ you: 'a', turn: 3, players: [{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bob' }], log }) as unknown as GameView;

describe('what was just picked', () => {
  it('is only what is new, from this turn, and for one card', () => {
    const v = view([line(1, 'b', 'Goblin', 'Old Card', 2), line(2, 'b', 'Wizard', 'Cavern of Souls'), line(3), line(4, 'a'), line(5, 'b', 'Goblin')]);
    expect(newPicks(v, 0).map((p) => p.type)).toEqual(['Elf', 'Goblin']);
    expect(newPicks(v, 4).map((p) => p.type)).toEqual(['Goblin']);
    expect(newPicks(v, 5)).toEqual([]);
  });
  it('names every player who picked', () => {
    const v = view([line(1, 'a'), line(2, 'b', 'Goblin')]);
    expect(pickedLine(v, newPicks(v, 0))).toEqual({ player: 'a', subject: 'You', rest: "chose Elf and Bob chose Goblin for Patriarch's Bidding" });
  });
});

it('two of the same card with different types are not drawn as one', () => {
  const land = (id: string, type: string) => ({ id, name: 'Cavern of Souls', tapped: false, summoningSick: false, faceDown: false, damage: 0, counters: {}, attachments: [], isToken: false, isCommander: false, chosenTypes: [type] });
  const objs = { x: land('x', 'Elf'), y: land('y', 'Goblin'), z: land('z', 'Elf') };
  expect(groupPermanents(['x', 'y', 'z'], objs).map((g) => g.ids)).toEqual([['x', 'z'], ['y']]);
});
