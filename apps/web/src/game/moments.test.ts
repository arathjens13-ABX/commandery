import { describe, expect, it } from 'vitest';
import type { GameView } from '@commandery/shared';
import { knockoutWords, momentsBetween } from './moments';
import { withDemoMoments } from '../pages/DevFixtures';
import priority from '../../../../packages/shared/fixtures/view-priority.json';

type O = Record<string, unknown> & { zone: string; owner?: string };
const view = (objects: Record<string, O>, extra: Partial<Record<'stack' | 'log' | 'players', unknown>> = {}, counts: Record<string, { hand?: number; lib?: number }> = {}): GameView => {
  const zones: Record<string, Record<string, unknown>> = {};
  for (const p of ['a', 'b']) zones[p] = { hand: [], graveyard: [], exile: [], command: [], battlefield: [], libraryCount: counts[p]?.lib ?? 50 };
  for (const [id, o] of Object.entries(objects)) (zones[o.owner ?? 'a']![o.zone] as string[]).push(id);
  return {
    gameId: 'g',
    you: 'a',
    zones,
    stack: [],
    log: [{ seq: 1, turn: 1, text: 'x', kind: 'game' }],
    players: ['a', 'b'].map((id) => ({ id, name: id.toUpperCase(), status: 'playing', handCount: counts[id]?.hand ?? 0, libraryCount: counts[id]?.lib ?? 50 })),
    objects: Object.fromEntries(Object.entries(objects).map(([id, o]) => [id, { id, owner: 'a', controller: o.owner ?? 'a', faceIndex: 0, faceDown: false, isToken: false, isCommander: false, attachments: [], ...o }])),
    ...extra,
  } as unknown as GameView;
};

describe('momentsBetween', () => {
  it('finds commanders, tokens, equipment and transforms on the battlefield', () => {
    const a = view({ eq: { zone: 'battlefield' }, cr: { zone: 'battlefield' }, wolf: { zone: 'battlefield' } });
    const b = view({ eq: { zone: 'battlefield', attachedTo: 'cr' }, cr: { zone: 'battlefield' }, wolf: { zone: 'battlefield', faceIndex: 1 }, cmd: { zone: 'battlefield', isCommander: true }, t1: { zone: 'battlefield', isToken: true } });
    const m = momentsBetween(a, b);
    expect(m.commanders).toEqual(['cmd']);
    expect(m.tokens).toEqual(['t1']);
    expect(m.attached).toEqual([{ id: 'eq', to: 'cr' }]);
    expect(m.flipped).toEqual(['wolf']);
  });
  it('a countered spell is matched to the stack item that left', () => {
    const a = view({}, { stack: [{ id: 's1', controller: 'b', kind: 'spell', name: 'Cyclonic Rift', text: '', targets: [] }] });
    const b = view({ g1: { zone: 'graveyard', owner: 'b', name: 'Cyclonic Rift' } }, { log: [{ seq: 1, turn: 1, text: 'x', kind: 'game' }, { seq: 2, turn: 1, text: '[[g1]] is countered.', kind: 'game' }] });
    expect(momentsBetween(a, b).countered).toEqual([{ stackId: 's1', name: 'Cyclonic Rift', owner: 'b' }]);
  });
  it('draws and mills come from the library counts; cards from the battlefield are not milled', () => {
    const a = view({ bear: { zone: 'battlefield', owner: 'b', cardId: 'bear' } }, {}, { a: { hand: 2, lib: 40 }, b: { lib: 40 } });
    const b = view({ bear2: { zone: 'graveyard', owner: 'b', cardId: 'bear' }, m1: { zone: 'graveyard', owner: 'b', cardId: 'x' }, m2: { zone: 'graveyard', owner: 'b', cardId: 'y' } }, {}, { a: { hand: 5, lib: 37 }, b: { lib: 38 } });
    const m = momentsBetween(a, b);
    expect(m.draws).toEqual([{ player: 'a', n: 3 }]);
    expect(m.mills).toEqual([{ player: 'b', ids: ['m1', 'm2'] }]);
  });
  it('a player knocked out, and why in plain words', () => {
    const a = view({});
    const b = view({}, { players: [{ id: 'a', name: 'A', status: 'playing', handCount: 0, libraryCount: 50 }, { id: 'b', name: 'B', status: 'lost', lossReason: 'life total 0 or less', handCount: 0, libraryCount: 50 }] });
    expect(momentsBetween(a, b).knockouts).toEqual([{ player: 'b', reason: 'life total 0 or less', conceded: false }]);
    expect(knockoutWords('21 combat damage from commander abc', false)).toBe('21 commander damage');
    expect(knockoutWords('ten or more poison counters', false)).toBe('10 poison counters');
    expect(knockoutWords('', true)).toBe('Conceded');
  });
  it('the dev fixture plays every moment', () => {
    const base = priority as unknown as GameView;
    const seen = new Set<string>();
    for (let s = 1; s <= 6; s++) {
      const m = momentsBetween(withDemoMoments(base, s - 1), withDemoMoments(base, s));
      for (const [k, v] of Object.entries(m)) if ((v as unknown[]).length) seen.add(k);
    }
    expect([...seen].sort()).toEqual(['attached', 'commanders', 'countered', 'draws', 'flipped', 'knockouts', 'mills', 'tokens']);
  });
});
