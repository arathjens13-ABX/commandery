import { create } from 'zustand';
import type { DeckList, FormatId } from '@commandery/shared';
import { loadJSON, saveJSON } from '../lib/storage';
import { uid } from '../lib/util';
import { addCard, autoNameAfterCommander, defaultDeckName, removeCard, removeCommander, sanitizeDeckName, setCardCount, setCommander, uniqueDeckName, type ImportedDeck, type SavedDeck } from './deckOps';

const KEY = 'commandery.decks.v1';
const CUR_KEY = 'commandery.currentDeck';

interface DeckState {
  decks: SavedDeck[];
  currentId: string | null;
  create(name?: string, format?: FormatId): string;
  createFrom(list: ImportedDeck): string;
  duplicate(id: string): string | null;
  remove(id: string): void;
  rename(id: string, name: string): void;
  select(id: string | null): void;
  replace(id: string, list: ImportedDeck): void;
  /** metadata only: does not change "last edited" */
  setCheck(id: string, check: SavedDeck['check']): void;
  setFolder(id: string, folder: string): void;
  setCompanion(id: string, name: string | null): void;
  dismissSkipped(id: string, name: string): void;
  /** merge decks from a backup file (new ids, unique names) */
  restore(list: unknown): number;
  addCard(id: string, name: string, count?: number, maxCopies?: number): void;
  removeCard(id: string, name: string, count?: number): void;
  setCount(id: string, name: string, count: number): void;
  setCommander(id: string, name: string, canPair: (a: string, b: string) => boolean): void;
  removeCommander(id: string, name: string): void;
}

function save(decks: SavedDeck[], currentId: string | null) {
  saveJSON(KEY, decks);
  saveJSON(CUR_KEY, currentId);
}

