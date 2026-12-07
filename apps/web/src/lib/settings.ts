import { create } from 'zustand';
import { DEFAULT_STOPS, type StopSettings } from '@commandery/shared';
import { loadJSON, saveJSON } from './storage';

export const TABLE_THEMES = ['starfall', 'felt', 'stone', 'ember', 'contrast', 'commander'] as const;
export type TableTheme = (typeof TABLE_THEMES)[number];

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
  /** Look of the desktop game table. */
  tableTheme: TableTheme;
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
    tableTheme: (TABLE_THEMES as readonly string[]).includes(saved.tableTheme as string) ? (saved.tableTheme as TableTheme) : 'starfall',
    stops: saved.stops ?? { myTurn: [...DEFAULT_STOPS.myTurn], opponentsTurn: [...DEFAULT_STOPS.opponentsTurn] },
    set(patch) {
      set(patch);
      persist(get());
    },
  };
});
