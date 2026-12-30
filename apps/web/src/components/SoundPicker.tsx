import { useSettings, type SettingsData } from '../lib/settings';
import { play } from '../sound/player';
import { SET_INFO, SOUND_SETS, type SoundName, type SoundSet } from '../sound/names';
import { cx } from '../lib/util';

const DEFAULT_VOLUME = 60;
export const hearing = (s: Pick<SettingsData, 'soundOn' | 'volume'>): boolean => s.soundOn && s.volume > 0;
const SAMPLE: SoundName[] = ['castR', 'hit', 'heal'];
const sample = () => SAMPLE.forEach((name, i) => play(name, { wait: i * 520, keep: true }));

export function SoundButton() {
  const on = useSettings(hearing);
  const volume = useSettings((s) => s.volume);
  const set = useSettings((s) => s.set);
  const label = on ? 'Turn game sounds off' : 'Turn game sounds on';
  return (
    <button type="button" className={cx('btn btn-sm sound-btn', !on && 'sound-off')} aria-label={label} title={label} onClick={() => set(on ? { soundOn: false } : { soundOn: true, volume: volume || DEFAULT_VOLUME })}>
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" />
        {on ? <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.3 6.3a8 8 0 0 1 0 11.4" /> : <path d="M16 9.5l5 5M21 9.5l-5 5" />}
      </svg>
    </button>
  );
}

export function SoundPicker({ small }: { small?: boolean }) {
  const s = useSettings();
  const row = cx('row gap', small && 'small');
  return (
    <>
      <label className={row}>
        Game sounds
        <select
          className="input input-sm" aria-label="Game sounds" value={s.soundOn ? s.soundSet : 'off'}
          onChange={(e) => {
            const v = e.target.value;
            s.set(v === 'off' ? { soundOn: false } : { soundOn: true, soundSet: v as SoundSet, volume: s.volume || DEFAULT_VOLUME });
            if (v !== 'off') sample();
          }}
        >
          {SOUND_SETS.map((x) => <option key={x} value={x}>{SET_INFO[x].name}</option>)}
          <option value="off">off</option>
        </select>
      </label>
      {s.soundOn && <span className="muted small action-style-what">{SET_INFO[s.soundSet].what}</span>}
      <label className={row}>
        Volume
        <input type="range" className="sound-volume" min={0} max={100} step={5} value={s.volume} aria-label="Sound volume" disabled={!s.soundOn && !s.sound} onChange={(e) => s.set({ volume: Number(e.target.value) })} onPointerUp={() => play('place', { keep: true })} onKeyUp={() => play('place', { keep: true })} />
        <span className="muted">{s.volume}%</span>
      </label>
    </>
  );
}
