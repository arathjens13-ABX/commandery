import { describe, expect, it } from 'vitest';
import type { GameView } from '@commandery/shared';
import { effectsBetween } from './effects';

type P = { id: string; poison?: number; counters?: Record<string, number>; cmdr?: Record<string, number>; monarch?: boolean; status?: string };
type O = { zone?: string; counters?: Record<string, number>; power?: number; toughness?: number };
const view = (players: P[], objects: Record<string, O> = {}, extra: Partial<GameView> = {}): GameView =>
  ({
    format: 'commander', gameId: 'g',
    turn: 3,
    step: 'main1',
    players: players.map((p) => ({ id: p.id, name: p.id, life: 40, poison: p.poison ?? 0, counters: p.counters ?? {}, commanderDamageTaken: p.cmdr ?? {}, isMonarch: p.monarch, status: p.status ?? 'playing' })),
    objects: Object.fromEntries(Object.entries(objects).map(([id, o]) => [id, { id, zone: o.zone ?? 'battlefield', counters: o.counters ?? {}, power: o.power ?? 2, toughness: o.toughness ?? 2, types: ['creature'], damage: 0 }])),
    log: [],
    ...extra,
  }) as unknown as GameView;

describe('effectsBetween', () => {
  it('reports poison, player counters and commander damage', () => {
    const a = view([{ id: 'a' }, { id: 'b' }]);
    const b = view([{ id: 'a', poison: 2, counters: { ENERGY: 3 } }, { id: 'b', cmdr: { 'a:x': 7 } }]);
    expect(effectsBetween(a, b)).toEqual([
      { kind: 'player', player: 'a', text: '+2 poison', tone: 'poison', anchor: 'poison' },
      { kind: 'player', player: 'a', text: '+3 energy', tone: 'energy', anchor: 'counters' },
      { kind: 'player', player: 'b', text: 'Commander damage 7/21', tone: 'cmdr' },
    ]);
  });
  it('shows the monarch moving, and a player leaving the game', () => {
    const a = view([{ id: 'a', monarch: true }, { id: 'b' }]);
    const b = view([{ id: 'a', status: 'lost' }, { id: 'b', monarch: true }]);
    expect(effectsBetween(a, b)).toEqual([
      { kind: 'player', player: 'a', text: 'Out of the game', tone: 'out' },
      { kind: 'pass', from: 'a', to: 'b', text: 'Monarch' },
    ]);
  });
  it('names counters on permanents and groups the same change on several', () => {
    const a = view([], { x: {}, y: {}, z: { counters: { CHARGE: 2 } } });
    const b = view([], { x: { counters: { P1P1: 1 }, power: 3, toughness: 3 }, y: { counters: { P1P1: 1 }, power: 3, toughness: 3 }, z: { counters: { CHARGE: 1 } } });
    expect(effectsBetween(a, b)).toEqual([
      { kind: 'objects', ids: ['x', 'y'], text: '+1/+1 counter', tone: 'plus' },
      { kind: 'objects', ids: ['z'], text: '−1 charge', tone: 'counter' },
    ]);
  });
  it('shows a pump that counters do not explain, but not effects wearing off at cleanup', () => {
    const a = view([], { x: {} });
    expect(effectsBetween(a, view([], { x: { power: 5, toughness: 5 } }))).toEqual([{ kind: 'objects', ids: ['x'], text: '+3/+3', tone: 'plus' }]);
    expect(effectsBetween(view([], { x: { power: 5, toughness: 5 } }), view([], { x: {} }, { step: 'cleanup' }))).toEqual([]);
  });
  it('ignores permanents that just arrived, and flips day to night', () => {
    const a = view([], {}, { dayNight: 'day' });
    const b = view([], { x: { counters: { P1P1: 2 } } }, { dayNight: 'night' });
    expect(effectsBetween(a, b)).toEqual([{ kind: 'table', text: 'Night falls', tone: 'night' }]);
  });
});
