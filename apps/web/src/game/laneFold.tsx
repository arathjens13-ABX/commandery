// Folding the chat and the right-hand column
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { LANE_MODES, useSettings, type LaneMode } from '../lib/settings';

const TABLET = '(max-width: 1000px) and (min-height: 700px)';
const matches = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(TABLET).matches;

export const nextLane = (m: LaneMode): LaneMode => LANE_MODES[(LANE_MODES.indexOf(m) + 1) % LANE_MODES.length]!;

export const LANE_INFO: Record<LaneMode, { name: string; go: string }> = {
  open: { name: 'Everything open', go: 'Open the column' },
  chat: { name: 'Chat folded to one line', go: 'Fold the chat' },
  column: { name: 'Whole column folded', go: 'Fold the whole column' },
};

export function useCanFold(): boolean {
  const [can, setCan] = useState(() => !matches());
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const m = window.matchMedia(TABLET);
    const h = () => setCan(!m.matches);
    h();
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, []);
  return can;
}

export function useLaneMode(): LaneMode {
  const mode = useSettings((s) => s.lane);
  return useCanFold() ? mode : 'open';
}

export function cycleLane(): boolean {
  if (matches()) return false;
  const { lane, set } = useSettings.getState();
  set({ lane: nextLane(lane) });
  return true;
}

export const LANE_LINGER_MS = 1200;

/** In at once, out after a moment */
export function useLaneShown(wanted: boolean): boolean {
  const [held, setHeld] = useState(wanted);
  useEffect(() => {
    if (wanted) { setHeld(true); return; }
    const t = setTimeout(() => setHeld(false), LANE_LINGER_MS);
    return () => clearTimeout(t);
  }, [wanted]);
  return wanted || held;
}

/** Room beside your own board and hand */
export function useLaneRoom(boards: RefObject<HTMLElement | null>, on: boolean): void {
  useLayoutEffect(() => {
    const root = boards.current?.closest<HTMLElement>('.table-root');
    const mine = root?.querySelector<HTMLElement>('.nx-seat-me');
    if (!on || !root || !mine) return;
    const fit = () => root.style.setProperty('--lane-room', `${Math.round(root.getBoundingClientRect().bottom - 8 - mine.getBoundingClientRect().top)}px`);
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fit);
    ro.observe(root);
    ro.observe(mine);
    return () => ro.disconnect();
  }, [boards, on]);
}

export function LaneButton() {
  const mode = useLaneMode();
  if (!useCanFold()) return null;
  const say = LANE_INFO[nextLane(mode)].go;
  return (
    <button type="button" className="btn btn-sm lane-btn" title={`${say} (C)`} aria-label={say} data-lane={mode} onClick={cycleLane}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden>
        <rect x="3" y="4.5" width="18" height="15" rx="2" />
        {mode !== 'column' && <path d="M14 4.5v15" />}
        {mode === 'open' && <path d="M14 12h7" />}
        {mode === 'column' && <path d="M14 16h4" strokeLinecap="round" />}
      </svg>
    </button>
  );
}

export function LanePicker() {
  const lane = useSettings((s) => s.lane);
  const set = useSettings((s) => s.set);
  return (
    <label className="row gap small">
      Right-hand column
      <select className="input input-sm" value={lane} aria-label="Right-hand column" onChange={(e) => set({ lane: e.target.value as LaneMode })}>
        {LANE_MODES.map((m) => <option key={m} value={m}>{LANE_INFO[m].name.toLowerCase()}</option>)}
      </select>
    </label>
  );
}
