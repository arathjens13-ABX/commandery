import { useEffect, useRef, useState } from 'react';
import type { ClientCard } from '@commandery/shared';
import { getCardService } from './service';
import { EMPTY_QUERY, type SearchQuery } from './search';
import { useCardCache } from './store';

export function useCardDb(): { ready: boolean; count: number; source: string; error: string | null } {
  const [st, setSt] = useState({ ready: false, count: 0, source: '', error: null as string | null });
  useEffect(() => {
    let live = true;
    getCardService().ready.then(
      (r) => live && setSt({ ready: true, count: r.count, source: r.source, error: null }),
      (e) => live && setSt({ ready: false, count: 0, source: '', error: String(e?.message ?? e) }),
    );
    return () => {
      live = false;
    };
  }, []);
  return st;
}

/** Debounced paged card search. `loadMore` appends the next page. */
export function useCardSearch(query: Partial<SearchQuery>, pageSize = 60, enabled = true) {
  const [cards, setCards] = useState<ClientCard[]>([]);
  const [total, setTotal] = useState(0);
  const [hints, setHints] = useState<string[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const key = JSON.stringify({ ...EMPTY_QUERY, ...query, offset: 0, limit: pageSize });
  const put = useCardCache((s) => s.put);

  useEffect(() => {
    const my = ++seq.current;
    if (!enabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const t = setTimeout(() => {
      getCardService()
        .search({ ...JSON.parse(key) })
        .then((r) => {
          if (my !== seq.current) return;
          setCards(r.cards);
          setTotal(r.total);
          setHints(r.hints ?? []);
          setSuggestions(r.suggestions ?? []);
          setLoading(false);
          put(r.cards);
        })
        .catch(() => my === seq.current && setLoading(false));
    }, 120);
    return () => clearTimeout(t);
  }, [key, put, enabled]);

  const loadMore = () => {
    const my = ++seq.current;
    setLoading(true);
    getCardService()
      .search({ ...JSON.parse(key), offset: cards.length })
      .then((r) => {
        if (my !== seq.current) return;
        setCards((c) => [...c, ...r.cards]);
        setTotal(r.total);
        setLoading(false);
        put(r.cards);
      })
      .catch(() => setLoading(false));
  };
  return { cards, total, loading, loadMore, hasMore: cards.length < total, hints, suggestions };
}
