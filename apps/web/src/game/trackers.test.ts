import { describe, expect, it } from 'vitest';
import type { GameView, PlayerView } from '@commandery/shared';
import { graveyardInfo, nextLifeHistory, niceTicks, stormCount, turnLine } from './Trackers';

const pl = (id: string, life: number, t?: PlayerView['turnStats'], lands = 0) => ({ id, name: id, life, status: 'playing', landsPlayedThisTurn: lands, turnStats: t }) as unknown as PlayerView;

describe('trackers', () => {
  it('counts storm across all players', () => {
    const v = { players: [pl('a', 40, { spellsCast: 2, cardsDrawn: 0, lifeGained: 0, lifeLost: 0 }), pl('b', 40, { spellsCast: 1, cardsDrawn: 0, lifeGained: 0, lifeLost: 0 }), pl('c', 40)] } as unknown as GameView;
    expect(stormCount(v)).toBe(3);
  });
  it('summarises a turn, or nothing when nothing happened', () => {
    expect(turnLine(pl('a', 40, { spellsCast: 1, cardsDrawn: 2, lifeGained: 3, lifeLost: 0 }, 1))).toBe('1 spell · 1 land · drew 2 · +3 life');
    expect(turnLine(pl('a', 40, { spellsCast: 0, cardsDrawn: 0, lifeGained: 0, lifeLost: 0 }))).toBeNull();
  });
  it('finds graveyard card types for delirium', () => {
    const v = { zones: { a: { graveyard: ['1', '2', '3'] } }, objects: { 1: { types: ['artifact', 'creature'] }, 2: { types: ['instant'] }, 3: { types: ['creature'] } } } as unknown as GameView;
    expect(graveyardInfo(v, 'a')).toEqual({ count: 3, types: ['artifact', 'creature', 'instant'] });
  });
  it('records life changes only', () => {
    const v = (turn: number, life: number) => ({ turn, players: [pl('a', life)] }) as unknown as GameView;
    let h = nextLifeHistory({}, v(1, 40));
    const same = nextLifeHistory(h, v(2, 40));
    expect(same).toBe(h);
    h = nextLifeHistory(h, v(3, 35));
    expect(h.a).toEqual([{ turn: 1, life: 40 }, { turn: 3, life: 35 }]);
  });
});

import { addStopName } from './AutoToggles';
describe('stop name lists', () => {
  it('adds names once, case-insensitively, and trims', () => {
    const base = { myTurn: [], opponentsTurn: [] };
    const a = addStopName(base, 'watchFor', ' Cyclonic Rift ');
    expect(a.watchFor).toEqual(['Cyclonic Rift']);
    expect(addStopName(a, 'watchFor', 'cyclonic rift')).toBe(a);
    expect(addStopName(a, 'autoYield', '')).toBe(a);
  });
});

import { chatCardNames, parsePing, pingText } from './TableTalk';
describe('table talk', () => {
  it('round-trips a ping and finds card links', () => {
    const t = pingText('Sol Ring', 'o12');
    expect(t).toBe('/me points at [[Sol Ring]] ⌖o12');
    expect(parsePing(t)).toEqual({ text: '/me points at [[Sol Ring]]', ping: 'o12' });
    expect(parsePing('hello')).toEqual({ text: 'hello', ping: null });
    expect(chatCardNames('watch out for [[Cyclonic Rift]] and [[Sol Ring]]')).toEqual(['Cyclonic Rift', 'Sol Ring']);
  });
});

import { gameSummary } from './Trackers';
describe('game summary', () => {
  it('counts spells, lands, attacks and the worst turn per player', () => {
    const v = { players: [pl('a', 30)] } as unknown as GameView;
    const log = [
      { kind: 'action', player: 'a', text: 'A casts [[o1]].' },
      { kind: 'action', player: 'a', text: 'A plays [[o2]].' },
      { kind: 'action', player: 'a', text: 'A attacks B with [[o3]].' },
      { kind: 'action', player: 'a', text: 'A casts [[o4]].' },
      { kind: 'game', player: 'a', text: 'A casts nothing' },
    ];
    const h = { a: [{ turn: 1, life: 40 }, { turn: 2, life: 37 }, { turn: 2, life: 33 }, { turn: 3, life: 30 }] };
    expect(gameSummary(v, log, h)).toEqual([{ pid: 'a', spells: 2, lands: 1, attacks: 1, worstTurn: 7 }]);
  });
});

describe('niceTicks', () => {
  it('picks round steps for life and turn axes', () => {
    expect(niceTicks(0, 40, 5)).toEqual([0, 10, 20, 30, 40]);
    expect(niceTicks(1, 7, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(niceTicks(-5, 40, 5)).toEqual([0, 20, 40]);
  });
});
