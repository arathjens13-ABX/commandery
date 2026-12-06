// Round-2 table extras: event ticker (what happened while the game advanced), combat arrows, "you're out" banner.
import { useEffect, useState, type RefObject } from 'react';
import type { GameView, PlayerView } from '@commandery/shared';
import { cx } from '../lib/util';
import { useSettings } from '../lib/settings';
import { type SeatFlow } from './combat';
import { type RecapItem } from './recap';

// ------------------------------------------------------------------ ticker ----
const KIND_CLASS: Record<string, string> = { cast: 'tk-cast', resolve: 'tk-resolve', attack: 'tk-attack', damage: 'tk-damage', death: 'tk-death', life: 'tk-life', turn: 'tk-turn' };

export function EventTicker({ items, waiting, compact }: { items: RecapItem[]; waiting: boolean; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const pacing = useSettings((s) => s.pacingMs);
  const shown = items.filter((i) => i.kind !== 'turn');
  const turns = items.filter((i) => i.kind === 'turn');
  if (!items.length) return null;
  const last = shown.slice(-(compact ? 1 : 3));
  const head = waiting ? 'Happening now' : 'Since your last move';
  return (
    <div className={cx('ticker', waiting && 'ticker-live', compact && 'ticker-compact', open && 'ticker-open')} role="log" aria-label="Recent game events" aria-live="off">
      <button className="ticker-head" onClick={() => setOpen(!open)} aria-expanded={open} title="Show everything that happened since your last decision">
        <strong>{head}</strong>
        <span className="muted"> ({shown.length}{turns.length ? `, ${turns.length} turn${turns.length === 1 ? '' : 's'}` : ''})</span>
        <span aria-hidden> {open ? '▾' : '▸'}</span>
      </button>
      {!open && (
        <span className="ticker-line">
          {last.map((i) => (
            <span key={i.seq} className={cx('ticker-item', KIND_CLASS[i.kind])} title={i.text}>
              {i.text}
              {i.count > 1 ? ` x${i.count}` : ''}
            </span>
          ))}
        </span>
      )}
      {open && (
        <ol className="ticker-list">
          {items.map((i) =>
            i.kind === 'turn' ? (
              <li key={i.seq} className="ticker-turn">
                {i.text}
              </li>
            ) : (
              <li key={i.seq} className={cx('ticker-item', KIND_CLASS[i.kind], i.mine && 'tk-mine')}>
                {i.text}
                {i.count > 1 ? ` x${i.count}` : ''}
              </li>
            ),
          )}
          <li className="muted small ticker-foot">
            Opponent pacing: {pacing === 0 ? 'off' : `${pacing / 1000}s`} (Menu &gt; Pacing)
          </li>
        </ol>
      )}
    </div>
  );
}

// ------------------------------------------------------------ combat arrows ----
interface Pt {
  x: number;
  y: number;
}
interface Arrow {
  key: string;
  a: Pt;
  b: Pt;
  c: Pt;
  label: string;
  blocked: boolean;
}

/** Point on the rectangle border in the direction of `toward` from its centre. */
export function edgePoint(r: { x: number; y: number; w: number; h: number }, toward: Pt): Pt {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const sx = dx === 0 ? Infinity : r.w / 2 / Math.abs(dx);
  const sy = dy === 0 ? Infinity : r.h / 2 / Math.abs(dy);
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

/** SVG arrows between seats for every attack (opponent vs opponent included). Drawn over the seats area, never blocks clicks. */
export function CombatArrows({ flows, container, nameOf, version }: { flows: SeatFlow[]; container: RefObject<HTMLElement | null>; nameOf: (id: string) => string; version: number }) {
  const [state, setState] = useState<{ w: number; h: number; arrows: Arrow[] }>({ w: 0, h: 0, arrows: [] });
  const key = flows.map((f) => `${f.from}>${f.to}:${f.attackers.length}:${f.blocked}`).join('|');
  useEffect(() => {
    const el = container.current;
    if (!el || !flows.length) {
      setState((s) => (s.arrows.length ? { w: 0, h: 0, arrows: [] } : s));
      return;
    }
    const measure = () => {
      const base = el.getBoundingClientRect();
      const seatRect = (pid: string) => {
        const s = el.querySelector<HTMLElement>(`[data-player="${CSS.escape(pid)}"]`);
        if (!s) return null;
        const r = s.getBoundingClientRect();
        return { x: r.left - base.left + el.scrollLeft, y: r.top - base.top + el.scrollTop, w: r.width, h: r.height };
      };
      const arrows: Arrow[] = [];
      flows.forEach((f, i) => {
        const ra = seatRect(f.from);
        const rb = seatRect(f.to);
        if (!ra || !rb) return;
        const ca = { x: ra.x + ra.w / 2, y: ra.y + ra.h / 2 };
        const cb = { x: rb.x + rb.w / 2, y: rb.y + rb.h / 2 };
        // start inside the attacking seat (near its creatures), end just inside the defending seat's border
        const a = { x: ca.x, y: ra.y + Math.min(ra.h / 2, 70) };
        const edge = edgePoint(rb, a);
        const dd = Math.hypot(cb.x - edge.x, cb.y - edge.y) || 1;
        const b = { x: edge.x + ((cb.x - edge.x) / dd) * 22, y: edge.y + ((cb.y - edge.y) / dd) * 22 };
        // bow the curve sideways a little so opposite flows do not overlap
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const nx = -(b.y - a.y);
        const ny = b.x - a.x;
        const len = Math.hypot(nx, ny) || 1;
        const bow = 26 + (i % 3) * 10;
        const c = { x: mx + (nx / len) * bow, y: my + (ny / len) * bow };
        arrows.push({ key: `${f.from}>${f.to}`, a, b, c, blocked: f.blocked > 0, label: `${nameOf(f.from)} → ${nameOf(f.to)} (${f.attackers.length})` });
      });
      setState({ w: el.scrollWidth, h: el.scrollHeight, arrows });
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version, container]);
  if (!state.arrows.length) return null;
  return (
    <svg className="combat-arrows" width={state.w} height={state.h} aria-hidden="true">
      <defs>
        <marker id="cm-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" fill="#ff6b6b" />
        </marker>
      </defs>
      {state.arrows.map((a) => {
        const mid = { x: 0.25 * a.a.x + 0.5 * a.c.x + 0.25 * a.b.x, y: 0.25 * a.a.y + 0.5 * a.c.y + 0.25 * a.b.y };
        return (
          <g key={a.key}>
            <path d={`M${a.a.x},${a.a.y} Q${a.c.x},${a.c.y} ${a.b.x},${a.b.y}`} fill="none" stroke="#ff6b6b" strokeWidth={3} strokeLinecap="round" strokeDasharray={a.blocked ? '8 5' : undefined} markerEnd="url(#cm-arrow)" opacity={0.9} />
            <text x={mid.x} y={mid.y} textAnchor="middle" className="combat-arrow-label">
              {a.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ------------------------------------------------------------------ out banner ----
export function OutBanner({ me, onLeave, watching, onWatch }: { me: PlayerView; view?: GameView; onLeave(): void; watching: boolean; onWatch(): void }) {
  const why = me.status === 'conceded' ? 'You conceded.' : me.lossReason ? `You were eliminated: ${me.lossReason}.` : 'You were eliminated.';
  if (watching)
    return (
      <div className="out-chip" role="status">
        <span>You're out (watching)</span>
        <button className="btn btn-sm btn-primary" onClick={onLeave}>
          Leave table
        </button>
      </div>
    );
  return (
    <div className="out-banner" role="alertdialog" aria-labelledby="out-title">
      <div>
        <strong id="out-title">You're out</strong>
        <div className="muted small">{why} The game goes on without you.</div>
      </div>
      <div className="row gap">
        <button className="btn btn-primary" onClick={onLeave}>
          Leave table
        </button>
        <button className="btn" onClick={onWatch}>
          Keep watching
        </button>
      </div>
    </div>
  );
}
