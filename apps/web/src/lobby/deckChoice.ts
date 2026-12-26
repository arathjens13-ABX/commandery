// The one deck the lobby plays with. Everything on the lobby page (practice, queue, host, join, challenges,
// the table room) reads it from here, so the deck is chosen in exactly one place.
// A choice is either a saved deck or a ready-made precon; a precon is saved to the user's decks the first time it is played.
// Every format keeps its own choice: a deck belongs to one format, so switching formats switches decks.
import { useMemo } from 'react';
import { create } from 'zustand';
import { FORMATS, preconToDeck, type DeckList, type FormatId, type PreconDeck } from '@commandery/shared';
import { toDeckList, type SavedDeck } from '../decks/deckOps';
import { useDecks } from '../decks/deckStore';
import { usePrecons } from '../lib/data';
import { getItem, loadJSON, removeItem, saveJSON, setItem } from '../lib/storage';
import { useLobby } from '../net/stores';
import { LOBBY_DECK_KEY } from './playActions';
import { movePin } from './pins';
import { defaultPrecon, findSavedPrecon, pinKey } from './quickPlay';

export const PICK_KIND_KEY = 'commandery.lobbyPickKind';
export const PRECON_KEY = 'commandery.playNowPrecon';
const FORMAT_KEY = 'commandery.lobbyFormat';
/** Where the pick of each format besides Commander is kept: its name in the choice, and its key in storage. */
const PICKS = [
  { format: 'duel-commander', field: 'duel', key: 'commandery.lobbyDuelPick' },
  { format: 'brawl', field: 'brawl', key: 'commandery.lobbyBrawlPick' },
  { format: 'oathbreaker', field: 'oathbreaker', key: 'commandery.lobbyOathbreakerPick' },
] as const satisfies { format: FormatId; field: string; key: string }[];
type PickField = (typeof PICKS)[number]['field'];
export const PICK_FIELDS: readonly PickField[] = PICKS.map((p) => p.field);
const fieldOf = (format: FormatId): PickField | undefined => PICKS.find((p) => p.format === format)?.field;

type Kind = 'saved' | 'precon';
export interface DeckPick {
  kind: Kind | null;
  savedId: string | null;
  preconId: string | null;
}
/** The pick for Commander, and beside it the format the lobby is set to and the picks for the other formats. */
export interface ChoiceState extends DeckPick, Record<PickField, DeckPick> {
  format: FormatId;
}

export const NO_PICK: DeckPick = { kind: null, savedId: null, preconId: null };
export const NO_CHOICE: ChoiceState = { ...NO_PICK, format: 'commander', duel: NO_PICK, brawl: NO_PICK, oathbreaker: NO_PICK };

/** The same change to every pick. */
export const mapPicks = (c: ChoiceState, f: (p: DeckPick) => DeckPick): ChoiceState => ({
  ...f({ kind: c.kind, savedId: c.savedId, preconId: c.preconId }), format: c.format, duel: f(c.duel), brawl: f(c.brawl), oathbreaker: f(c.oathbreaker),
});

/** A pick from storage or from the account, whatever it holds. */
export function readPick(raw: unknown): DeckPick {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof DeckPick, unknown>>;
  const id = (v: unknown) => (typeof v === 'string' ? v : null);
  return { kind: p.kind === 'saved' || p.kind === 'precon' ? p.kind : null, savedId: id(p.savedId), preconId: id(p.preconId) };
}
export const readFormat = (v: unknown): FormatId => (typeof v === 'string' && Object.hasOwn(FORMATS, v) && FORMATS[v as FormatId].enabled ? (v as FormatId) : 'commander');

const stored = (): ChoiceState => ({
  ...readPick({ kind: getItem(PICK_KIND_KEY), savedId: getItem(LOBBY_DECK_KEY), preconId: getItem(PRECON_KEY) }),
  format: readFormat(getItem(FORMAT_KEY)),
  ...(Object.fromEntries(PICKS.map(({ field, key }) => [field, readPick(loadJSON<unknown>(key, null))])) as Record<PickField, DeckPick>),
});

export const useDeckChoice = create<ChoiceState>(stored);

/** The whole choice at once, e.g. from the account. */
export function setDeckChoice(c: ChoiceState): void {
  const put = (k: string, v: string | null) => (v === null ? removeItem(k) : setItem(k, v));
  put(PICK_KIND_KEY, c.kind);
  put(LOBBY_DECK_KEY, c.savedId);
  put(PRECON_KEY, c.preconId);
  put(FORMAT_KEY, c.format === 'commander' ? null : c.format);
  for (const { field, key } of PICKS) {
    if (c[field].kind) saveJSON(key, c[field]);
    else removeItem(key);
  }
  useDeckChoice.setState(c);
}

const pickOf = (st: ChoiceState, format: FormatId): DeckPick => {
  const field = fieldOf(format);
  return field ? st[field] : { kind: st.kind, savedId: st.savedId, preconId: st.preconId };
};

