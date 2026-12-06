// Hovering a list row (attacker chip, target chip ...) flashes the matching tile(s) on the table.
import { create } from 'zustand';

export const useFlash = create<{ ids: string[]; set(ids: string[]): void; clear(): void }>((set) => ({
  ids: [],
  set: (ids) => set({ ids }),
  clear: () => set({ ids: [] }),
}));

/** Spread onto any element that represents the given object(s). */
export function flashProps(...ids: string[]) {
  return {
    onMouseEnter: () => useFlash.getState().set(ids),
    onMouseLeave: () => useFlash.getState().clear(),
    onFocus: () => useFlash.getState().set(ids),
    onBlur: () => useFlash.getState().clear(),
  };
}
