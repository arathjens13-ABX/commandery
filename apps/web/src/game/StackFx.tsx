// Making spells and abilities visible: arrows from a stack item to what it targets (the top item, or whichever item the
// pointer is over), and which stack items are worth keeping in view for a moment.
import { useLayoutEffect, useState } from 'react';
import { create } from 'zustand';
import type { GameView, StackItemView, TargetRef } from '@commandery/shared';
import { useGame } from './ctx';
import { lookOf } from './spellLook';

/** The stack item under the pointer (its targets get arrows instead of the top item's). */
export const useStackHover = create<{ id: string | null; set(id: string | null): void }>((set) => ({ id: null, set: (id) => set({ id }) }));

/** Which stack item's targets to draw: the hovered one, else the top of the stack. */
export function arrowItem(view: GameView, hovered: string | null): StackItemView | null {
  const h = hovered ? view.stack.find((s) => s.id === hovered) : undefined;
  const it = h ?? view.stack[view.stack.length - 1];
  return it && it.targets.length ? it : null;
}

function targetEl(r: TargetRef): HTMLElement | null {
  if (r.kind === 'player') {
    const mat = document.querySelector<HTMLElement>(`[data-player="${CSS.escape(r.id)}"]`);
    return mat?.querySelector<HTMLElement>('.wt-life, .wt-portrait, .seat-life') ?? mat;
  }
  const id = CSS.escape(r.id);
  return document.querySelector<HTMLElement>(`[data-id="${id}"], [data-members~="${id}"], [data-stack-id="${id}"]`);
}

interface Line {
  key: string;
  a: { x: number; y: number };
  b: { x: number; y: number };
  c: { x: number; y: number };
  r: number;
}

/** Arrows from a stack item to its targets, drawn over the whole viewport. */
export function TargetArrows() {
  const g = useGame();
  const v = g.view;
  const hovered = useStackHover((s) => s.id);
  const it = arrowItem(v, hovered);
  const [lines, setLines] = useState<Line[]>([]);
  const mine = !!it && it.controller === v.you;
  const key = it ? `${it.id}:${it.targets.map((t) => t.id).join(',')}:${v.version}` : '';
  useLayoutEffect(() => {
    if (!it) {
      setLines([]);
      return;
    }
    const measure = () => {
      const src = document.querySelector<HTMLElement>(`[data-stack-id="${CSS.escape(it.id)}"]`);
      if (!src) return setLines([]);
      const sr = src.getBoundingClientRect();
      const out: Line[] = [];
      it.targets.forEach((t, i) => {
        const el = targetEl(t);
        if (!el) return;
        const tr = el.getBoundingClientRect();
        if (!tr.width) return;
        const b = { x: tr.left + tr.width / 2, y: tr.top + tr.height / 2 };
        // leave from the side of the stack card that faces the target
        const a = { x: Math.min(Math.max(b.x, sr.left + 12), sr.right - 12), y: b.y < sr.top ? sr.top : b.y > sr.bottom ? sr.bottom : sr.top + sr.height / 2 };
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const nx = -(b.y - a.y);
        const ny = b.x - a.x;
        const len = Math.hypot(nx, ny) || 1;
        const bow = 30 + (i % 3) * 14;
        out.push({ key: `${t.kind}:${t.id}`, a, b, c: { x: mx + (nx / len) * bow, y: my + (ny / len) * bow }, r: Math.max(16, Math.min(tr.width, tr.height) / 2 + 4) });
      });
      setLines(out);
    };
    measure();
    const t = setTimeout(measure, 120);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!it || !lines.length) return null;
  // coloured like the card, with a word for what happens to each target ("Destroy", "3 damage")
  const look = lookOf(v, it);
  return (
    <svg className={`target-arrows ${mine ? 'target-arrows-mine' : 'target-arrows-opp'} tg-${look.kind}`} style={{ color: look.color }} aria-hidden="true" key={it.id}>
      <defs>
        <marker id="tg-head" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" className="target-arrow-head" />
        </marker>
      </defs>
      {lines.map((l) => {
        // stop the line at the ring around the target
        const dx = l.b.x - l.c.x;
        const dy = l.b.y - l.c.y;
        const d = Math.hypot(dx, dy) || 1;
        const end = { x: l.b.x - (dx / d) * l.r, y: l.b.y - (dy / d) * l.r };
        return (
          <g key={l.key}>
            <path className="target-arrow" d={`M${l.a.x},${l.a.y} Q${l.c.x},${l.c.y} ${end.x},${end.y}`} markerEnd="url(#tg-head)" />
            {/* drawn in once when the spell is cast, then the marching line stays */}
            <path className="target-draw" pathLength={100} d={`M${l.a.x},${l.a.y} Q${l.c.x},${l.c.y} ${end.x},${end.y}`} />
            <circle className="target-ring" cx={l.b.x} cy={l.b.y} r={l.r} />
            {/* lock-on: four ticks close in on the target and keep turning slowly */}
            <g className="target-lock" style={{ transformOrigin: `${l.b.x}px ${l.b.y}px` }}>
              {[0, 90, 180, 270].map((deg) => (
                <line key={deg} x1={l.b.x} y1={l.b.y - l.r - 3} x2={l.b.x} y2={l.b.y - l.r - 11} transform={`rotate(${deg} ${l.b.x} ${l.b.y})`} />
              ))}
            </g>
            {look.verb && (
              <text className="target-verb" x={l.b.x} y={l.b.y - l.r - 16} textAnchor="middle">
                {look.verb}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

// ------------------------------------------------------------- cast spotlight ----
/** New stack items that deserve a spotlight: opponents' spells and activated abilities (not triggers, which are frequent). */
export function newSpotlightItems(prev: Set<string>, view: GameView): StackItemView[] {
  return view.stack.filter((s) => !prev.has(s.id) && s.controller !== view.you && s.kind !== 'triggered');
}

