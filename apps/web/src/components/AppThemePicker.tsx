import { cx } from '../lib/util';
import { APP_THEMES, COLOR_LEVELS, useSettings, type AppTheme, type ColorLevel, type LightMode } from '../lib/settings';

const INFO: Record<AppTheme, { name: string; note: string; sample: string }> = {
  clean: { name: 'Clean', note: 'Black and white, with color from your deck (default)', sample: 'Take a seat' },
  starfall: { name: 'Starfall', note: 'Indigo night, violet glow', sample: 'Take a seat' },
  codex: { name: 'Gilded Codex', note: 'Oxblood leather and gilt lines', sample: 'Take a seat' },
  forge: { name: 'Ironbound Forge', note: 'Soot iron, ember orange, hard edges', sample: 'Take a seat' },
  atlas: { name: "Cartographer's Atlas", note: 'Light parchment and sea-teal ink', sample: 'Take a seat' },
};

/** Picks the look of the whole app outside the game table. Each preview renders in its own theme's tokens. */
export function AppThemePicker() {
  const theme = useSettings((s) => s.appTheme);
  const set = useSettings((s) => s.set);
  return (
    <div className="app-themes" role="group" aria-label="App theme">
      {APP_THEMES.map((t) => (
        <button key={t} type="button" className="app-theme-opt" aria-pressed={theme === t} onClick={() => set({ appTheme: t })}>
          <span className="app-theme-preview" data-app-theme={t} aria-hidden>
            <b>{INFO[t].sample}</b>
            <i>Commander, bracket 3</i>
            <em>Play</em>
          </span>
          <span className="app-theme-name">{INFO[t].name}</span>
          <span className="app-theme-note">{INFO[t].note}</span>
        </button>
      ))}
    </div>
  );
}

/** Compact switcher for the lobby: the same setting as the Settings picker. */
export function AppThemeSelect() {
  const theme = useSettings((s) => s.appTheme);
  const set = useSettings((s) => s.set);
  return (
    <label className="app-theme-select">
      Theme
      <select className="input" value={theme} onChange={(e) => set({ appTheme: e.target.value as AppTheme })}>
        {APP_THEMES.map((t) => (
          <option key={t} value={t}>
            {INFO[t].name}
          </option>
        ))}
      </select>
    </label>
  );
}

function Seg<T extends string>({ label, options, value, onChange }: { label: string; options: readonly (readonly [T, string, string])[]; value: T; onChange(v: T): void }) {
  return (
    <span className="look-seg" role="group" aria-label={label}>
      <span className="seg">
        {options.map(([v, text, title]) => (
          <button key={v} type="button" className={cx('seg-opt', value === v && 'on')} aria-pressed={value === v} title={title} onClick={() => onChange(v)}>
            {text}
          </button>
        ))}
      </span>
    </span>
  );
}

const LEVELS: Record<ColorLevel, [string, string]> = {
  off: ['Off', 'Black and white'],
  deck: ['Deck', "The deck block takes your deck's color"],
  full: ['Full', "The whole page takes your deck's color"],
};
const MODES: [LightMode, string, string][] = [
  ['dark', 'Dark', 'Black page'],
  ['light', 'Light', 'White page'],
];

/** Color and Dark/Light, the two settings of the Clean theme. Shown in the footer of every page and in Settings. */
export function LookSwitches() {
  const { colorLevel, lightMode, set } = useSettings();
  return (
    <div className="look">
      <span>Color</span>
      <Seg label="Color" options={COLOR_LEVELS.map((l) => [l, ...LEVELS[l]] as const)} value={colorLevel} onChange={(v) => set({ colorLevel: v })} />
      <Seg label="Dark or light" options={MODES} value={lightMode} onChange={(v) => set({ lightMode: v })} />
    </div>
  );
}
