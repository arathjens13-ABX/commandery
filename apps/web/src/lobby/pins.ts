import { create } from 'zustand';
import { loadJSON, onOtherTab, saveJSON } from '../lib/storage';

const KEY = 'commandery.pinnedDecks';

const load = (): string[] => {
  const v = loadJSON<unknown>(KEY, []);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
};

export const usePins = create<{ pins: string[] }>(() => ({ pins: load() }));
onOtherTab(KEY, () => usePins.setState({ pins: load() }));

export function setPins(pins: string[]): void {
  saveJSON(KEY, pins);
  usePins.setState({ pins });
}

export function togglePin(key: string): void {
  const { pins } = usePins.getState();
  setPins(pins.includes(key) ? pins.filter((k) => k !== key) : [...pins, key]);
}

export function movePin(from: string, to: string): void {
  const { pins } = usePins.getState();
  if (!pins.includes(from)) return;
  setPins([...new Set(pins.map((k) => (k === from ? to : k)))]);
}
