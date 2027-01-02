import { create } from 'zustand';
import { BOT_PACES, DEFAULT_STOPS, type BotPace, type StopSettings } from '@commandery/shared';
import { loadJSON, onOtherTab, saveJSON } from './storage';
import type { TablePreset } from './presets';
import { isSoundSet, type SoundSet } from '../sound/names';
import { isActionStyle, type ActionStyle } from './actionStyles';

export const TABLE_THEMES = ['clean', 'starfall', 'felt', 'stone', 'ember', 'contrast', 'commander'] as const;
export type TableTheme = (typeof TABLE_THEMES)[number];
export const APP_THEMES = ['clean', 'starfall', 'codex', 'forge', 'atlas'] as const;
export type AppTheme = (typeof APP_THEMES)[number];
export const COLOR_LEVELS = ['off', 'deck', 'full'] as const;
export type ColorLevel = (typeof COLOR_LEVELS)[number];
export const PLAYMATS = ['all', 'mine', 'off'] as const;
export type Playmats = (typeof PLAYMATS)[number];
export const LANE_MODES = ['open', 'chat', 'column'] as const;
export type LaneMode = (typeof LANE_MODES)[number];
export type LightMode = 'dark' | 'light';

export interface SettingsState {
  textOnly: boolean;
  imageSize: 'small' | 'normal';
  /** Turn chime */
  sound: boolean;
  /** Sound effects */
  soundOn: boolean;
  soundSet: SoundSet;
  /** 0 to 100 */
  volume: number;
  turnBanner: 'all' | 'mine' | 'off';
  castSpotlight: boolean;
  animations: boolean;
  actionStyle: ActionStyle;
  stops: StopSettings;
  autoConfirm: boolean;
  confirmPass: boolean;
  handAdvice: boolean;
  pacingMs: 0 | 500 | 1000;
  botPace: BotPace;
  /** Play areas */
  boardLayout: 'zones' | 'compact';
  expandActive: boolean;
  /** Right-hand column */
  lane: LaneMode;
  /** Saved table presets (see lib/presets.ts). */
  presets: TablePreset[];
  presetByCommander: Record<string, string>;
  /** Look of the desktop game table. */
  tableTheme: TableTheme;
  /** Commander art behind the boards */
  playmats: Playmats;
  appTheme: AppTheme;
  colorLevel: ColorLevel;
  lightMode: LightMode;
  set(patch: Partial<Omit<SettingsState, 'set'>>): void;
}

const KEY = 'commandery.settings.v1';
const LOOK_VERSION = 2;
const STEADY_BOARDS = 1;
type Saved = Partial<Omit<SettingsState, 'set'>> & { look?: number; steadyBoards?: number };

export function savedTheme<T extends string>(themes: readonly T[], value: unknown, look: number | undefined): T | 'clean' {
  if (!(themes as readonly unknown[]).includes(value)) return 'clean';
  return value === 'starfall' && (look ?? 1) < LOOK_VERSION ? 'clean' : (value as T);
}

function persist(s: SettingsState) {
  const { set: _set, ...rest } = s;
  saveJSON(KEY, { ...rest, look: LOOK_VERSION, steadyBoards: STEADY_BOARDS });
}

export type SettingsData = Omit<SettingsState, 'set'>;

function readSettings(saved: Saved): SettingsData {
  return {
    textOnly: saved.textOnly ?? false,
    imageSize: saved.imageSize ?? 'normal',
    sound: saved.sound ?? false,
    soundOn: saved.soundOn ?? true,
    soundSet: isSoundSet(saved.soundSet) ? saved.soundSet : 'table',
    volume: typeof saved.volume === 'number' && saved.volume >= 0 && saved.volume <= 100 ? saved.volume : 60,
    castSpotlight: saved.castSpotlight ?? true,
    animations: saved.animations ?? true,
    actionStyle: isActionStyle(saved.actionStyle) ? saved.actionStyle : 'mix',
    turnBanner: saved.turnBanner === 'mine' || saved.turnBanner === 'off' ? saved.turnBanner : 'all',
    autoConfirm: saved.autoConfirm ?? true,
    confirmPass: saved.confirmPass ?? true,
    handAdvice: saved.handAdvice ?? true,
    pacingMs: saved.pacingMs === 500 || saved.pacingMs === 1000 ? saved.pacingMs : 0,
    botPace: BOT_PACES.includes(saved.botPace as BotPace) ? (saved.botPace as BotPace) : 'normal',
    boardLayout: saved.boardLayout === 'compact' ? 'compact' : 'zones',
    expandActive: saved.steadyBoards === STEADY_BOARDS && saved.expandActive === true,
    lane: LANE_MODES.includes(saved.lane as LaneMode) ? (saved.lane as LaneMode) : 'open',
    presets: Array.isArray(saved.presets) ? saved.presets.filter((p) => p && typeof p.name === 'string' && p.data) : [],
    presetByCommander: saved.presetByCommander && typeof saved.presetByCommander === 'object' ? saved.presetByCommander : {},
    tableTheme: savedTheme(TABLE_THEMES, saved.tableTheme, saved.look),
    playmats: PLAYMATS.includes(saved.playmats as Playmats) ? (saved.playmats as Playmats) : 'all',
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

export const DEVICE_SETTINGS: readonly (keyof SettingsData)[] = ['textOnly', 'imageSize', 'sound', 'soundOn', 'soundSet', 'volume', 'lane'];

export function applySavedSettings(patch: Record<string, unknown>): void {
  const { set, ...cur } = useSettings.getState();
  set(readSettings({ ...cur, ...patch, look: LOOK_VERSION, steadyBoards: STEADY_BOARDS }));
}

export function applyLook({ appTheme, colorLevel, lightMode }: Pick<SettingsState, 'appTheme' | 'colorLevel' | 'lightMode'>) {
  if (typeof document === 'undefined') return;
  const d = document.documentElement.dataset;
  d.appTheme = appTheme;
  d.color = colorLevel;
  d.mode = lightMode;
}
applyLook(useSettings.getState());
useSettings.subscribe(applyLook);
