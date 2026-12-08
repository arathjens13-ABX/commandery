import { create } from 'zustand';
import { DEFAULT_STOPS, type StopSettings } from '@commandery/shared';
import { loadJSON, saveJSON } from './storage';
import type { TablePreset } from './presets';

export const TABLE_THEMES = ['starfall', 'felt', 'stone', 'ember', 'contrast', 'commander'] as const;
export type TableTheme = (typeof TABLE_THEMES)[number];
export const APP_THEMES = ['starfall', 'codex', 'forge', 'atlas'] as const;
export type AppTheme = (typeof APP_THEMES)[number];

export interface SettingsState {
  textOnly: boolean; // default OFF: images enabled
  imageSize: 'small' | 'normal';
  /** Chime when your turn starts and when a decision arrives while the tab is in the background. */
  sound: boolean;
  /** Banner when the turn changes hands: every turn, only mine, or never. */
  turnBanner: 'all' | 'mine' | 'off';
  /** Show an opponent's spell large in the middle of the table for a moment when it is cast. */
  castSpotlight: boolean;
  /** Combat and board motion (attack slide, block clash, damage numbers, leave-the-battlefield fade). */
  animations: boolean;
  stops: StopSettings;
  /** Submit a single-target choice as soon as the target is clicked. */
  autoConfirm: boolean;
  /** Pause between views while opponents act (0 = off, 500, 1000 ms). Client-side only. */
  pacingMs: 0 | 500 | 1000;
  /** Play areas: labeled zones for each card type with library/graveyard/exile piles, or the compact free-flowing rows. */
  boardLayout: 'zones' | 'compact';
  /** Give the opponent whose turn it is a wider board with bigger cards. */
  expandActive: boolean;
  /** Saved table presets (see lib/presets.ts). */
  presets: TablePreset[];
  /** Preset to apply automatically when a game starts with these commanders (key from commanderKey). */
  presetByCommander: Record<string, string>;
  /** Look of the desktop game table. */
  tableTheme: TableTheme;
  /** Look of everything outside the game table: colors, fonts, corners. */
  appTheme: AppTheme;
  set(patch: Partial<Omit<SettingsState, 'set'>>): void;
}

const KEY = 'commandery.settings.v1';
type Saved = Partial<Omit<SettingsState, 'set'>>;

function persist(s: SettingsState) {
  const { set: _set, ...rest } = s;
  saveJSON(KEY, rest);
}

export const useSettings = create<SettingsState>((set, get) => {
  const saved = loadJSON<Saved>(KEY, {});
  return {
    textOnly: saved.textOnly ?? false,
    imageSize: saved.imageSize ?? 'normal',
    sound: saved.sound ?? false,
    castSpotlight: saved.castSpotlight ?? true,
    animations: saved.animations ?? true,
    turnBanner: saved.turnBanner === 'mine' || saved.turnBanner === 'off' ? saved.turnBanner : 'all',
    autoConfirm: saved.autoConfirm ?? true,
    pacingMs: saved.pacingMs === 500 || saved.pacingMs === 1000 ? saved.pacingMs : 0,
    boardLayout: saved.boardLayout === 'compact' ? 'compact' : 'zones',
    expandActive: saved.expandActive ?? true,
    presets: Array.isArray(saved.presets) ? saved.presets.filter((p) => p && typeof p.name === 'string' && p.data) : [],
    presetByCommander: saved.presetByCommander && typeof saved.presetByCommander === 'object' ? saved.presetByCommander : {},
    tableTheme: (TABLE_THEMES as readonly string[]).includes(saved.tableTheme as string) ? (saved.tableTheme as TableTheme) : 'starfall',
    appTheme: (APP_THEMES as readonly string[]).includes(saved.appTheme as string) ? (saved.appTheme as AppTheme) : 'starfall',
    stops: saved.stops ?? { myTurn: [...DEFAULT_STOPS.myTurn], opponentsTurn: [...DEFAULT_STOPS.opponentsTurn] },
    set(patch) {
      set(patch);
      persist(get());
    },
  };
});

/** Put the app theme on <html> so the tokens in themes.css apply everywhere, portals and modals included. */
export function applyAppTheme(theme: AppTheme) {
  if (typeof document === 'undefined') return;
  if (theme === 'starfall') delete document.documentElement.dataset.appTheme;
  else document.documentElement.dataset.appTheme = theme;
}
applyAppTheme(useSettings.getState().appTheme);
useSettings.subscribe((s, prev) => {
  if (s.appTheme !== prev.appTheme) applyAppTheme(s.appTheme);
});
