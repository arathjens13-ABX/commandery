import { describe, expect, it } from 'vitest';
import type { GameView } from '@commandery/shared';
import { blocksBetween, chargesBetween, exitsBetween, isWipe, landColor, manaBetween, tapsBetween } from './boardFlow';

type O = { zone: string; attacking?: { kind: 'player'; id: string }; blocking?: string[]; cardId?: string; name?: string; owner?: string; tapped?: boolean; isToken?: boolean; types?: string[]; subtypes?: string[]; controller?: string };
const view = (objects: Record<string, O>, extra: { hand?: Record<string, number>; lib?: Record<string, number>; stack?: { id: string; controller: string }[]; pool?: Record<string, Record<string, number>> } = {}): GameView => {
  const zones: Record<string, Record<string, unknown>> = {};
  for (const p of ['a', 'b']) zones[p] = { hand: [], graveyard: [], exile: [], command: [], battlefield: [], libraryCount: extra.lib?.[p] ?? 50 };
  for (const [id, o] of Object.entries(objects)) {
    const z = zones[o.owner ?? 'a']!;
    if (o.zone !== 'library') (z[o.zone] as string[]).push(id);
  }
  return {
    gameId: 'g',
    you: 'a',
    zones,
    stack: (extra.stack ?? []).map((s) => ({ ...s, kind: 'spell', name: 'S', text: '', targets: [] })),
    players: ['a', 'b'].map((id) => ({ id, name: id, handCount: extra.hand?.[id] ?? 0, manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, ...(extra.pool?.[id] ?? {}) } })),
    objects: Object.fromEntries(Object.entries(objects).map(([id, o]) => [id, { id, owner: 'a', controller: o.owner ?? 'a', tapped: false, isToken: false, ...o }])),
  } as unknown as GameView;
};

describe('exitsBetween', () => {
  it('follows a card to its new zone by card id', () => {
    const a = view({ x: { zone: 'battlefield', cardId: 'bear' }, y: { zone: 'battlefield', cardId: 'elk' }, z: { zone: 'battlefield', cardId: 'owl' } });
    const b = view({ x2: { zone: 'graveyard', cardId: 'bear' }, y2: { zone: 'exile', cardId: 'elk' }, z2: { zone: 'hand', cardId: 'owl' } });
    expect(exitsBetween(a, b)).toEqual([
      { id: 'x', owner: 'a', dest: 'graveyard' },
      { id: 'y', owner: 'a', dest: 'exile' },
      { id: 'z', owner: 'a', dest: 'hand' },
    ]);
  });
  it('tokens are just gone; hidden zones are read from the counts', () => {
    const a = view({ t: { zone: 'battlefield', isToken: true, name: 'Soldier' }, o: { zone: 'battlefield', cardId: 'c', owner: 'b' }, p: { zone: 'battlefield', cardId: 'd', owner: 'b' } }, { hand: { b: 2 }, lib: { b: 40 } });
    const b = view({}, { hand: { b: 3 }, lib: { b: 41 } });
    expect(exitsBetween(a, b)).toEqual([
      { id: 't', owner: 'a', dest: 'gone' },
      { id: 'o', owner: 'b', dest: 'hand' },
      { id: 'p', owner: 'b', dest: 'library' },
    ]);
  });
  it('two copies of a card going to the graveyard match two different new objects', () => {
    const a = view({ x: { zone: 'battlefield', cardId: 'bear' }, y: { zone: 'battlefield', cardId: 'bear' } });
    const b = view({ g1: { zone: 'graveyard', cardId: 'bear' }, g2: { zone: 'graveyard', cardId: 'bear' } });
    expect(exitsBetween(a, b).map((e) => e.dest)).toEqual(['graveyard', 'graveyard']);
    expect(exitsBetween(null, b)).toEqual([]);
  });
});

describe('taps and mana', () => {
  const lands = { f: { zone: 'battlefield', types: ['land'], subtypes: ['Forest'] }, m: { zone: 'battlefield', types: ['land'], name: 'Mountain' }, c: { zone: 'battlefield', types: ['creature'] } };
  it('lists what tapped and untapped', () => {
    const a = view({ ...lands, c: { ...lands.c, tapped: true } });
    const b = view({ f: { ...lands.f, tapped: true }, m: lands.m, c: lands.c });
    expect(tapsBetween(a, b)).toEqual({ tapped: ['f'], untapped: ['c'] });
  });
  it('sends tapped mana to a new spell, else to the pool, else nowhere', () => {
    const a = view(lands);
    const tappedLands = { ...lands, f: { ...lands.f, tapped: true }, m: { ...lands.m, tapped: true } };
    expect(manaBetween(a, view(tappedLands, { stack: [{ id: 's1', controller: 'a' }] }), ['f', 'm'])).toEqual([{ player: 'a', to: { kind: 'stack', id: 's1' }, from: [{ id: 'f', color: 'G' }, { id: 'm', color: 'R' }] }]);
    expect(manaBetween(a, view(tappedLands, { pool: { a: { G: 1, U: 1 } } }), ['f', 'm'])).toEqual([{ player: 'a', to: { kind: 'pool' }, from: [{ id: 'f', color: 'U' }, { id: 'm', color: 'G' }] }]);
    expect(manaBetween(a, view(tappedLands), ['f', 'm'])).toEqual([]);
  });
  it('reads a land colour from its basic types or name', () => {
    expect(landColor({ subtypes: ['Island'] } as never)).toBe('U');
    expect(landColor({ name: 'Snow-Covered Swamp' } as never)).toBe('B');
    expect(landColor({ name: 'Command Tower' } as never)).toBe('C');
  });
});

describe('wipes and combat', () => {
  it('four or more dying or exiled at once is a wipe; bounces do not count', () => {
    const e = (dest: 'graveyard' | 'exile' | 'gone' | 'hand') => ({ id: dest, owner: 'a', dest });
    expect(isWipe([e('graveyard'), e('graveyard'), e('exile'), e('gone')])).toBe(true);
    expect(isWipe([e('graveyard'), e('graveyard'), e('hand'), e('hand'), e('hand')])).toBe(false);
  });
  it('finds new attackers and new blocks, not ones that were already there', () => {
    const atk = { kind: 'player' as const, id: 'a' };
    const a = view({ x: { zone: 'battlefield', owner: 'b', attacking: atk }, y: { zone: 'battlefield', owner: 'b' }, z: { zone: 'battlefield' } });
    const b = view({ x: { zone: 'battlefield', owner: 'b', attacking: atk }, y: { zone: 'battlefield', owner: 'b', attacking: atk }, z: { zone: 'battlefield', blocking: ['x'] } });
    expect(chargesBetween(a, b)).toEqual([{ id: 'y', target: atk }]);
    expect(blocksBetween(a, b)).toEqual([{ id: 'z', attacker: 'x' }]);
    expect(blocksBetween(b, b)).toEqual([]);
  });
});