function pick(format: FormatId, p: Partial<DeckPick>): void {
  const st = useDeckChoice.getState();
  const next = { ...pickOf(st, format), ...p };
  const field = fieldOf(format);
  setDeckChoice(field ? { ...st, format, [field]: next } : { ...st, ...next, format });
}

export const chooseFormat = (format: FormatId): void => pick(format, {});

/** Play this saved deck, in the format it is made for. */
export const chooseSaved = (id: string): void => pick(useDecks.getState().decks.find((d) => d.id === id)?.format ?? 'commander', { kind: 'saved', savedId: id });

export const choosePrecon = (id: string, format: FormatId = 'commander'): void => pick(format, { kind: 'precon', preconId: id });

/** Re-read storage: another tab may have picked a deck while the lobby was not mounted. */
export function syncDeckChoice(): void {
  useDeckChoice.setState(stored());
}

export interface LobbyDeck {
  kind: Kind;
  id: string;
  name: string;
  commanders: string[];
  saved?: SavedDeck;
  precon?: PreconDeck;
}

const inFormat = (decks: SavedDeck[], format: FormatId) => decks.filter((d) => d.format === format);
/** The ready-made decks that can be played in a format. */
const playable = (precons: PreconDeck[], format: FormatId) => precons.filter((p) => preconToDeck(p, format));

/** Pure resolution of the stored choice, so it can be tested without React. */
export function resolveChoice(st: ChoiceState, allDecks: SavedDeck[], allPrecons: PreconDeck[], format: FormatId = st.format): LobbyDeck | null {
  const decks = inFormat(allDecks, format), precons = playable(allPrecons, format), want = pickOf(st, format);
  const recent = [...decks].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const saved = decks.find((d) => d.id === want.savedId) ?? recent;
  const precon = precons.length ? defaultPrecon(precons, want.preconId) : null;
  const usePrecon = (want.kind === 'precon' || !saved) && precon;
  if (usePrecon) return { kind: 'precon', id: precon.id, name: precon.name, commanders: precon.commanders, precon };
  if (saved) return { kind: 'saved', id: saved.id, name: saved.name, commanders: saved.commanders, saved };
  return null;
}

/** The deck chosen right now, for code that runs after a choice was made in the same click. */
export const currentLobbyDeck = (precons: PreconDeck[], format?: FormatId): LobbyDeck | null => resolveChoice(useDeckChoice.getState(), useDecks.getState().decks, precons, format);

/** Turn the current choice into a deck list, saving a precon to the user's decks (once) so it can be edited later. */
export function takeDeck(d: LobbyDeck | null, format: FormatId): DeckList | null {
  if (!d) return null;
  if (d.saved) return toDeckList(d.saved);
  const p = d.precon!;
  const list = preconToDeck(p, format);
  if (!list) return null;
  const store = useDecks.getState();
  const existing = findSavedPrecon(store.decks, p, format);
  const id = existing?.id ?? store.createFrom({ ...list, name: p.format ? list.name : versionName(list.name, format), check: { ok: true, errors: 0, at: Date.now() } });
  chooseSaved(id); // from here on it is your copy, so the ready-made one is not listed beside it
  movePin(pinKey({ kind: 'precon', id: p.id }), pinKey({ kind: 'saved', id }));
  const saved = useDecks.getState().decks.find((x) => x.id === id);
  return saved ? toDeckList(saved) : list;
}

/** What the copy of a Commander deck for another format is called. */
export const versionName = (name: string, format: FormatId): string => (format === 'commander' ? name : `${name} (${format === 'duel-commander' ? 'Duel' : FORMATS[format].name})`);

export interface LobbyDecks {
  format: FormatId;
  deck: LobbyDeck | null;
  /** Your decks of this format. */
  decks: SavedDeck[];
  /** Ready-made decks that can be played in this format. */
  precons: PreconDeck[];
  preconsError: string | null;
  take(): DeckList | null;
}

/** The deck you play with in `format`; without one, in the format of the table you sit at or the queue you are in, else the one picked in the lobby. */
export function useLobbyDeck(format?: FormatId): LobbyDecks {
  const st = useDeckChoice();
  const here = useLobby((s) => (s.myTable?.status === 'open' ? s.myTable.format : s.queue.queued ? s.queue.format : undefined));
  const fmt = format ?? here ?? st.format;
  const all = useDecks((s) => s.decks);
  const pre = usePrecons();
  const decks = useMemo(() => inFormat(all, fmt), [all, fmt]);
  const precons = useMemo(() => playable(pre.data ?? [], fmt), [pre.data, fmt]);
  const deck = useMemo(() => resolveChoice(st, all, pre.data ?? [], fmt), [st, all, pre.data, fmt]);
  return { format: fmt, deck, decks, precons, preconsError: pre.error, take: () => takeDeck(deck, fmt) };
}
