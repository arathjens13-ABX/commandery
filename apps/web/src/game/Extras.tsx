// Round-2 table extras: event ticker (what happened while the game advanced), who fights whom, "you're out" banner.
import { useEffect, useState, type RefObject } from 'react';
import type { GameView, PlayerView } from '@commandery/shared';
import { type AttackLine } from './combat';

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
  /** A blocker's line rather than an attack. */
  block: boolean;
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

type Box = { x: number; y: number; w: number; h: number };
const centre = (r: Box): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
/** More separate attackers than this at one player would be a tangle: they share one line from the middle of the board. */
const OWN_LINES = 8;

/** Who fights whom, drawn on the boards: a red arrow from each attacker to what it attacks, and once creatures block, a blue
 *  line with a shield from each blocker to the attacker it stops. Blocked attackers lose their arrow. Never blocks clicks. */
export function CombatLines({ lines, container, version }: { lines: AttackLine[]; container: RefObject<HTMLElement | null>; version: number }) {
  const [state, setState] = useState<{ w: number; h: number; arrows: Arrow[] }>({ w: 0, h: 0, arrows: [] });
  const key = lines.map((l) => `${l.attacker}>${l.target.id}:${l.blockedBy.join(',')}`).join('|');
  useEffect(() => {
    const el = container.current;
    if (!el || !lines.length) {
      setState((s) => (s.arrows.length ? { w: 0, h: 0, arrows: [] } : s));
      return;
    }
    const measure = () => {
      const base = el.getBoundingClientRect();
      const box = (sel: string): (Box & { el: HTMLElement }) | null => {
        const s = el.querySelector<HTMLElement>(sel);
        const r = s?.getBoundingClientRect();
        return s && r?.width ? { el: s, x: r.left - base.left + el.scrollLeft, y: r.top - base.top + el.scrollTop, w: r.width, h: r.height } : null;
      };
      const card = (id: string) => box(`.tile[data-id="${CSS.escape(id)}"], .tile[data-members~="${CSS.escape(id)}"]`);
      const seat = (pid: string) => box(`.nx-seat[data-player="${CSS.escape(pid)}"]`) ?? box(`[data-player="${CSS.escape(pid)}"]`);
      const arrows = new Map<string, Arrow>();
      const add = (k: string, a: Pt, b: Pt, bow: number, block: boolean) => {
        const nx = -(b.y - a.y);
        const ny = b.x - a.x;
        const len = Math.hypot(nx, ny) || 1;
        arrows.set(k, { key: k, a, b, c: { x: (a.x + b.x) / 2 + (nx / len) * bow, y: (a.y + b.y) / 2 + (ny / len) * bow }, block });
      };
      const open = new Map<string, AttackLine[]>();
      for (const l of lines) if (!l.blockedBy.length && l.from && l.to) open.set(`${l.from}>${l.target.id}`, [...(open.get(`${l.from}>${l.target.id}`) ?? []), l]);
      for (const [k, ls] of open) {
        const target = ls[0]!.target.kind === 'player' ? null : card(ls[0]!.target.id);
        const def = target ?? seat(ls[0]!.to!);
        if (!def) continue;
        const from = new Map(ls.map((l) => [l.attacker, card(l.attacker)] as const));
        const tiles = [...new Map([...from.values()].filter((x) => x !== null).map((x) => [x.el, x])).values()];
        const board = seat(ls[0]!.from!);
        const goal = centre(def);
        const own = tiles.length > 0 && tiles.length <= OWN_LINES;
        // opponents sit side by side: go under the row of creatures instead of across every card in it
        if (own && !target && board && board.y < def.y + def.h && def.y < board.y + board.h) {
          const right = def.x > board.x;
          tiles.forEach((t, i) => {
            const a = { x: t.x + t.w / 2, y: t.y + t.h };
            const b = { x: right ? def.x + 22 : def.x + def.w - 22, y: a.y + 26 + i * 9 };
            arrows.set(`${k}:${i}`, { key: `${k}:${i}`, a, b, c: { x: a.x + (b.x - a.x) * 0.3, y: b.y + 14 }, block: false });
          });
          continue;
        }
        const starts: Pt[] = own ? tiles.map((t) => edgePoint(t, goal)) : board ? [{ x: board.x + board.w / 2, y: board.y + Math.min(board.h / 2, 70) }] : [];
        starts.forEach((a, i) => {
          // to the card itself, or just inside the border of the player's board
          const e = edgePoint(def, a);
          const d = Math.hypot(goal.x - e.x, goal.y - e.y) || 1;
          add(`${k}:${i}`, a, target ? e : { x: e.x + ((goal.x - e.x) / d) * 22, y: e.y + ((goal.y - e.y) / d) * 22 }, starts.length > 1 ? 14 : 26, false);
        });
      }
      for (const l of lines) for (const b of l.blockedBy) {
        const from = card(b);
        const to = card(l.attacker);
        if (!from || !to) continue;
        const [x, y] = [centre(from), centre(to)];
        // edge to edge, so the cards and their labels stay readable
        add(`${b}>${l.attacker}`, edgePoint(from, y), edgePoint(to, x), 0, true);
      }
      setState({ w: el.scrollWidth, h: el.scrollHeight, arrows: [...arrows.values()] });
    };
    measure();
    // creatures lunge when they attack and block: measure again once they stand still
    const later = [500, 1000].map((ms) => setTimeout(measure, ms));
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    el.addEventListener('scroll', measure, true);
    return () => {
      later.forEach(clearTimeout);
      ro?.disconnect();
      window.removeEventListener('resize', measure);
      el.removeEventListener('scroll', measure, true);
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
      {state.arrows.map(({ key: k, a, b, c, block }) => {
        const d = `M${a.x},${a.y} Q${c.x},${c.y} ${b.x},${b.y}`;
        if (!block) return <path key={k} className="cl-attack" d={d} markerEnd="url(#cm-arrow)" />;
        // near the blocker, where the lines of several blockers are still apart
        const m = { x: a.x + (b.x - a.x) * 0.2, y: a.y + (b.y - a.y) * 0.2 };
        return (
          <g key={k} className="cl-block">
            <path className="cl-under" d={d} />
            <path className="cl-line" pathLength={100} d={d} />
            <circle cx={b.x} cy={b.y} r={5} />
            <path className="cl-shield" transform={`translate(${m.x} ${m.y})`} d="M0 -13 L11 -9 V0 C11 7 6 11 0 14 C-6 11 -11 7 -11 0 V-9 Z" />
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
