import { APP_THEMES, useSettings, type AppTheme } from '../lib/settings';

const INFO: Record<AppTheme, { name: string; note: string; sample: string }> = {
  starfall: { name: 'Starfall', note: 'Indigo night, violet glow (default)', sample: 'Take a seat' },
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
