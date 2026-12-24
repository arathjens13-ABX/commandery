// Decks you starred on the lobby's deck bar: they always come first there. Kept in this browser, like the decks themselves.
import { create } from 'zustand';
import { loadJSON, saveJSON } from '../lib/storage';

const KEY = 'commandery.pinnedDecks';

const load = (): string[] => {
  const v = loadJSON<unknown>(KEY, []);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
};

/** Entries look like "saved:<id>" or "precon:<id>", oldest pin first. */
export const usePins = create<{ pins: string[] }>(() => ({ pins: load() }));

function set(pins: string[]): void {
  saveJSON(KEY, pins);
  usePins.setState({ pins });
}

export function togglePin(key: string): void {
  const { pins } = usePins.getState();
  set(pins.includes(key) ? pins.filter((k) => k !== key) : [...pins, key]);
}

/** A ready-made deck becomes a saved one the first time it is played; its star goes along. */
export function movePin(from: string, to: string): void {
  const { pins } = usePins.getState();
  if (!pins.includes(from)) return;
  set([...new Set(pins.map((k) => (k === from ? to : k)))]);
}
