import { create } from 'zustand';
import { normalizeName, type ClientCard } from '@commandery/shared';
import { getCardService } from './service';

interface CardCacheState {
  byId: Record<string, ClientCard>;
  byName: Record<string, string>; // normalized name -> id
  missing: Record<string, true>; // names looked up and not found
  rev: number;
  ensureNames(names: string[]): Promise<void>;
  ensureIds(ids: string[], tries?: number): Promise<void>;
  put(cards: ClientCard[]): void;
}

export const useCardCache = create<CardCacheState>((set, get) => ({
  byId: {},
  byName: {},
  missing: {},
  rev: 0,
  put(cards) {
    if (!cards.length) return;
    const byId = { ...get().byId };
    const byName = { ...get().byName };
    for (const c of cards) {
      byId[c.id] = c;
      byName[normalizeName(c.name)] = c.id;
      for (const f of c.faces) if (!byName[normalizeName(f.name)]) byName[normalizeName(f.name)] = c.id;
    }
    set({ byId, byName, rev: get().rev + 1 });
  },
  async ensureNames(names) {
    const st = get();
    const need = [...new Set(names)].filter((n) => !st.byName[normalizeName(n)] && !st.missing[normalizeName(n)]);
    if (!need.length) return;
    try {
      const res = await getCardService().byNames(need);
      const found: ClientCard[] = [];
      const missing = { ...get().missing };
      res.forEach((c, i) => {
        if (c) found.push(c);
        else missing[normalizeName(need[i]!)] = true;
      });
      set({ missing });
      get().put(found);
    } catch {
      /* worker not ready */
    }
  },
  async ensureIds(ids, tries = 0) {
    const st = get();
    const need = [...new Set(ids)].filter((i) => i && !st.byId[i]);
    if (!need.length) return;
    try {
      const res = await getCardService().byIds(need);
      get().put(res.filter((c): c is ClientCard => !!c));
    } catch {
      // the card list was not ready: a card must not stay without art because of it
      if (tries < 5) setTimeout(() => void get().ensureIds(need, tries + 1), 2000 * (tries + 1));
    }
  },
}));

/** Synchronous name lookup over the cache (feed to shared validateDeck after ensureNames). */
export function cacheLookup(): (name: string) => ClientCard | undefined {
  const s = useCardCache.getState();
  return (name: string) => {
    const id = s.byName[normalizeName(name)] ?? s.byName[normalizeName(name.split('//')[0] ?? name)];
    return id ? s.byId[id] : undefined;
  };
}
