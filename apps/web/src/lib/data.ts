// Lazy JSON loaders for /data/*.json served by the server (cached for the session).
import { useEffect, useState } from 'react';
import type { BracketData, ClientToken, FormatBanlists, PreconDeck } from '@commandery/shared';

const cache = new Map<string, Promise<unknown>>();

export function loadData<T>(file: string): Promise<T> {
  let p = cache.get(file);
  if (!p) {
    p = fetch(`/data/${file}`).then(async (r) => {
      if (!r.ok) throw new Error(`${file}: ${r.status}`);
      return JSON.parse(await r.text()); // rejects on SPA-fallback html
    });
    p.catch(() => cache.delete(file));
    cache.set(file, p);
  }
  return p as Promise<T>;
}

export function useData<T>(file: string): { data: T | null; error: string | null } {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  useEffect(() => {
    let live = true;
    loadData<T>(file).then(
      (data) => live && setState({ data, error: null }),
      (e) => live && setState({ data: null, error: String(e?.message ?? e) }),
    );
    return () => {
      live = false;
    };
  }, [file]);
  return state;
}

export const usePrecons = () => useData<PreconDeck[]>('precons.json');
export const useBrackets = () => useData<BracketData>('brackets.json');
export const useBanlists = () => useData<FormatBanlists>('formats.json');
export const useTokens = () => useData<ClientToken[]>('tokens.client.json');

export const EMPTY_BRACKETS: BracketData = { gameChangers: [], massLandDenial: [], extraTurns: [], chainedExtraTurns: [], combos: [] };
