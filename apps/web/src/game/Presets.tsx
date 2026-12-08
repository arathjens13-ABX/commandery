// Table presets in the table Menu: apply a saved setup, save the current one, and remember one for this commander.
import { useEffect, useRef, useState } from 'react';
import { askText, confirmDialog } from '../components/Dialogs';
import { useSettings } from '../lib/settings';
import { applyPreset, capturePreset, commanderKey, upsertPreset } from '../lib/presets';
import { useGameMaybe } from './ctx';

/** The key for the viewer's own commanders in this game, or null when spectating / not commander. */
function useMyCommanderKey(): { key: string; label: string } | null {
  const g = useGameMaybe();
  const me = g?.view.players.find((p) => p.id === g.view.you);
  if (!me || !me.commanders.length) return null;
  const names = me.commanders.map((c) => c.name);
  return { key: commanderKey(names), label: names.join(' + ') };
}

export function PresetsPanel() {
  const presets = useSettings((s) => s.presets);
  const byCmdr = useSettings((s) => s.presetByCommander);
  const set = useSettings((s) => s.set);
  const mine = useMyCommanderKey();
  const [pick, setPick] = useState(presets[0]?.name ?? '');
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (pick && !presets.some((p) => p.name === pick)) setPick(presets[0]?.name ?? '');
  }, [presets, pick]);
  const note = (t: string) => {
    setFlash(t);
    setTimeout(() => setFlash(null), 1800);
  };
  const save = async () => {
    const name = await askText('Name this table preset', pick || 'My setup', (v) => (v.trim() ? null : 'Give it a name'));
    if (!name) return;
    const s = useSettings.getState();
    set({ presets: upsertPreset(s.presets, capturePreset(s, name)) });
    setPick(name.trim().slice(0, 40));
    note(`Saved "${name.trim()}"`);
  };
  const remove = async () => {
    if (!pick || !(await confirmDialog(`Delete the preset "${pick}"?`))) return;
    const s = useSettings.getState();
    const left = Object.fromEntries(Object.entries(s.presetByCommander).filter(([, v]) => v !== pick));
    set({ presets: s.presets.filter((p) => p.name !== pick), presetByCommander: left });
  };
  const linked = mine ? byCmdr[mine.key] : undefined;
  return (
    <div className="presets">
      <div className="panel-title small">Table presets</div>
      <p className="muted small">A preset saves your stops, auto-yield and watch list, layout, motion and table theme.</p>
      <div className="row gap wrap">
        {presets.length > 0 && (
          <select className="input input-sm" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Preset">
            {presets.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
                {linked === p.name ? ' (this deck)' : ''}
              </option>
            ))}
          </select>
        )}
        {presets.length > 0 && (
          <button className="btn btn-sm" onClick={() => applyPreset(pick) && note(`Applied "${pick}"`)} disabled={!pick}>
            Apply
          </button>
        )}
        <button className="btn btn-sm" onClick={save}>
          Save current...
        </button>
        {presets.length > 0 && (
          <button className="btn btn-sm" onClick={remove} disabled={!pick}>
            Delete
          </button>
        )}
      </div>
      {mine && presets.length > 0 && (
        <label className="row gap small" title={`Apply automatically when you start a game with ${mine.label}`}>
          <input
            type="checkbox"
            checked={!!pick && linked === pick}
            disabled={!pick}
            onChange={(e) => {
              const m = { ...useSettings.getState().presetByCommander };
              if (e.target.checked) m[mine.key] = pick;
              else delete m[mine.key];
              set({ presetByCommander: m });
            }}
          />
          Use "{pick || 'this preset'}" whenever I play {mine.label}
        </label>
      )}
      {flash && <div className="small good-line" role="status">{flash}</div>}
    </div>
  );
}

/** Apply the preset linked to my commanders once per game, when the game first shows. */
export function useAutoPreset(gameId: string, commanders: readonly string[] | null): string | null {
  const done = useRef<string | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  useEffect(() => {
    if (!commanders?.length || done.current === gameId) return;
    done.current = gameId;
    const name = useSettings.getState().presetByCommander[commanderKey(commanders)];
    if (name && applyPreset(name)) setApplied(name);
  }, [gameId, commanders?.join('|')]);
  return applied;
}
