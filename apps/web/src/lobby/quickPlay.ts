// Pure helpers for the "Play now" flow: precon search, sensible default, saving a precon as a deck without duplicates.
import { preconToDeck, type DeckList, type FormatId, type PreconDeck } from '@commandery/shared';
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
export function findSavedPrecon(decks: SavedDeck[], p: PreconDeck, format: FormatId = 'commander'): SavedDeck | undefined {
  const mine = decks.filter((d) => d.format === format && d.commanders.join('|') === p.commanders.join('|'));
  const list = mine.length ? preconToDeck(p, format) : null;
  return list ? mine.find((d) => sameCards(d.cards, list.cards)) : undefined;
}

export interface StripDeck {
  kind: 'saved' | 'precon';
  id: string;
  name: string;
  commanders: string[];
}

export const pinKey = (d: Pick<StripDeck, 'kind' | 'id'>): string => `${d.kind}:${d.id}`;

/** Decks offered for one-click switching (all of one format): the ones you pinned, your latest decks, then ready-made ones. The current deck is always among them, and choosing one of them does not reorder the rest. */
export function deckStrip(decks: SavedDeck[], precons: PreconDeck[], current: Pick<StripDeck, 'kind' | 'id'> | null, max = 6, pins: string[] = [], format: FormatId = 'commander'): StripDeck[] {
  const saved: StripDeck[] = [...decks].sort((a, b) => b.updatedAt - a.updatedAt).map((d) => ({ kind: 'saved', id: d.id, name: d.name, commanders: d.commanders }));
  const pinnedPrecons = precons.filter((p) => pins.includes(`precon:${p.id}`));
  const first = [...pinnedPrecons, ...PREFERRED_PRECONS.filter((id) => !pins.includes(`precon:${id}`)).flatMap((id) => precons.filter((p) => p.id === id))];
  const ready: StripDeck[] = [...first, ...precons.filter((p) => !first.includes(p))]
    .slice(0, max + decks.length + pinnedPrecons.length)
    .filter((p) => !findSavedPrecon(decks, p, format))
    .map((p) => ({ kind: 'precon', id: p.id, name: p.name, commanders: p.commanders }));
  const all = [...saved, ...ready];
  const pinned = pins.flatMap((k) => all.filter((d) => pinKey(d) === k));
  const out = [...pinned, ...all.filter((d) => !pinned.includes(d))].slice(0, max);
  const isCurrent = (d: StripDeck) => d.kind === current?.kind && d.id === current.id;
  if (!current || out.some(isCurrent)) return out;
  const precon = current.kind === 'precon' ? precons.find((p) => p.id === current.id) : undefined;
  const cur = saved.find(isCurrent) ?? (precon && { kind: 'precon' as const, id: precon.id, name: precon.name, commanders: precon.commanders });
  if (!cur) return out;
  const at = Math.min(pinned.length, max - 1);
  return [...out.slice(0, at), cur, ...out.slice(at, max - 1)];
}

/** The deck a finished game was played with, if you still have it: the same name and commander, or the only one with that commander. */
export function deckOfGame(decks: SavedDeck[], precons: PreconDeck[], name: string | undefined, commanders: string[]): Pick<StripDeck, 'kind' | 'id'> | null {
  const same = (d: { commanders: string[] }) => d.commanders.join('|') === commanders.join('|');
  const mine = decks.filter(same);
  const saved = mine.find((d) => d.name === name);
  if (saved) return { kind: 'saved', id: saved.id };
  const precon = precons.find((p) => same(p) && p.name === name);
  if (precon) return { kind: 'precon', id: precon.id };
  return mine.length === 1 ? { kind: 'saved', id: mine[0]!.id } : null;
}
