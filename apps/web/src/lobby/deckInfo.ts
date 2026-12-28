import { useEffect, useMemo } from 'react';
import { FORMATS, normalizeName, preconToDeck, validateDeck, type ClientCard, type DeckList, type FormatId, type PreconDeck } from '@commandery/shared';
import { cacheLookup, useCardCache } from '../cards/store';
import { deckSize, toDeckList, type SavedDeck } from '../decks/deckOps';
import { useBrackets } from '../lib/data';
import { findSavedPrecon, pinKey, type StripDeck } from './quickPlay';

export interface DeckInfo {
  bracket?: number;
  cover?: string;
}

export function coverCard(deck: Pick<DeckList, 'commanders' | 'cards'>, lookup: (name: string) => ClientCard | undefined, taken: ReadonlySet<string>): string | undefined {
  const rank = (c: ClientCard) => (c.types.includes('creature') || c.types.includes('planeswalker') ? 1000 : 0) + (c.legendary ? 100 : 0) + Math.min(99, c.cmc);
  let best: ClientCard | undefined;
  for (const { name } of deck.cards) {
    const c = lookup(name);
    if (!c?.image || c.types.includes('land') || taken.has(c.name) || deck.commanders.includes(name)) continue;
    if (!best || rank(c) > rank(best) || (rank(c) === rank(best) && c.name < best.name)) best = c;
  }
  return best?.name;
}

interface Entry {
  d: StripDeck;
  key: string;
  list: DeckList;
  /** An untouched ready-made deck */
  stock: boolean;
}

const brackets = new Map<string, number>();

export function useDeckInfo(items: StripDeck[], decks: SavedDeck[], precons: PreconDeck[], format: FormatId, start: boolean): (d: StripDeck) => DeckInfo {
  const rev = useCardCache((s) => s.rev);
  const rules = useBrackets().data;
  const entries = useMemo(
    () =>
      items.flatMap((d): Entry[] => {
        const saved = d.kind === 'saved' ? decks.find((x) => x.id === d.id) : undefined;
        const precon = d.kind === 'precon' ? precons.find((x) => x.id === d.id) : undefined;
        if (saved) return [{ d, key: `${pinKey(d)}:${saved.updatedAt}`, list: toDeckList(saved), stock: precons.some((p) => findSavedPrecon([saved], p, format)) }];
        const list = precon && preconToDeck(precon, format);
        return list ? [{ d, key: `${pinKey(d)}:${format}`, list, stock: true }] : [];
      }),
    [items, decks, precons, format],
  );
  useEffect(() => {
    if (start) void useCardCache.getState().ensureNames(entries.flatMap((e) => [...e.list.commanders, ...e.list.cards.map((c) => c.name)]));
  }, [entries, start]);
  const info = useMemo(() => {
    const out = new Map<string, DeckInfo>();
    const { byName, missing } = useCardCache.getState();
    const lookup = cacheLookup();
    const loaded = (e: Entry) => [...e.list.commanders, ...e.list.cards.map((c) => c.name)].every((n) => byName[normalizeName(n)] || missing[normalizeName(n)]);
    for (const e of entries) {
      if (FORMATS[e.list.format].brackets && !brackets.has(e.key) && rules && deckSize(e.list) >= 20 && loaded(e)) brackets.set(e.key, validateDeck(e.list, lookup, rules).bracket.bracket);
      out.set(pinKey(e.d), { bracket: brackets.get(e.key) });
    }
    const taken = new Set<string>();
    for (const e of [...entries].sort((a, b) => Number(b.stock) - Number(a.stock) || (a.d.id < b.d.id ? -1 : 1))) {
      const face = e.d.commanders[0];
      if (!face) continue;
      if (!taken.has(face)) {
        taken.add(face);
        continue;
      }
      const cover = loaded(e) ? coverCard(e.list, lookup, taken) : undefined;
      if (!cover) continue;
      taken.add(cover);
      out.get(pinKey(e.d))!.cover = cover;
    }
    return out;
  }, [entries, rules, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  return (d) => info.get(pinKey(d)) ?? {};
}
