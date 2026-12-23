// The color a deck gives the Clean theme: one solid, dark enough for white text, per color identity.
import { useEffect } from 'react';
import { create } from 'zustand';
import { getItem, setItem } from './storage';

/** Keys are identities in WUBRG order; '' is colorless. */
export const DECK_COLORS: Record<string, string> = {
  '': '#4d5359',
  W: '#77673f', U: '#23587f', B: '#3f3b44', R: '#b23a1e', G: '#1d6a47',
  WU: '#38688c', WB: '#5e564b', WR: '#a8492a', WG: '#58702f', UB: '#24506e', UR: '#1c6a63', UG: '#126a72', BR: '#8a2b22', BG: '#2c6140', RG: '#8a5814',
  WUB: '#3a566e', WUR: '#96405a', WUG: '#2d6e62', WBR: '#8c2436', WBG: '#4f6236', WRG: '#8a6218', UBR: '#6d2f45', UBG: '#1f5f58', URG: '#1c6d58', BRG: '#7a481c',
};
const MANY = '#9a4a1c';

export function deckColor(identity: readonly string[]): string {
  const key = ['W', 'U', 'B', 'R', 'G'].filter((c) => identity.includes(c)).join('');
  return DECK_COLORS[key] ?? MANY;
}

const KEY = 'commandery.deckColor';

/** `lobby` is the color of the deck picked in the lobby; `page` is set while a page shows another deck (the deck builder). */
export const useDeckTone = create<{ lobby: string; page: string | null }>(() => {
  const saved = getItem(KEY); // the color from last time, so the page does not change color while card data loads
  return { lobby: saved && /^#[0-9a-f]{6}$/.test(saved) ? saved : DECK_COLORS['']!, page: null };
});

export function setLobbyTone(color: string): void {
  setItem(KEY, color);
  useDeckTone.setState({ lobby: color });
}

/** Shows another deck's color for as long as the calling component is on screen. Null = nothing to show yet. */
export function usePageTone(color: string | null): void {
  useEffect(() => {
    useDeckTone.setState({ page: color });
    return () => useDeckTone.setState({ page: null });
  }, [color]);
}

function apply({ lobby, page }: { lobby: string; page: string | null }): void {
  if (typeof document !== 'undefined') document.documentElement.style.setProperty('--deck', page ?? lobby);
}
apply(useDeckTone.getState());
useDeckTone.subscribe(apply);
