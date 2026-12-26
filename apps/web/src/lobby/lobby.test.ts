import { describe, expect, it } from 'vitest';
import type { ClientCard, FinishedGame, PreconDeck, TableSummary } from '@commandery/shared';
import type { SavedDeck } from '../decks/deckOps';
import { NO_CHOICE, NO_PICK, readFormat, readPick, resolveChoice } from './deckChoice';
import { seatMarks } from './Hall';
import { presenceText } from './Rail';
import { inviteUrl } from './TableRoom';
import { coverCard } from './deckInfo';
import { opponents } from './myGames';
import { movePin, togglePin, usePins } from './pins';
import { deckOfGame, deckStrip, findSavedPrecon } from './quickPlay';
import { seatPositions } from './visuals';

const precon = (id: string): PreconDeck => ({ id, name: id, set: 'X', commanders: [`${id} cmdr`], cards: [] });
const saved = (id: string, updatedAt: number): SavedDeck => ({ id, name: id, format: 'commander', commanders: ['C'], cards: [], updatedAt });

describe('lobby deck choice', () => {
  it('uses a ready-made deck when nothing is saved', () => {
    const d = resolveChoice({ ...NO_CHOICE, kind: null, savedId: null, preconId: null }, [], [precon('a'), precon('b')]);
    expect(d?.kind).toBe('precon');
  });
  it('prefers the chosen saved deck, else the most recently edited one', () => {
    const decks = [saved('old', 1), saved('new', 5)];
    expect(resolveChoice({ ...NO_CHOICE, kind: 'saved', savedId: 'old', preconId: null }, decks, [])?.id).toBe('old');
    expect(resolveChoice({ ...NO_CHOICE, kind: null, savedId: 'gone', preconId: null }, decks, [])?.id).toBe('new');
  });
  it('keeps an explicit precon choice even when saved decks exist', () => {
    const d = resolveChoice({ ...NO_CHOICE, kind: 'precon', savedId: 'new', preconId: 'b' }, [saved('new', 5)], [precon('a'), precon('b')]);
    expect(d).toMatchObject({ kind: 'precon', id: 'b' });
  });
});

