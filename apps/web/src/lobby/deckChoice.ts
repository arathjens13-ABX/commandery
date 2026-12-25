// The one deck the lobby plays with. Everything on the lobby page (practice, queue, host, join, challenges,
// the table room) reads it from here, so the deck is chosen in exactly one place.
// A choice is either a saved deck or a ready-made precon; a precon is saved to the user's decks the first time it is played.
import { useMemo } from 'react';
import { create } from 'zustand';
import type { DeckList, PreconDeck } from '@commandery/shared';
import { toDeckList, type SavedDeck } from '../decks/deckOps';
import { useDecks } from '../decks/deckStore';
import { preconToDeck } from '../decks/ImportExport';
import { usePrecons } from '../lib/data';
import { getItem, removeItem, setItem } from '../lib/storage';
import { LOBBY_DECK_KEY } from './playActions';
import { movePin } from './pins';
import { defaultPrecon, findSavedPrecon, pinKey } from './quickPlay';

export const PICK_KIND_KEY = 'commandery.lobbyPickKind';
export const PRECON_KEY = 'commandery.playNowPrecon';

type Kind = 'saved' | 'precon';
export interface ChoiceState {
  kind: Kind | null;
  savedId: string | null;
  preconId: string | null;
}

export const useDeckChoice = create<ChoiceState>(() => ({
  kind: (getItem(PICK_KIND_KEY) as Kind | null) ?? null,
  savedId: getItem(LOBBY_DECK_KEY),
  preconId: getItem(PRECON_KEY),
}));

export function chooseSaved(id: string): void {
  setItem(LOBBY_DECK_KEY, id);
  setItem(PICK_KIND_KEY, 'saved');
  useDeckChoice.setState({ kind: 'saved', savedId: id });
}

export function choosePrecon(id: string): void {
  setItem(PRECON_KEY, id);
  setItem(PICK_KIND_KEY, 'precon');
  useDeckChoice.setState({ kind: 'precon', preconId: id });
}

/** The whole choice at once, from the account. */
export function setDeckChoice(c: ChoiceState): void {
  const put = (k: string, v: string | null) => (v === null ? removeItem(k) : setItem(k, v));
  put(PICK_KIND_KEY, c.kind);
  put(LOBBY_DECK_KEY, c.savedId);
  put(PRECON_KEY, c.preconId);
  useDeckChoice.setState(c);
}

/** Re-read storage: another page (Play this deck) may have picked a deck while the lobby was not mounted. */
export function syncDeckChoice(): void {
  useDeckChoice.setState({ kind: (getItem(PICK_KIND_KEY) as Kind | null) ?? null, savedId: getItem(LOBBY_DECK_KEY), preconId: getItem(PRECON_KEY) });
}

export interface LobbyDeck {
  kind: Kind;
  id: string;
  name: string;
  commanders: string[];
  saved?: SavedDeck;
  precon?: PreconDeck;
}

/** Pure resolution of the stored choice, so it can be tested without React. */
export function resolveChoice(st: ChoiceState, decks: SavedDeck[], precons: PreconDeck[]): LobbyDeck | null {
  const recent = [...decks].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const saved = decks.find((d) => d.id === st.savedId) ?? recent;
  const precon = precons.length ? defaultPrecon(precons, st.preconId) : null;
  const usePrecon = (st.kind === 'precon' || !saved) && precon;
  if (usePrecon) return { kind: 'precon', id: precon.id, name: precon.name, commanders: precon.commanders, precon };
  if (saved) return { kind: 'saved', id: saved.id, name: saved.name, commanders: saved.commanders, saved };
  return null;
}

/** The deck chosen right now, for code that runs after a choice was made in the same click. */
export const currentLobbyDeck = (precons: PreconDeck[]): LobbyDeck | null => resolveChoice(useDeckChoice.getState(), useDecks.getState().decks, precons);

/** Turn the current choice into a deck list, saving a precon to the user's decks (once) so it can be edited later. */
export function takeDeck(d: LobbyDeck | null): DeckList | null {
  if (!d) return null;
  if (d.saved) return toDeckList(d.saved);
  const p = d.precon!;
  const store = useDecks.getState();
  const existing = findSavedPrecon(store.decks, p);
  const id = existing?.id ?? store.createFrom({ ...preconToDeck(p), check: { ok: true, errors: 0, at: Date.now() } });
  chooseSaved(id); // from here on it is your copy, so the ready-made one is not listed beside it
  movePin(pinKey({ kind: 'precon', id: p.id }), pinKey({ kind: 'saved', id }));
  const saved = useDecks.getState().decks.find((x) => x.id === id);
  return saved ? toDeckList(saved) : preconToDeck(p);
}

export function useLobbyDeck(): { deck: LobbyDeck | null; decks: SavedDeck[]; precons: PreconDeck[]; preconsError: string | null; take(): DeckList | null } {
  const st = useDeckChoice();
  const decks = useDecks((s) => s.decks);
  const pre = usePrecons();
  const precons = pre.data ?? [];
  const deck = useMemo(() => resolveChoice(st, decks, precons), [st, decks, precons]);
  return { deck, decks, precons, preconsError: pre.error, take: () => takeDeck(deck) };
}
