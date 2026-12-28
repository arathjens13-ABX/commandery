import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CardView } from '@commandery/shared';
import type { Fight, FightResult } from '../scenes';
import { fallsAt, laned } from './lane';

const wide = (px: number) => vi.stubGlobal('innerWidth', px);
afterEach(() => vi.unstubAllGlobals());
const card = (id: string, power = 2) => ({ id, power, toughness: 2, damage: 0, keywords: [] }) as unknown as CardView;
const fight = (id: string, blockers: number, power = 2): Fight => ({ attacker: card(id, power), target: { kind: 'player', id: 'p2' }, blockers: Array.from({ length: blockers }, (_, i) => card(`${id}b${i}`)) });

describe('the lanes', () => {
  it('open for up to six fights, three on a phone', () => {
    const all = Array.from({ length: 8 }, (_, i) => fight(`a${i}`, 1));
    wide(1400);
    expect(laned(all)).toHaveLength(6);
    wide(390);
    expect(laned(all)).toHaveLength(3);
  });
  it('leave room for a crowd of blockers, which comes first', () => {
    wide(1400);
    expect(laned([fight('a', 1), fight('b', 1), fight('c', 9)]).map((f) => f.attacker.id)).toEqual(['c', 'a']);
  });
  it('keep their order when the damage is known', () => {
    wide(1400);
    const all = [fight('a', 1), fight('b', 1, 7), fight('c', 1)];
    const hurt = all.map((f): FightResult => ({ ...f, took: { cb0: f.attacker.id === 'c' ? 9 : 0 }, dead: [] }));
    expect(laned(hurt).map((f) => f.attacker.id)).toEqual(laned(all).map((f) => f.attacker.id));
  });
  it('take longer with more blockers, but not with a whole crowd', () => {
    expect(fallsAt(fight('a', 3), 0)).toBeGreaterThan(fallsAt(fight('a', 1), 0));
    expect(fallsAt(fight('a', 9), 0)).toBe(fallsAt(fight('a', 1), 0));
  });
});
