// Engine automation toggles (stored inside StopSettings so they are sent with setStops).
import type { StopSettings } from '@commandery/shared';
import { ExplainButton } from '../components/Explain';
import { useState } from 'react';
import { useSettings } from '../lib/settings';

/** Add a card name to one of the stop lists (deduplicated, case-insensitive, max 50). */
export function addStopName(stops: StopSettings, key: 'autoYield' | 'watchFor' | 'autoStore', name: string): StopSettings {
  const n = name.trim();
  const cur = stops[key] ?? [];
  if (!n || cur.some((x) => x.toLowerCase() === n.toLowerCase())) return stops;
  return { ...stops, [key]: [...cur, n].slice(-50) };
}

function NameList({ k, label, hint }: { k: 'autoYield' | 'watchFor' | 'autoStore'; label: string; hint: string }) {
  const stops = useSettings((s) => s.stops);
  const set = useSettings((s) => s.set);
  const [txt, setTxt] = useState('');
  const list = stops[k] ?? [];
  const add = () => {
    set({ stops: addStopName(stops, k, txt) });
    setTxt('');
  };
  return (
    <div className="col gap name-list">
      <span className="small" title={hint}>
        {label}
      </span>
      <div className="row gap wrap">
        {list.map((n) => (
          <span key={n} className="chip chip-x">
            {n}
            <button type="button" className="chip-del" aria-label={`Remove ${n}`} onClick={() => set({ stops: { ...stops, [k]: list.filter((x) => x !== n) } })}>
              ×
            </button>
          </span>
        ))}
        {!list.length && <span className="muted small">none</span>}
      </div>
      <form
        className="row gap"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input className="input input-sm grow" placeholder="Card name" value={txt} onChange={(e) => setTxt(e.target.value)} aria-label={label} />
        <button className="btn btn-sm" type="submit" disabled={!txt.trim()}>
          Add
        </button>
      </form>
    </div>
  );
}

type PayMode = NonNullable<StopSettings['autoPay']>;

export function AutoToggles() {
  const stops = useSettings((s) => s.stops);
  const set = useSettings((s) => s.set);
  const patch = (p: Partial<StopSettings>) => set({ stops: { ...stops, ...p } });
  return (
    <div className="col gap auto-toggles">
      <label className="row gap small">
        <input type="checkbox" checked={stops.autoPassNoActions ?? true} onChange={(e) => patch({ autoPassNoActions: e.target.checked })} /> <span>Auto-pass priority when I have nothing to do <ExplainButton id="autoPass" /></span>
      </label>
      <label className="row gap small">
        <input type="checkbox" checked={stops.autoPick ?? true} onChange={(e) => patch({ autoPick: e.target.checked })} /> Auto-pick a single legal target
      </label>
      <label className="row gap small" title="Your draw step waits until you click your library (or the Draw button). The rules are the same; it only changes the feel.">
        <input type="checkbox" checked={stops.manualDraw ?? false} onChange={(e) => patch({ manualDraw: e.target.checked })} /> Draw my own card each turn (click my library)
      </label>
      <label className="row gap small">
        Auto-pay mana
        <select className="input input-sm" value={stops.autoPay ?? 'whenUnambiguous'} onChange={(e) => patch({ autoPay: e.target.value as PayMode })} aria-label="Auto-pay mana">
          <option value="whenUnambiguous">when there is only one way</option>
          <option value="always">always</option>
          <option value="never">never (I tap my lands)</option>
        </select>
        <ExplainButton id="autoPay" />
      </label>
      <label className="row gap small" title="At the end of the turn before yours, offer to put a counter on each untapped storage land (Crucible of the Spirit Dragon, Mercadian Bazaar ...), paying with auto pay.">
        <input type="checkbox" checked={stops.storeNudge ?? true} onChange={(e) => patch({ storeNudge: e.target.checked })} /> Offer to store counters on storage lands at end of turn
      </label>
      <NameList k="autoStore" label="Always store a counter on:" hint="These storage lands get their counter at the end of the turn before yours without asking." />
      <NameList k="watchFor" label="Stop me when an opponent casts:" hint="You get priority while one of these is on top of the stack, even if you would auto-pass or have passed until end of turn." />
      <NameList k="autoYield" label="Never stop for triggers from:" hint="Triggered abilities from these cards resolve without asking you (you still see them in the log)." />
    </div>
  );
}
