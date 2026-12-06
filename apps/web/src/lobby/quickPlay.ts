// Pure helpers for the "Play now" flow: precon search, sensible default, saving a precon as a deck without duplicates.
import type { DeckList, PreconDeck } from '@commandery/shared';
import type { SavedDeck } from '../decks/deckOps';

/** Beginner-friendly precons with high rules-engine coverage (see docs: ~92% of cards fully automated). First one present wins. */
export const PREFERRED_PRECONS = ['cmm-sliver-swarm', 'scd-token-triumph', 'scd-first-flight', 'scd-grave-danger', 'cmm-eldrazi-unbound'];

export function defaultPrecon(precons: PreconDeck[], lastId?: string | null): PreconDeck | null {
  if (!precons.length) return null;
  if (lastId) {
    const last = precons.find((p) => p.id === lastId);
    if (last) return last;
  }
  for (const id of PREFERRED_PRECONS) {
    const p = precons.find((x) => x.id === id);
    if (p) return p;
  }
  return precons[0]!;
}

export function preconLabel(p: PreconDeck): string {
  return `${p.name} (${p.set}${p.year ? ` ${p.year}` : ''}) - ${p.commanders.join(' + ')}`;
}

/** Case-insensitive match over name, set, year and commanders; every word must match. */
export function filterPrecons(precons: PreconDeck[], query: string, limit = 60): PreconDeck[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return precons.slice(0, limit);
  const out: PreconDeck[] = [];
  for (const p of precons) {
    const hay = `${p.name} ${p.set} ${p.year ?? ''} ${p.commanders.join(' ')}`.toLowerCase();
    if (words.every((w) => hay.includes(w))) out.push(p);
    if (out.length >= limit) break;
  }
  return out;
}

const sameCards = (a: DeckList['cards'], b: DeckList['cards']) => a.length === b.length && a.every((c, i) => c.name === b[i]!.name && c.count === b[i]!.count);

/** A saved deck that is exactly this precon (so playing it twice does not create a second copy). */
export function findSavedPrecon(decks: SavedDeck[], p: PreconDeck): SavedDeck | undefined {
  return decks.find((d) => d.commanders.join('|') === p.commanders.join('|') && sameCards(d.cards, p.cards));
}
