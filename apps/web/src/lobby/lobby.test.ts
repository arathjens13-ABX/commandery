import { describe, expect, it } from 'vitest';
import type { PreconDeck, TableSummary } from '@commandery/shared';
import type { SavedDeck } from '../decks/deckOps';
import { resolveChoice } from './deckChoice';
import { seatMarks } from './Hall';
import { presenceText } from './Rail';
import { inviteUrl } from './TableRoom';
import { deckStrip } from './quickPlay';
import { seatPositions } from './visuals';

const precon = (id: string): PreconDeck => ({ id, name: id, set: 'X', commanders: [`${id} cmdr`], cards: [] });
const saved = (id: string, updatedAt: number): SavedDeck => ({ id, name: id, format: 'commander', commanders: ['C'], cards: [], updatedAt });

describe('lobby deck choice', () => {
  it('uses a ready-made deck when nothing is saved', () => {
    const d = resolveChoice({ kind: null, savedId: null, preconId: null }, [], [precon('a'), precon('b')]);
    expect(d?.kind).toBe('precon');
  });
  it('prefers the chosen saved deck, else the most recently edited one', () => {
    const decks = [saved('old', 1), saved('new', 5)];
    expect(resolveChoice({ kind: 'saved', savedId: 'old', preconId: null }, decks, [])?.id).toBe('old');
    expect(resolveChoice({ kind: null, savedId: 'gone', preconId: null }, decks, [])?.id).toBe('new');
  });
  it('keeps an explicit precon choice even when saved decks exist', () => {
    const d = resolveChoice({ kind: 'precon', savedId: 'new', preconId: 'b' }, [saved('new', 5)], [precon('a'), precon('b')]);
    expect(d).toMatchObject({ kind: 'precon', id: 'b' });
  });
});

describe('deck strip', () => {
  const names = (xs: { id: string }[]) => xs.map((x) => x.id);
  const ready = ['a', 'b', 'c', 'd'].map(precon);
  it('lists your latest decks first and tops up with ready-made ones', () => {
    expect(names(deckStrip([saved('old', 1), saved('new', 5)], ready, null, 4))).toEqual(['new', 'old', 'a', 'b']);
  });
  it('keeps its order when you choose a deck that is already on it', () => {
    const decks = [saved('x', 3), saved('y', 2), saved('z', 1)];
    expect(names(deckStrip(decks, ready, { kind: 'saved', id: 'z' }, 4))).toEqual(names(deckStrip(decks, ready, { kind: 'saved', id: 'x' }, 4)));
  });
  it('puts a deck chosen from the full list at the front', () => {
    const decks = [saved('x', 3), saved('y', 2), saved('z', 1)];
    expect(names(deckStrip(decks, ready, { kind: 'saved', id: 'z' }, 2))).toEqual(['z', 'x']);
    expect(names(deckStrip([], ready, { kind: 'precon', id: 'd' }, 3))).toEqual(['d', 'a', 'b']);
  });
  it('does not offer a ready-made deck you already saved', () => {
    const mine = { ...saved('mine', 1), commanders: ['a cmdr'] };
    expect(names(deckStrip([mine], ready, null, 3))).toEqual(['mine', 'b', 'c']);
  });
});

describe('table helpers', () => {
  const t: TableSummary = {
    id: 't1', format: 'commander', host: 'Ann', title: 'x', maxPlayers: 4, bracket: null, rated: false, status: 'open', hasPassword: false, invite: 'abc',
    players: [
      { id: 'u1', name: 'Ann', ready: true, commanders: [] },
      { id: 'b1', name: 'Bot 1', ready: true, commanders: [], bot: true },
      { id: 'u2', name: 'Bo', ready: false, commanders: [] },
    ],
  };
  it('marks seats', () => {
    expect(seatMarks(t, 'Bo')).toEqual(['ready', 'bot', 'you', 'open']);
  });
  it('builds the invite link only when the code is known', () => {
    expect(inviteUrl(t, 'https://play.example')).toBe('https://play.example/join/t1/abc');
    expect(inviteUrl({ ...t, invite: undefined }, 'https://play.example')).toBeNull();
  });
  it('puts the first seat at the bottom centre', () => {
    const [p] = seatPositions(4, 50, 50);
    expect(Math.round(p!.x)).toBe(50);
    expect(Math.round(p!.y)).toBe(100);
  });
});

describe('presenceText', () => {
  it('shows seated idle players as at a table', () => {
    expect(presenceText('idle', true)).toBe('At a table');
    expect(presenceText('idle', false)).toBe('In the lobby');
    expect(presenceText('playing', true)).toBe('Playing');
  });
});
