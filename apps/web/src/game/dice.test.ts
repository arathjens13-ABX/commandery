import { describe, expect, it } from 'vitest';
import type { GameView } from '@commandery/shared';
import { bandFor, bandsFromText, rollFromLine, rollsBetween } from './dice';

const players = new Map([
  ['Alice', 'a'],
  ['Bob', 'b'],
]);

describe('rollFromLine', () => {
  it('reads one die, several dice, ignored dice and modifiers', () => {
    expect(rollFromLine({ seq: 1, text: 'Alice rolls a d20: 14.' }, players)).toMatchObject({ player: 'a', kind: 'dice', sides: 20, dice: [14], dropped: [], total: 14 });
    expect(rollFromLine({ seq: 2, text: 'Bob rolls 3d6: 4 + 2 + 6 = 12.' }, players)).toMatchObject({ player: 'b', sides: 6, dice: [4, 2, 6], total: 12 });
    expect(rollFromLine({ seq: 3, text: 'Alice rolls 2d20: 16 (ignoring 7) = 16.' }, players)).toMatchObject({ dice: [16], dropped: [7], total: 16 });
    expect(rollFromLine({ seq: 4, text: 'Alice rolls a d20: 9 + 1 = 10.' }, players)).toMatchObject({ dice: [9], mod: 1, total: 10 });
    expect(rollFromLine({ seq: 5, text: 'Alice rolls 2d6: 3 + 5 - 2 = 6.' }, players)).toMatchObject({ dice: [3, 5], mod: -2, total: 6 });
  });
  it('reads coin flips, and nothing else', () => {
    expect(rollFromLine({ seq: 1, text: 'Bob flips a coin: heads.' }, players)).toMatchObject({ kind: 'coin', player: 'b', coin: { face: 'heads' } });
    expect(rollFromLine({ seq: 2, text: 'Bob flips a coin and loses the flip.' }, players)).toMatchObject({ kind: 'coin', coin: { won: false } });
    expect(rollFromLine({ seq: 3, text: 'Alice draws a card.' }, players)).toBeNull();
  });
});

describe('results tables', () => {
  it('reads "1—9 | text" lines, on separate lines or run together', () => {
    const t = 'Roll a d20.\n1—9 | Draw a card.\n10—19 | Scry 2, then draw two cards.\n20 | Scry 3, then draw three cards.';
    const b = bandsFromText(t);
    expect(b).toEqual([
      { lo: 1, hi: 9, text: 'Draw a card.' },
      { lo: 10, hi: 19, text: 'Scry 2, then draw two cards.' },
      { lo: 20, hi: 20, text: 'Scry 3, then draw three cards.' },
    ]);
    expect(bandsFromText('Roll a d20. 1—9 | Draw a card. 10—20 | Draw two cards.')).toHaveLength(2);
    expect(bandFor(b, 12)).toBe(1);
    expect(bandsFromText('Draw a card.')).toEqual([]);
  });
});

describe('rollsBetween', () => {
  const base = { gameId: 'g', you: 'a', players: [{ id: 'a', name: 'Alice' }, { id: 'b', name: 'Bob' }], log: [{ seq: 1, turn: 1, text: 'x', kind: 'game' }] };
  it('names the spell or ability that just resolved, with its results table', () => {
    const prev = { ...base, stack: [{ id: 's1', controller: 'b', kind: 'spell', name: 'Contact Other Plane', text: 'Roll a d20.\n1—9 | Draw a card.\n10—19 | Scry 2, then draw two cards.\n20 | Scry 3, then draw three cards.', targets: [] }] } as unknown as GameView;
    const next = { ...base, stack: [], log: [...base.log, { seq: 2, turn: 1, text: 'Bob rolls a d20: 12.', kind: 'game' }] } as unknown as GameView;
    const [r] = rollsBetween(prev, next);
    expect(r).toMatchObject({ player: 'b', source: 'Contact Other Plane', total: 12 });
    expect(r!.bands).toHaveLength(3);
    expect(rollsBetween(next, next)).toEqual([]);
  });
  it('a roll from the table tools has no card', () => {
    const prev = { ...base, stack: [] } as unknown as GameView;
    const next = { ...base, stack: [], log: [...base.log, { seq: 2, turn: 1, text: 'Alice rolls a d6: 3.', kind: 'manual' }] } as unknown as GameView;
    const [r] = rollsBetween(prev, next);
    expect(r).toMatchObject({ player: 'a', total: 3 });
    expect(r!.source).toBeUndefined();
  });
  it('a trigger that resolved within the same update is named from its log line', () => {
    const prev = { ...base, stack: [], objects: {} } as unknown as GameView;
    const next = {
      ...base,
      stack: [],
      objects: { o97: { id: 'o97', name: 'Ancient Silver Dragon' } },
      log: [
        ...base.log,
        { seq: 2, turn: 1, text: 'Combat damage: [[o97]] deals 8 to Bob. Life: Bob 40 -> 32.', kind: 'game' },
        { seq: 3, turn: 1, text: '[[o97]] triggers: Whenever Ancient Silver Dragon deals combat damage to a player, roll a d20. Draw cards equal to the result.', kind: 'game' },
        { seq: 4, turn: 1, text: 'Alice rolls a d20: 1.', kind: 'game' },
      ],
    } as unknown as GameView;
    expect(rollsBetween(prev, next)[0]).toMatchObject({ player: 'a', source: 'Ancient Silver Dragon', total: 1 });
  });
});
