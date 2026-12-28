import { create } from 'zustand';

export const useFlash = create<{ ids: string[]; set(ids: string[]): void; clear(): void }>((set) => ({
  ids: [],
  set: (ids) => set({ ids }),
  clear: () => set({ ids: [] }),
}));

export function flashProps(...ids: string[]) {
  return {
    onMouseEnter: () => useFlash.getState().set(ids),
    onMouseLeave: () => useFlash.getState().clear(),
    onFocus: () => useFlash.getState().set(ids),
    onBlur: () => useFlash.getState().clear(),
  };
}
