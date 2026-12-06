// Keyboard navigation over a list of search results (roving highlight, aria-activedescendant).
export interface NavState {
  /** index of the highlighted row, -1 = none (Enter then acts on the first row) */
  active: number;
}
export type NavKey = 'ArrowDown' | 'ArrowUp' | 'Home' | 'End' | 'PageDown' | 'PageUp' | 'Escape';

export const NAV_INITIAL: NavState = { active: -1 };

export function navReduce(s: NavState, key: NavKey | 'reset', count: number): NavState {
  if (count <= 0) return NAV_INITIAL;
  const cur = Math.min(s.active, count - 1);
  switch (key) {
    case 'ArrowDown': return { active: cur < 0 ? 0 : Math.min(count - 1, cur + 1) };
    case 'ArrowUp': return { active: cur <= 0 ? -1 : cur - 1 };
    case 'PageDown': return { active: Math.min(count - 1, Math.max(0, cur) + 8) };
    case 'PageUp': return { active: Math.max(0, cur - 8) };
    case 'Home': return { active: 0 };
    case 'End': return { active: count - 1 };
    case 'Escape':
    case 'reset': return NAV_INITIAL;
  }
}

/** The row Enter should act on: the highlighted one, else the top result. */
export function targetIndex(s: NavState, count: number): number {
  if (count <= 0) return -1;
  return s.active >= 0 ? Math.min(s.active, count - 1) : 0;
}

/** What a keypress in the search box does. */
export type SearchKeyAction = { kind: 'nav'; key: NavKey } | { kind: 'add'; index: number } | { kind: 'commander'; index: number } | null;

export function searchKeyAction(e: { key: string; shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }, s: NavState, count: number): SearchKeyAction {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  switch (e.key) {
    case 'ArrowDown': case 'ArrowUp': case 'PageDown': case 'PageUp':
      return count ? { kind: 'nav', key: e.key } : null;
    case 'Escape': return s.active >= 0 ? { kind: 'nav', key: 'Escape' } : null;
    case 'Enter': {
      const i = targetIndex(s, count);
      if (i < 0) return null;
      return e.shiftKey ? { kind: 'commander', index: i } : { kind: 'add', index: i };
    }
    default: return null;
  }
}

/** Should the "/" shortcut focus the search box (not while typing in a field)? */
export function isSlashFocus(e: { key: string; target: unknown; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): boolean {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return false;
  const t = e.target as { tagName?: string; isContentEditable?: boolean } | null;
  const tag = t?.tagName?.toUpperCase();
  return !(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable);
}
