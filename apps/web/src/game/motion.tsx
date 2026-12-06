// Board motion: floating damage numbers, a "dissolve" ghost where a permanent left the battlefield, and played
// cards flying from hand to the stack and from the stack to the battlefield.
// Attack slide and block clash are CSS (see wartable.css "combat motion"). All of it is skipped when the player
// turns animations off or the system asks for reduced motion.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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

// ------------------------------------------------------------------ card play motion ----
/** Where a played card flies from and to. */
export type FlightEnd = { kind: 'obj'; id: ObjectId } | { kind: 'stack'; id: ObjectId } | { kind: 'player'; id: string };
export interface PlayMove {
  key: string;
  name: string;
  /** Object to draw on the flying card (the new object, or the spell's card on the stack). */
  show?: ObjectId;
  from: FlightEnd;
  to: FlightEnd;
}
export interface PlayMotion {
  moves: PlayMove[];
  entered: Map<ObjectId, 'fly' | 'drop' | 'draw'>;
}

const EMPTY_MOTION: PlayMotion = { moves: [], entered: new Map() };

/**
 * What was played between two views: spells cast onto the stack, permanents that resolved or were played
 * onto the battlefield, and cards drawn into my hand. Matching is by card id because a card gets a new
 * object id each time it changes zone.
 */
export function playMotion(prev: GameView | null, next: GameView): PlayMotion {
  if (!prev || prev.gameId !== next.gameId || next.version <= prev.version) return EMPTY_MOTION;
  const moves: PlayMove[] = [];
  const entered = new Map<ObjectId, 'fly' | 'drop' | 'draw'>();
  const prevStack = new Set(prev.stack.map((s) => s.id));
  const nextStack = new Set(next.stack.map((s) => s.id));
  const usedHand = new Set<ObjectId>();
  // a card of `pid` that was in their hand before and is gone now, by card id
  const leftHand = (pid: string, cardId: string | undefined): ObjectId | undefined => {
    if (!cardId) return undefined;
    const before = prev.zones[pid]?.hand ?? [];
    const after = new Set(next.zones[pid]?.hand ?? []);
    const id = before.find((h) => !after.has(h) && !usedHand.has(h) && prev.objects[h]?.cardId === cardId);
    if (id) usedHand.add(id);
    return id;
  };
  const handShrank = (pid: string) => (next.players.find((p) => p.id === pid)?.handCount ?? 0) < (prev.players.find((p) => p.id === pid)?.handCount ?? 0);

  // 1) spells cast onto the stack
  for (const it of next.stack) {
    if (prevStack.has(it.id) || it.kind !== 'spell' || it.isCopy) continue;
    const from = it.castFrom && it.castFrom !== 'hand' ? null : leftHand(it.controller, it.cardId);
    const cmd = it.castFrom === 'command' ? prev.zones[it.controller]?.command.find((c) => prev.objects[c]?.cardId === it.cardId) : undefined;
    moves.push({
      key: `${next.version}:s:${it.id}`,
      name: it.name,
      show: it.sourceId && next.objects[it.sourceId] ? it.sourceId : undefined,
      from: from ? { kind: 'obj', id: from } : cmd ? { kind: 'obj', id: cmd } : { kind: 'player', id: it.controller },
      to: { kind: 'stack', id: it.id },
    });
  }
  // 2) permanents that arrived on the battlefield
  const resolved = prev.stack.filter((s) => s.kind === 'spell' && !nextStack.has(s.id));
  for (const p of next.players) {
    for (const id of next.zones[p.id]?.battlefield ?? []) {
      if (prev.objects[id]?.zone === 'battlefield') continue;
      const o = next.objects[id];
      if (!o) continue;
      const spell = o.cardId ? resolved.find((s) => s.cardId === o.cardId && s.controller === o.controller) : undefined;
      if (spell) {
        resolved.splice(resolved.indexOf(spell), 1);
        entered.set(id, 'fly');
        moves.push({ key: `${next.version}:r:${id}`, name: o.name ?? spell.name, show: id, from: { kind: 'stack', id: spell.id }, to: { kind: 'obj', id } });
        continue;
      }
      const h = leftHand(o.controller, o.cardId);
      if (h || (o.controller !== next.you && !o.isToken && handShrank(o.controller) && !prev.objects[id])) {
        entered.set(id, 'fly');
        moves.push({ key: `${next.version}:p:${id}`, name: o.name ?? 'Card', show: id, from: h ? { kind: 'obj', id: h } : { kind: 'player', id: o.controller }, to: { kind: 'obj', id } });
        continue;
      }
      entered.set(id, 'drop');
    }
  }
  // 3) cards that arrived in my hand
  if (next.you) {
    const before = new Set(prev.zones[next.you]?.hand ?? []);
    for (const id of next.zones[next.you]?.hand ?? []) if (!before.has(id)) entered.set(id, 'draw');
  }
  // a board wipe or a big token batch should not turn into a blizzard
  if (entered.size > 24) for (const [id, k] of [...entered]) if (k === 'drop') entered.delete(id);
  return { moves: moves.slice(0, 6), entered };
}

