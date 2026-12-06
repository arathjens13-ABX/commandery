// Engine automation toggles (stored inside StopSettings so they are sent with setStops).
import type { StopSettings } from '@commandery/shared';
import { useSettings } from '../lib/settings';

type PayMode = NonNullable<StopSettings['autoPay']>;

export function AutoToggles() {
  const stops = useSettings((s) => s.stops);
  const set = useSettings((s) => s.set);
  const patch = (p: Partial<StopSettings>) => set({ stops: { ...stops, ...p } });
  return (
    <div className="col gap auto-toggles">
      <label className="row gap small">
        <input type="checkbox" checked={stops.autoPassNoActions ?? true} onChange={(e) => patch({ autoPassNoActions: e.target.checked })} /> Auto-pass priority when I have nothing to do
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
      </label>
    </div>
  );
}
