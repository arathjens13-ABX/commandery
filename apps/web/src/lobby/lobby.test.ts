import { describe, expect, it } from 'vitest';
import type { PreconDeck, TableSummary } from '@commandery/shared';
import type { SavedDeck } from '../decks/deckOps';
import { resolveChoice } from './deckChoice';
import { seatMarks } from './Hall';
import { presenceText } from './Rail';
import { inviteUrl } from './TableRoom';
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