/** Play motion for the current view, recomputed once per view. Empty when motion is off. */
export function usePlayMotion(view: GameView, on: boolean): PlayMotion {
  const last = useRef<{ view: GameView | null; out: PlayMotion }>({ view: null, out: EMPTY_MOTION });
  if (last.current.view !== view) {
    last.current = { view, out: on ? playMotion(last.current.view, view) : EMPTY_MOTION };
  }
  return last.current.out;
}

interface Flight {
  key: string;
  name: string;
  show?: ObjectId;
  x: number;
  y: number;
  w: number;
  h: number;
  dx: number;
  dy: number;
  s: number;
}

function endSelector(e: FlightEnd): string {
  const id = CSS.escape(e.id);
  if (e.kind === 'stack') return `[data-stack-id="${id}"]`;
  if (e.kind === 'player') return `[data-player="${id}"] .wt-portrait, [data-player="${id}"]`;
  return `[data-id="${id}"], [data-members~="${id}"]`;
}

function rectOf(sel: string): Rect | null {
  const el = document.querySelector<HTMLElement>(sel);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
}

/**
 * Cards in flight: a played card travels from where it was (your hand, an opponent's seat, the stack)
 * to where it lands. Positions of the start points are remembered after every render, because the
 * card is already gone from there when the new view arrives.
 */
export function PlayFlights({ moves, render }: { moves: PlayMove[]; render(show: ObjectId | undefined, name: string): ReactNode }) {
  const mem = useRef<Map<string, Rect>>(new Map());
  const [flights, setFlights] = useState<Flight[]>([]);
  useLayoutEffect(() => {
    if (moves.length) {
      const add: Flight[] = [];
      for (const m of moves) {
        const fromKey = `${m.from.kind}:${m.from.id}`;
        const src = mem.current.get(fromKey) ?? (m.from.kind === 'player' ? rectOf(endSelector(m.from)) : null);
        const dst = rectOf(endSelector(m.to));
        if (!src || !dst) continue;
        // land as a card shape even when the target is a wide stack row
        const w = m.to.kind === 'stack' ? Math.min(dst.w, 96) : dst.w;
        const h = m.to.kind === 'stack' ? w * 1.4 : dst.h;
        const x = dst.x + (dst.w - w) / 2;
        const y = dst.y + (dst.h - h) / 2;
        add.push({ key: m.key, name: m.name, show: m.show, x, y, w, h, dx: src.x + src.w / 2 - (x + w / 2), dy: src.y + src.h / 2 - (y + h / 2), s: Math.max(0.3, Math.min(2.2, src.w / w)) });
      }
      if (add.length) {
        setFlights((f) => [...f, ...add]);
        setTimeout(() => setFlights((f) => f.filter((x) => !add.includes(x))), 760);
      }
    }
  }, [moves]);
  // remember where everything is now, for the next view's flights
  useLayoutEffect(() => {
    const m = new Map<string, Rect>();
    for (const el of document.querySelectorAll<HTMLElement>('[data-id], [data-stack-id]')) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      const rect = { x: r.left, y: r.top, w: r.width, h: r.height };
      if (el.dataset.stackId) m.set(`stack:${el.dataset.stackId}`, rect);
      if (el.dataset.id) m.set(`obj:${el.dataset.id}`, rect);
    }
    mem.current = m;
  });
  if (!flights.length) return null;
  return (
    <div className="play-flights" aria-hidden>
      {flights.map((f) => (
        <div key={f.key} className="play-flight" style={{ left: f.x, top: f.y, width: f.w, height: f.h, ['--dx' as string]: `${f.dx}px`, ['--dy' as string]: `${f.dy}px`, ['--s' as string]: f.s }}>
          {render(f.show, f.name)}
        </div>
      ))}
    </div>
  );
}
