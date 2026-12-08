import { describe, expect, it } from 'vitest';
import type { GameView } from '@commandery/shared';
import { beatGap, hitsBetween, hitsFromLine } from './hits';

const players = new Map([
  ['Ann', 'p1'],
  ['Bot Vex', 'p2'],
]);

const view = (life: Record<string, number>, log: string[], objects: Record<string, { zone: string; damage: number }> = {}, seq0 = 0): GameView =>
  ({
    gameId: 'g',
    players: Object.entries(life).map(([id, l]) => ({ id, name: id === 'p1' ? 'Ann' : 'Bot Vex', life: l })),
    objects: Object.fromEntries(Object.entries(objects).map(([id, o]) => [id, { id, ...o }])),
    log: log.map((text, i) => ({ seq: seq0 + i + 1, turn: 1, text, kind: 'game' })),
  }) as unknown as GameView;

describe('hitsFromLine', () => {
  it('reads a spell hitting a player by name, and an ability hitting a creature', () => {
    expect(hitsFromLine('Fire Lance deals 3 damage to Bot Vex.', players)).toEqual([
      { kind: 'damage', amount: 3, to: { kind: 'player', id: 'p2' }, src: { kind: 'name', name: 'Fire Lance' }, life: -3 },
    ]);
    expect(hitsFromLine('[[o5]] deals 2 damage to [[o9]].', players)).toEqual([
      { kind: 'damage', amount: 2, to: { kind: 'object', id: 'o9' }, src: { kind: 'object', id: 'o5' }, life: 0 },
    ]);
  });
  it('splits a combat damage line into one hit per attacker, in order', () => {
    const h = hitsFromLine('Combat damage: [[o1]] deals 5 to Bot Vex; [[o2]] deals 2 to [[o7]]; [[o7]] deals 3 to [[o2]]. Life: Bot Vex 40 -> 35.', players);
    expect(h.map((x) => [x.src, x.to, x.amount, x.combat, x.life])).toEqual([
      [{ kind: 'object', id: 'o1' }, { kind: 'player', id: 'p2' }, 5, true, -5],
      [{ kind: 'object', id: 'o2' }, { kind: 'object', id: 'o7' }, 2, true, 0],
      [{ kind: 'object', id: 'o7' }, { kind: 'object', id: 'o2' }, 3, true, 0],
    ]);
  });
  it('reads life gain (with its lifelink source) and life loss', () => {
    expect(hitsFromLine('Ann gains 3 life (lifelink from [[o4]]).', players)).toEqual([{ kind: 'gain', amount: 3, to: { kind: 'player', id: 'p1' }, src: { kind: 'object', id: 'o4' }, life: 3 }]);
    expect(hitsFromLine('Bot Vex loses 2 life.', players)).toEqual([{ kind: 'loss', amount: 2, to: { kind: 'player', id: 'p2' }, life: -2 }]);
    expect(hitsFromLine('Ann draws a card.', players)).toEqual([]);
  });
});

describe('hitsBetween', () => {
  it('takes only new log lines', () => {
    const a = view({ p1: 40, p2: 40 }, ['Bolt deals 3 damage to Bot Vex.']);
    const b = view({ p1: 40, p2: 37 }, ['Bolt deals 3 damage to Bot Vex.', 'Ann draws a card.'], {}, 0);
    // the damage line was already seen, so the change shows as a plain loss with no source
    expect(hitsBetween(a, b, 1)).toEqual([{ kind: 'loss', amount: 3, to: { kind: 'player', id: 'p2' }, life: -3 }]);
    expect(hitsBetween(a, b, 0).map((h) => h.life)).toEqual([-3]);
  });
  it('adds a sourceless beat for a life change the log does not explain', () => {
    const a = view({ p1: 40, p2: 40 }, []);
    const b = view({ p1: 36, p2: 40 }, ['Ann changes life.']);
    expect(hitsBetween(a, b, 0)).toEqual([{ kind: 'loss', amount: 4, to: { kind: 'player', id: 'p1' }, life: -4 }]);
  });
  it('keeps the streak but lets the real change drive the number when the log does not add up (e.g. infect)', () => {
    const a = view({ p1: 40, p2: 40 }, []);
    const b = view({ p1: 40, p2: 40 }, ['Combat damage: [[o1]] deals 3 to Bot Vex.']);
    const h = hitsBetween(a, b, 0);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ amount: 3, life: 0 });
  });
  it('adds creature damage the log did not mention', () => {
    const a = view({ p1: 40, p2: 40 }, [], { o3: { zone: 'battlefield', damage: 0 } });
    const b = view({ p1: 40, p2: 40 }, ['[[o1]] deals 1 damage to [[o3]].'], { o3: { zone: 'battlefield', damage: 3 } });
    expect(hitsBetween(a, b, 0).map((h) => [h.to, h.amount, !!h.src])).toEqual([
      [{ kind: 'object', id: 'o3' }, 1, true],
      [{ kind: 'object', id: 'o3' }, 2, false],
    ]);
  });
  it('does nothing across games or with no previous view', () => {
    const b = view({ p1: 30, p2: 40 }, ['Bolt deals 3 damage to Ann.']);
    expect(hitsBetween(null, b, 0)).toEqual([]);
    expect(hitsBetween({ ...b, gameId: 'other' } as GameView, b, 0)).toEqual([]);
  });
  it('plays quicker when many beats are waiting', () => {
    expect(beatGap(1)).toBeGreaterThan(beatGap(4));
    expect(beatGap(4)).toBeGreaterThan(beatGap(12));
  });
});