export const useDecks = create<DeckState>((set, get) => {
  const decks = loadJSON<SavedDeck[]>(KEY, []);
  const savedCur = loadJSON<string | null>(CUR_KEY, null);
  const currentId = savedCur && decks.some((d) => d.id === savedCur) ? savedCur : (decks[0]?.id ?? null);

  const update = (id: string, f: (d: SavedDeck) => SavedDeck) => {
    const decks = get().decks.map((d) => {
      if (d.id !== id) return d;
      const n = f(d);
      return n === d ? d : { ...n, updatedAt: Date.now() };
    });
    set({ decks });
    save(decks, get().currentId);
  };
  const names = () => get().decks.map((d) => d.name);
  const quiet = (id: string, f: (d: SavedDeck) => SavedDeck) => {
    const decks = get().decks.map((d) => (d.id === id ? f(d) : d));
    set({ decks });
    save(decks, get().currentId);
  };
  const push = (d: SavedDeck) => {
    const decks = [d, ...get().decks];
    set({ decks, currentId: d.id });
    save(decks, d.id);
    return d.id;
  };

  return {
    decks,
    currentId,
    create(name = 'New deck', format = 'commander') {
      return push({ id: uid(), name: uniqueDeckName(names(), name), format, commanders: [], cards: [], updatedAt: Date.now() });
    },
    createFrom(list) {
      return push({
        id: uid(),
        name: uniqueDeckName(names(), defaultDeckName(list)),
        format: list.format ?? 'commander',
        commanders: [...list.commanders],
        cards: list.cards.map((c) => ({ ...c })),
        updatedAt: Date.now(),
        ...(list.categories && Object.keys(list.categories).length ? { categories: { ...list.categories } } : {}),
        ...(list.source ? { source: list.source } : {}),
        ...(list.check ? { check: list.check } : {}),
        ...(list.folder ? { folder: list.folder } : {}),
        ...(list.skipped?.length ? { skipped: list.skipped.map((s) => ({ ...s })) } : {}),
        ...(list.companion ? { companion: list.companion } : {}),
      });
    },
    duplicate(id) {
      const d = get().decks.find((x) => x.id === id);
      if (!d) return null;
      return push({ ...d, id: uid(), name: uniqueDeckName(names(), d.name + ' copy'), commanders: [...d.commanders], cards: d.cards.map((c) => ({ ...c })), updatedAt: Date.now() });
    },
    remove(id) {
      const decks = get().decks.filter((d) => d.id !== id);
      const currentId = get().currentId === id ? (decks[0]?.id ?? null) : get().currentId;
      set({ decks, currentId });
      save(decks, currentId);
    },
    rename(id, name) {
      update(id, (d) => ({ ...d, name: sanitizeDeckName(name) }));
    },
    select(id) {
      set({ currentId: id });
      save(get().decks, id);
    },
    replace(id, list) {
      update(id, (d) => ({
        ...d,
        name: sanitizeDeckName(list.name),
        commanders: [...list.commanders],
        cards: list.cards.map((c) => ({ ...c })),
        categories: list.categories && Object.keys(list.categories).length ? { ...list.categories } : undefined,
        source: list.source ?? d.source,
        check: list.check ?? undefined,
        skipped: list.skipped?.length ? list.skipped.map((s) => ({ ...s })) : undefined,
        companion: list.companion,
      }));
    },
    setCheck(id, check) {
      const cur = get().decks.find((d) => d.id === id)?.check;
      if (cur && check && cur.ok === check.ok && cur.errors === check.errors) return;
      quiet(id, (d) => ({ ...d, check }));
    },
    restore(list) {
      if (!Array.isArray(list)) return 0;
      let n = 0;
      const decks = [...get().decks];
      for (const raw of list) {
        const r = raw as Partial<SavedDeck> | null;
        if (!r || typeof r.name !== 'string' || !Array.isArray(r.commanders) || !Array.isArray(r.cards)) continue;
        const cards = r.cards.filter((c) => c && typeof c.name === 'string' && Number.isFinite(c.count) && c.count > 0).map((c) => ({ name: String(c.name).slice(0, 200), count: Math.min(999, Math.trunc(c.count)) }));
        decks.unshift({
          id: uid(),
          name: uniqueDeckName(decks.map((x) => x.name), r.name),
          format: r.format === 'duel-commander' ? 'duel-commander' : 'commander',
          commanders: r.commanders.filter((c): c is string => typeof c === 'string').slice(0, 2),
          cards,
          updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : Date.now(),
          ...(r.categories && typeof r.categories === 'object' ? { categories: r.categories } : {}),
          ...(typeof r.folder === 'string' ? { folder: r.folder } : {}),
          ...(typeof r.companion === 'string' && r.companion ? { companion: r.companion.slice(0, 200) } : {}),
        });
        n++;
      }
      if (n) {
        set({ decks });
        save(decks, get().currentId);
      }
      return n;
    },
    setFolder(id, folder) {
      quiet(id, (d) => ({ ...d, folder: folder.trim() || undefined }));
    },
    setCompanion(id, name) {
      quiet(id, (d) => ({ ...d, companion: name || undefined }));
    },
    dismissSkipped(id, name) {
      quiet(id, (d) => ({ ...d, skipped: (d.skipped ?? []).filter((s) => s.name !== name) }));
    },
    addCard(id, name, count = 1, maxCopies = 1) {
      update(id, (d) => addCard(d, name, count, maxCopies));
    },
    removeCard(id, name, count = 1) {
      update(id, (d) => removeCard(d, name, count));
    },
    setCount(id, name, count) {
      update(id, (d) => setCardCount(d, name, count));
    },
    setCommander(id, name, canPair) {
      update(id, (d) => {
        const n = setCommander(d, name, canPair);
        if (n === d) return d;
        return { ...n, name: autoNameAfterCommander(d, n, get().decks.filter((x) => x.id !== id).map((x) => x.name)) };
      });
    },
    removeCommander(id, name) {
      update(id, (d) => {
        const n = removeCommander(d, name);
        if (n === d) return d;
        return { ...n, name: autoNameAfterCommander(d, n, get().decks.filter((x) => x.id !== id).map((x) => x.name)) };
      });
    },
  };
});

export function currentDeck(): SavedDeck | null {
  const s = useDecks.getState();
  return s.decks.find((d) => d.id === s.currentId) ?? null;
}
