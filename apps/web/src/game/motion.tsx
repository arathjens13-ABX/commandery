// Combat and board motion: floating damage numbers, and a "dissolve" ghost where a permanent left the battlefield.
// Attack slide and block clash are CSS (see wartable.css "combat motion"). All of it is skipped when the player
// turns animations off or the system asks for reduced motion.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { GameView, ObjectId } from '@commandery/shared';
import { useSettings } from '../lib/settings';

/** Damage marked on each permanent since the previous view (positive numbers only). */
export function damageDeltas(prev: GameView | null, next: GameView): Record<ObjectId, number> {
  const out: Record<ObjectId, number> = {};
  if (!prev || prev.gameId !== next.gameId) return out;
  for (const [id, o] of Object.entries(next.objects)) {
    if (o.zone !== 'battlefield') continue;
    const b = prev.objects[id];
    if (b && b.zone === 'battlefield' && o.damage > b.damage) out[id] = o.damage - b.damage;
  }
  return out;
}

/** Permanents on the battlefield in `prev` that are gone in `next`. */
export function leftBattlefield(prev: GameView | null, next: GameView): ObjectId[] {
  if (!prev || prev.gameId !== next.gameId) return [];
  return Object.values(prev.objects)
    .filter((o) => o.zone === 'battlefield' && next.objects[o.id]?.zone !== 'battlefield')
    .map((o) => o.id);
}

export function useMotionOn(): boolean {
  const on = useSettings((s) => s.animations);
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const m = window.matchMedia('(prefers-reduced-motion: reduce)');
    const h = () => setReduced(m.matches);
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, []);
  return on && !reduced;
}

/** Damage numbers to float over tiles, held for a moment after each view. */
export function useDamageFloat(view: GameView, on: boolean): Record<ObjectId, number> {
  const prev = useRef<GameView | null>(null);
  const [st, setSt] = useState<Record<ObjectId, number>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const d = on ? damageDeltas(prev.current, view) : {};
    prev.current = view;
    if (!Object.keys(d).length) return;
    setSt(d);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSt({}), 1300);
  }, [view, on]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return st;
}

interface Ghost {
  key: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

type Rect = { x: number; y: number; w: number; h: number };

/**
 * Where a permanent left the battlefield (died, bounced, exiled...), its tile dissolves in place.
 * Tile positions are remembered after every render, so the ghost can be drawn where the tile was.
 */
export function LeaveGhosts({ view, on }: { view: GameView; on: boolean }) {
  const rects = useRef<Map<ObjectId, Rect>>(new Map());
  const prev = useRef<GameView | null>(null);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  useLayoutEffect(() => {
    const gone = on ? leftBattlefield(prev.current, view) : [];
    // a board wipe of 30 permanents would be a blizzard of ghosts: cap it
    if (gone.length && gone.length <= 24) {
      const add: Ghost[] = [];
      for (const id of gone) {
        const r = rects.current.get(id);
        const o = prev.current?.objects[id];
        if (!r || !o) continue;
        add.push({ key: `${view.version}:${id}`, name: o.name ?? 'Card', ...r });
      }
      if (add.length) {
        setGhosts((g) => [...g, ...add]);
        setTimeout(() => setGhosts((g) => g.filter((x) => !add.includes(x))), 900);
      }
    }
    prev.current = view;
    // remember where every battlefield tile is now
    const m = new Map<ObjectId, Rect>();
    for (const el of document.querySelectorAll<HTMLElement>('.wt-field [data-id], .seat [data-id]')) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      const rect = { x: r.left, y: r.top, w: r.width, h: r.height };
      m.set(el.dataset.id!, rect);
      for (const mem of (el.dataset.members ?? '').split(' ')) if (mem) m.set(mem, rect);
    }
    rects.current = m;
  }, [view, on]);
  if (!ghosts.length) return null;
  return (
    <div className="leave-ghosts" aria-hidden>
      {ghosts.map((gh) => (
        <div key={gh.key} className="leave-ghost" style={{ left: gh.x, top: gh.y, width: gh.w, height: gh.h }}>
          <span>{gh.name}</span>
        </div>
      ))}
    </div>
  );
}
