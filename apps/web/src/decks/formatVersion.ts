// "Make a Duel version" and "Make a Brawl version": a copy of a Commander deck for another format, with the cards that may not be played there exchanged.
import { FORMATS, STAND_IN_NAMES, legalVersion, type CardSwap, type DeckList, type FormatId } from '@commandery/shared';
import { cacheLookup, useCardCache } from '../cards/store';
import { versionName } from '../lobby/deckChoice';
import { useToasts } from '../net/stores';
import type { SavedDeck } from './deckOps';
import { useDecks } from './deckStore';

/** The formats a Commander deck can be copied to: the ones with 100 cards and a commander. */
export const VERSION_FORMATS = ['duel-commander', 'brawl'] as const satisfies FormatId[];
export const hasVersion = (format: FormatId): boolean => (VERSION_FORMATS as readonly FormatId[]).includes(format);

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** "Sol Ring became Mind Stone, and 3 more cards changed." */
export function swapText(swaps: CardSwap[], max = 3): string {
  if (!swaps.length) return 'No card had to change.';
  const shown = list(swaps.slice(0, max).map((s) => `${s.out} became ${s.in}`));
  const more = swaps.length - max;
  return more > 0 ? `${shown}, and ${more} more card${more === 1 ? '' : 's'} changed.` : `${shown}.`;
}

async function convert(deck: DeckList, format: DeckList['format']): Promise<ReturnType<typeof legalVersion>> {
  const names = [...deck.commanders, ...deck.cards.map((c) => c.name)];
  await useCardCache.getState().ensureNames([...names, ...STAND_IN_NAMES]);
  const lookup = cacheLookup();
  if (!lookup(STAND_IN_NAMES[0]!)) throw new Error('The card list could not be loaded, so the deck was not changed. Check your connection and try again.');
  return legalVersion(deck, format, lookup);
}

/** The deck's copy for `format`, made now unless you have the same one already. Returns its id; says what changed, or why it cannot be. */
export async function makeVersion(deck: SavedDeck, format: FormatId): Promise<string | null> {
  const { push } = useToasts.getState();
  try {
    const { deck: copy, swaps, left } = await convert(deck, format);
    if (left.length) {
      push(`${list(left)} cannot lead a ${FORMATS[format].name} deck: ${format === 'brawl' ? 'banned there, or not on MTG Arena' : 'banned as a commander there'}. Pick another deck.`, 'error');
      return null;
    }
    const store = useDecks.getState();
    const key = (d: DeckList) => JSON.stringify([d.commanders, d.cards]);
    const same = store.decks.find((d) => d.format === format && key(d) === key(copy));
    if (same) return same.id;
    const id = store.createFrom({ ...copy, name: versionName(deck.name, format) });
    push(`Made "${useDecks.getState().decks.find((d) => d.id === id)!.name}". ${swapText(swaps)}`, 'info');
    return id;
  } catch (e) {
    push(String((e as Error).message ?? e), 'error');
    return null;
  }
}

/** Exchange the cards of this deck that are not legal in its own format. */
export async function swapBanned(deck: SavedDeck): Promise<void> {
  const { push } = useToasts.getState();
  try {
    const { swaps, left } = await convert(deck, deck.format);
    const now = useDecks.getState().decks.find((d) => d.id === deck.id);
    if (!now) return;
    if (swaps.length) useDecks.getState().swapCards(deck.id, swaps);
    push([swaps.length ? swapText(swaps) : '', left.length ? `${list(left)} cannot lead a ${FORMATS[deck.format].name} deck.` : ''].filter(Boolean).join(' ') || swapText([]), left.length ? 'error' : 'info');
  } catch (e) {
    push(String((e as Error).message ?? e), 'error');
  }
}