describe('a deck for each format', () => {
  const duelReady = (id: string): PreconDeck => ({ ...precon(id), swaps: { 'duel-commander': [] } });
  const duel = (id: string, at: number): SavedDeck => ({ ...saved(id, at), format: 'duel-commander' });
  it('offers only decks of the format, and remembers the choice of each', () => {
    const decks = [saved('c', 1), duel('d1', 2), duel('d2', 3)];
    const st = { ...NO_CHOICE, kind: 'saved' as const, savedId: 'c', duel: { kind: 'saved' as const, savedId: 'd1', preconId: null } };
    expect(resolveChoice(st, decks, [])?.id).toBe('c');
    expect(resolveChoice(st, decks, [], 'duel-commander')?.id).toBe('d1');
    expect(resolveChoice({ ...st, format: 'duel-commander' }, decks, [])?.id).toBe('d1');
    expect(resolveChoice({ ...st, savedId: 'd1' }, decks, [])?.id).toBe('c');
  });
  it('without a Duel deck of your own, takes a ready-made one that can be played there', () => {
    const st = { ...NO_CHOICE, format: 'duel-commander' as const };
    expect(resolveChoice(st, [saved('c', 1)], [precon('a'), duelReady('b')])).toMatchObject({ kind: 'precon', id: 'b' });
    expect(resolveChoice(st, [saved('c', 1)], [precon('a')])).toBeNull();
  });
  it('a deck made for one format is offered in that format only', () => {
    const oath: PreconDeck = { ...precon('o'), format: 'oathbreaker' };
    expect(resolveChoice(NO_CHOICE, [], [oath])).toBeNull();
    expect(resolveChoice({ ...NO_CHOICE, kind: 'precon', preconId: 'o' }, [], [oath, precon('a')])).toMatchObject({ id: 'a' });
    expect(resolveChoice({ ...NO_CHOICE, format: 'oathbreaker' }, [], [precon('a'), oath])).toMatchObject({ id: 'o' });
    expect(resolveChoice({ ...NO_CHOICE, format: 'brawl' }, [], [precon('a'), oath])).toBeNull();
  });
  it('reads stored choices that are older or broken', () => {
    expect(readPick(null)).toEqual(NO_PICK);
    expect(readPick({ kind: 'x', savedId: 3, preconId: 'p' })).toEqual({ kind: null, savedId: null, preconId: 'p' });
    expect([readFormat('duel-commander'), readFormat('modern'), readFormat(null), readFormat('toString')]).toEqual(['duel-commander', 'commander', 'commander', 'commander']);
  });
  it('knows its saved copy of a ready-made deck by its Duel version', () => {
    const p: PreconDeck = { ...precon('a'), cards: [{ name: 'Sol Ring', count: 1 }], swaps: { 'duel-commander': [{ out: 'Sol Ring', in: 'Mind Stone' }] } };
    const own = { ...saved('1', 1), commanders: p.commanders, cards: p.cards }, ownDuel = { ...duel('2', 1), commanders: p.commanders, cards: [{ name: 'Mind Stone', count: 1 }] };
    expect(findSavedPrecon([ownDuel, own], p)?.id).toBe('1');
    expect(findSavedPrecon([own, ownDuel], p, 'duel-commander')?.id).toBe('2');
    expect(findSavedPrecon([own], p, 'duel-commander')).toBeUndefined();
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

describe('pinned decks', () => {
  const names = (xs: { id: string }[]) => xs.map((x) => x.id);
  const ready = ['a', 'b', 'c', 'd'].map(precon);
  const decks = [saved('x', 3), saved('y', 2), saved('z', 1)];
  it('come first, in the order you pinned them, ready-made ones too', () => {
    expect(names(deckStrip(decks, ready, null, 4, ['saved:z', 'precon:d']))).toEqual(['z', 'd', 'x', 'y']);
  });
  it('stay in front of a deck chosen from the full list, which is always shown', () => {
    expect(names(deckStrip(decks, ready, { kind: 'precon', id: 'c' }, 3, ['saved:z']))).toEqual(['z', 'c', 'x']);
    expect(names(deckStrip(decks, ready, { kind: 'saved', id: 'z' }, 2, ['saved:x', 'saved:y']))).toEqual(['x', 'z']);
  });
  it('ignore decks that are gone', () => {
    expect(names(deckStrip(decks, ready, null, 3, ['saved:gone', 'precon:gone']))).toEqual(['x', 'y', 'z']);
  });
  it('toggle, and follow a ready-made deck that gets saved', () => {
    togglePin('precon:a');
    togglePin('saved:x');
    movePin('precon:a', 'saved:new');
    movePin('precon:none', 'saved:other');
    expect(usePins.getState().pins).toEqual(['saved:new', 'saved:x']);
    togglePin('saved:new');
    togglePin('saved:x');
    expect(usePins.getState().pins).toEqual([]);
  });
});

describe('a picture for a deck whose commander is already shown', () => {
  const card = (name: string, cmc: number, types: string[], legendary = false) => ({ name, cmc, types, legendary, image: { scryfallSet: 's', collectorNumber: name } }) as unknown as ClientCard;
  const all = [card('Boss', 9, ['creature'], true), card('Big Spell', 12, ['sorcery']), card('Bear', 7, ['creature']), card('Hero', 4, ['creature'], true), card('Castle', 0, ['land'], true)];
  const deck = { commanders: ['Boss'], cards: ['Boss', 'Big Spell', 'Bear', 'Hero', 'Castle', 'Unknown'].map((name) => ({ name, count: 1 })) };
  const find = (n: string) => all.find((c) => c.name === n);
  it('is its biggest legend, then its biggest creature, never the commander or a land', () => {
    expect(coverCard(deck, find, new Set())).toBe('Hero');
    expect(coverCard(deck, find, new Set(['Hero']))).toBe('Bear');
    expect(coverCard(deck, () => undefined, new Set())).toBeUndefined();
  });
});

describe('your last games', () => {
  const game = (players: Partial<FinishedGame['players'][number]>[]) => ({ players: [{ name: 'Me', you: true }, ...players] }) as FinishedGame;
  it('sums up who you played', () => {
    const bot = (level?: 'easy' | 'hard') => ({ name: 'Bot', bot: true, level });
    expect(opponents(game([bot('hard'), bot('hard')]))).toBe('2 hard bots');
    expect(opponents(game([bot('hard'), bot('easy')]))).toBe('2 bots');
    expect(opponents(game([{ name: 'Maple' }, bot('easy')]))).toBe('Maple, 1 easy bot');
    expect(opponents(game([{ name: 'Maple' }, { name: 'Juno' }]))).toBe('Maple, Juno');
  });
  it('finds the deck you played with', () => {
    const decks = [{ ...saved('1', 1), name: 'Wet Toast' }, { ...saved('2', 2), name: 'Dragons' }, { ...saved('3', 3), name: 'Alone', commanders: ['A'] }];
    expect(deckOfGame(decks, [], 'Dragons', ['C'])).toEqual({ kind: 'saved', id: '2' });
    expect(deckOfGame(decks, [], 'Renamed since', ['A'])).toEqual({ kind: 'saved', id: '3' });
    expect(deckOfGame(decks, [], 'Deleted', ['C'])).toBeNull(); // two others share its commander: do not guess
    expect(deckOfGame([], [precon('p')], 'p', ['p cmdr'])).toEqual({ kind: 'precon', id: 'p' });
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
