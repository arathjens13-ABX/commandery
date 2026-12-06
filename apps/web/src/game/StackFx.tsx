// Making spells and abilities visible: a short spotlight when an opponent casts a spell, and arrows from a stack
// item to what it targets (the top item, or whichever item the pointer is over).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { GameView, StackItemView, TargetRef } from '@commandery/shared';
import { CardFrame, displayFromClient } from '../components/CardFrame';
import { useCardCache } from '../cards/store';
import { useSettings } from '../lib/settings';
import { useGame } from './ctx';
import { playerName } from './helpers';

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
  return (
    <svg className={`target-arrows ${mine ? 'target-arrows-mine' : 'target-arrows-opp'}`} aria-hidden="true">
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
            <circle className="target-ring" cx={l.b.x} cy={l.b.y} r={l.r} />
          </g>
        );
      })}
    </svg>
  );
}

// ------------------------------------------------------------- cast spotlight ----
interface Spot {
  id: string;
  who: string;
  verb: string;
  item: StackItemView;
}

/** New stack items that deserve a spotlight: opponents' spells and activated abilities (not triggers, which are frequent). */
export function newSpotlightItems(prev: Set<string>, view: GameView): StackItemView[] {
  return view.stack.filter((s) => !prev.has(s.id) && s.controller !== view.you && s.kind !== 'triggered');
}

/** An opponent's spell shows large in the middle of the table for a moment, then fades. */
export function CastSpotlight() {
  const g = useGame();
  const v = g.view;
  const on = useSettings((s) => s.castSpotlight);
  const byId = useCardCache((s) => s.byId);
  const seen = useRef<Set<string> | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const ids = new Set(v.stack.map((s) => s.id));
    if (seen.current === null) {
      seen.current = ids; // don't spotlight what was already on the stack when the table opened
      return;
    }
    const fresh = newSpotlightItems(seen.current, v);
    for (const id of ids) seen.current.add(id);
    if (!on || !fresh.length || v.status !== 'playing') return;
    const it = fresh[fresh.length - 1]!;
    const verb = it.kind === 'spell' ? (it.isCopy ? 'copies' : 'casts') : 'activates';
    setSpot({ id: it.id, who: playerName(v, it.controller), verb, item: it });
    // the timer lives outside the effect: the next view must not cancel it
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSpot((s) => (s?.id === it.id ? null : s)), 1700);
  }, [v, on]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  if (!spot) return null;
  const it = spot.item;
  const o = (it.kind === 'spell' ? v.objects[it.id] : undefined) ?? (it.sourceId ? v.objects[it.sourceId] : undefined);
  const c = it.cardId ? byId[it.cardId] : undefined;
  const d = o ? g.cardOf(o) : c ? displayFromClient(c) : { key: 'sp' + it.id, name: it.name, oracle: it.text, colors: [], faceIndex: 0 };
  const targets = it.targets.map((t) => (t.kind === 'player' ? playerName(v, t.id) : (v.objects[t.id]?.name ?? v.stack.find((s) => s.id === t.id)?.name ?? 'a target')));
  return (
    <div className="cast-spot" key={spot.id} role="status" aria-live="polite">
      <div className="cast-spot-label">
        <strong>{spot.who}</strong> {spot.verb} {it.kind === 'activated' ? `${it.name}'s ability` : it.name}
        {targets.length > 0 && <span className="cast-spot-tg"> targeting {targets.join(', ')}</span>}
      </div>
      <CardFrame d={d} size="lg" className="cast-spot-card" />
    </div>
  );
}
