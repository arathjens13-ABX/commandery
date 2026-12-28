// Saved table presets
import type { StopSettings } from '@commandery/shared';
import { useSettings, type SettingsState } from './settings';

export const PRESET_KEYS = ['stops', 'boardLayout', 'animations', 'actionStyle', 'castSpotlight', 'pacingMs', 'autoConfirm', 'confirmPass', 'tableTheme'] as const;
export type PresetData = Pick<SettingsState, (typeof PRESET_KEYS)[number]>;
export interface TablePreset {
  name: string;
  data: PresetData;
}

export function capturePreset(s: SettingsState, name: string): TablePreset {
  const data = {} as Record<string, unknown>;
  for (const k of PRESET_KEYS) data[k] = structuredClone(s[k]);
  return { name: name.trim().slice(0, 40), data: data as PresetData };
}

export function presetPatch(p: TablePreset): Partial<PresetData> {
  const out: Partial<PresetData> = {};
  for (const k of PRESET_KEYS) if (p.data[k] !== undefined) (out as Record<string, unknown>)[k] = structuredClone(p.data[k]);
  if (out.stops) out.stops = { ...(out.stops as StopSettings) };
  return out;
}

export function upsertPreset(list: readonly TablePreset[], p: TablePreset): TablePreset[] {
  const i = list.findIndex((x) => x.name.toLowerCase() === p.name.toLowerCase());
  return i < 0 ? [...list, p] : list.map((x, j) => (j === i ? p : x));
}

export function commanderKey(names: readonly string[]): string {
  return [...names].map((n) => n.toLowerCase().trim()).sort().join(' + ');
}

export function applyPreset(name: string): boolean {
  const s = useSettings.getState();
  const p = s.presets.find((x) => x.name === name);
  if (!p) return false;
  s.set(presetPatch(p));
  return true;
}
