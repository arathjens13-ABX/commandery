import { create } from 'zustand';
import { DEFAULT_STOPS, type StopSettings } from '@commandery/shared';
import { loadJSON, onOtherTab, saveJSON } from './storage';
import type { TablePreset } from './presets';
import { isActionStyle, type ActionStyle } from './actionStyles';

export const TABLE_THEMES = ['clean', 'starfall', 'felt', 'stone', 'ember', 'contrast', 'commander'] as const;
export type TableTheme = (typeof TABLE_THEMES)[number];
export const APP_THEMES = ['clean', 'starfall', 'codex', 'forge', 'atlas'] as const;
export type AppTheme = (typeof APP_THEMES)[number];
export const COLOR_LEVELS = ['off', 'deck', 'full'] as const;
export type ColorLevel = (typeof COLOR_LEVELS)[number];
export type LightMode = 'dark' | 'light';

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
  /** How attacks, blocks, damage and triggers are played out while animations are on (see lib/actionStyles.ts). */
  actionStyle: ActionStyle;
  stops: StopSettings;
  /** Submit a single-target choice as soon as the target is clicked. */
  autoConfirm: boolean;
  /** Ask once more before passing priority while a card could still be played. */
  confirmPass: boolean;
  /** Pause between views while opponents act (0 = off, 500, 1000 ms). Client-side only. */
  pacingMs: 0 | 500 | 1000;
  /** Play areas: labeled zones for each card type with library/graveyard/exile piles, or the compact free-flowing rows. */
  boardLayout: 'zones' | 'compact';
  /** Give the opponent whose turn it is a wider board. Off by default: boards that resize every turn are hard to follow. */
  expandActive: boolean;
  /** Saved table presets (see lib/presets.ts). */
  presets: TablePreset[];
  /** Preset to apply automatically when a game starts with these commanders (key from commanderKey). */
  presetByCommander: Record<string, string>;
  /** Look of the desktop game table. */
  tableTheme: TableTheme;
  /** Look of everything outside the game table: colors, fonts, corners. */
  appTheme: AppTheme;
  /** Clean theme only: how much of the page takes the deck's color. Off = black and white, deck = the deck block, full = the whole page. */
  colorLevel: ColorLevel;
  /** Clean theme only: black page or white page. */
  lightMode: LightMode;
  set(patch: Partial<Omit<SettingsState, 'set'>>): void;
}

const KEY = 'commandery.settings.v1';
/** Bumped when the default look changes. Settings are saved whole, so a saved 'starfall' from before version 2 is the old default, not a choice. */
const LOOK_VERSION = 2;
/** Marks settings saved since boards hold still. The wider active board was on by default before, so an older saved `true` is not a choice. */
const STEADY_BOARDS = 1;
type Saved = Partial<Omit<SettingsState, 'set'>> & { look?: number; steadyBoards?: number };

/** A saved theme name, or the new default when nothing valid (or only the old default) was saved. */
export function savedTheme<T extends string>(themes: readonly T[], value: unknown, look: number | undefined): T | 'clean' {
  if (!(themes as readonly unknown[]).includes(value)) return 'clean';
  return value === 'starfall' && (look ?? 1) < LOOK_VERSION ? 'clean' : (value as T);
}

function persist(s: SettingsState) {
  const { set: _set, ...rest } = s;
  saveJSON(KEY, { ...rest, look: LOOK_VERSION, steadyBoards: STEADY_BOARDS });
}

export type SettingsData = Omit<SettingsState, 'set'>;

/** Settings from outside this page (storage, the account): anything missing or unknown becomes the default. */
function readSettings(saved: Saved): SettingsData {
  return {
    textOnly: saved.textOnly ?? false,
    imageSize: saved.imageSize ?? 'normal',
    sound: saved.sound ?? false,
    castSpotlight: saved.castSpotlight ?? true,
    animations: saved.animations ?? true,
    actionStyle: isActionStyle(saved.actionStyle) ? saved.actionStyle : 'mix',
    turnBanner: saved.turnBanner === 'mine' || saved.turnBanner === 'off' ? saved.turnBanner : 'all',
    autoConfirm: saved.autoConfirm ?? true,
    confirmPass: saved.confirmPass ?? true,
    pacingMs: saved.pacingMs === 500 || saved.pacingMs === 1000 ? saved.pacingMs : 0,
    boardLayout: saved.boardLayout === 'compact' ? 'compact' : 'zones',
    expandActive: saved.steadyBoards === STEADY_BOARDS && saved.expandActive === true,
    presets: Array.isArray(saved.presets) ? saved.presets.filter((p) => p && typeof p.name === 'string' && p.data) : [],
    presetByCommander: saved.presetByCommander && typeof saved.presetByCommander === 'object' ? saved.presetByCommander : {},
    tableTheme: savedTheme(TABLE_THEMES, saved.tableTheme, saved.look),
    appTheme: savedTheme(APP_THEMES, saved.appTheme, saved.look),
    colorLevel: COLOR_LEVELS.includes(saved.colorLevel as ColorLevel) ? (saved.colorLevel as ColorLevel) : 'deck',
    lightMode: saved.lightMode === 'light' ? 'light' : 'dark',
    stops: Array.isArray(saved.stops?.myTurn) && Array.isArray(saved.stops.opponentsTurn) ? saved.stops : { myTurn: [...DEFAULT_STOPS.myTurn], opponentsTurn: [...DEFAULT_STOPS.opponentsTurn] },
  };
}

export const useSettings = create<SettingsState>((set, get) => ({
  ...readSettings(loadJSON<Saved>(KEY, {})),
  set(patch) {
    set(patch);
    persist(get());
  },
}));
onOtherTab(KEY, () => useSettings.setState(readSettings(loadJSON<Saved>(KEY, {}))));

/** These belong to the device (its connection, its speakers) and stay on it. Every other setting follows the account. */
export const DEVICE_SETTINGS: readonly (keyof SettingsData)[] = ['textOnly', 'imageSize', 'sound'];

/** Settings that arrived from the account. */
export function applySavedSettings(patch: Record<string, unknown>): void {
  const { set, ...cur } = useSettings.getState();
  set(readSettings({ ...cur, ...patch, look: LOOK_VERSION, steadyBoards: STEADY_BOARDS }));
}

/** Put the look on <html> so the tokens in themes.css apply everywhere, portals and modals included. */
export function applyLook({ appTheme, colorLevel, lightMode }: Pick<SettingsState, 'appTheme' | 'colorLevel' | 'lightMode'>) {
  if (typeof document === 'undefined') return;
  const d = document.documentElement.dataset;
  d.appTheme = appTheme;
  d.color = colorLevel;
  d.mode = lightMode;
}
applyLook(useSettings.getState());
useSettings.subscribe(applyLook);
