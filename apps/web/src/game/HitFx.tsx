// Hits with a source, one beat at a time. Each damage or life change in a view update becomes a beat:
// a streak from whatever dealt it to its target, an impact burst, a big number, the mat jolting, and the
// life total counting down (or up) instead of snapping. Beats play in log order with a short gap that
// shrinks when many are waiting, so a big combat reads as separate hits. Only runs with animations on
// and no reduced-motion request; otherwise the table keeps its plain number pops.
import { useEffect, useLayoutEffect, useRef } from 'react';
import { create } from 'zustand';
import type { GameView, ObjectId, PlayerId, PlayerView } from '@commandery/shared';
import { beatGap, hitsBetween, MAX_QUEUE, type Hit, type HitSource, type HitTarget } from './hits';

// ------------------------------------------------------------------ shown life ----
/** Life totals held back while their hits are still queued, so the number drains with the beat. */
export const useShownLife = create<{ life: Record<PlayerId, number>; put(pid: PlayerId, n: number | undefined): void; clear(): void }>((set) => ({
  life: {},
  put: (pid, n) =>
    set((s) => {
      const life = { ...s.life };
      if (n === undefined) delete life[pid];
      else life[pid] = n;
      return { life };
    }),
  clear: () => set({ life: {} }),
}));

/** The life total to draw for a player right now (the held-back one while a hit is on its way). */
export function useLifeShown(p: PlayerView): number {
  const held = useShownLife((s) => s.life[p.id]);
  return held ?? p.life;
}

// ------------------------------------------------------------------ geometry ----
type Rect = { x: number; y: number; w: number; h: number };
/** A point on the table: looked up live when the beat plays, else where it was last seen. */
interface Anchor {
  sel?: string;
  rect?: Rect;
}

const esc = (s: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s);
const objSel = (id: ObjectId) => `[data-id="${esc(id)}"], [data-members~="${esc(id)}"]`;
const lifeSel = (pid: PlayerId) => `[data-player="${esc(pid)}"] .wt-life, [data-player="${esc(pid)}"] .life, [data-player="${esc(pid)}"] .opp-life`;

function rectOf(el: Element): Rect | undefined {
  const r = el.getBoundingClientRect();
  return r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : undefined;
}
function findEl(sel: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(sel)) if (el.getBoundingClientRect().width) return el;
  return null;
}
function resolve(a: Anchor | null): Rect | undefined {
  if (!a) return undefined;
  const el = a.sel ? findEl(a.sel) : null;
  return (el && rectOf(el)) || a.rect;
}

/** Where each tile and stack item was after the last render (things that died or resolved are gone from the DOM). */
interface Seen {
  byId: Map<string, Rect>;
  byName: Map<string, Rect>;
}
function snapshot(): Seen {
  const byId = new Map<string, Rect>();
  const byName = new Map<string, Rect>();
  for (const el of document.querySelectorAll<HTMLElement>('[data-id]')) {
    const r = rectOf(el);
    if (!r) continue;
    byId.set(el.dataset.id!, r);
    for (const m of (el.dataset.members ?? '').split(' ')) if (m) byId.set(m, r);
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-stack-id]')) {
    const r = rectOf(el);
    if (!r) continue;
    byId.set(el.dataset.stackId!, r);
    if (el.dataset.stackSource) byId.set(el.dataset.stackSource, r);
    if (el.dataset.stackName) byName.set(el.dataset.stackName, r);
  }
  return { byId, byName };
}

function sourceAnchor(src: HitSource | undefined, view: GameView, seen: Seen): Anchor | null {
  if (!src) return null;
  if (src.kind === 'object') {
    const o = view.objects[src.id];
    const live = o?.zone === 'battlefield' ? objSel(src.id) : `[data-stack-id="${esc(src.id)}"], [data-stack-source="${esc(src.id)}"]`;
    const rect = seen.byId.get(src.id);
    return rect || findEl(live) ? { sel: live, rect } : null;
  }
  // a spell that just resolved is logged by name: where its stack item was, else a permanent of that name
  const st = seen.byName.get(src.name);
  if (st) return { rect: st };
  const perm = Object.values(view.objects).find((o) => o.zone === 'battlefield' && o.name === src.name);
  if (perm) return { sel: objSel(perm.id), rect: seen.byId.get(perm.id) };
  const onStack = view.stack.find((s) => s.name === src.name);
  if (onStack) return { sel: `[data-stack-id="${esc(onStack.id)}"]` };
  return null;
}

function targetAnchor(to: HitTarget, seen: Seen): Anchor {
  if (to.kind === 'player') return { sel: lifeSel(to.id) };
  return { sel: objSel(to.id), rect: seen.byId.get(to.id) };
}

// ------------------------------------------------------------------ drawing ----
interface Beat {
  hit: Hit;
  from: Anchor | null;
  to: Anchor;
}

const COLORS = { spell: '#ff8a4c', combat: 'var(--wt-ember, #f0708f)', gain: 'var(--teal, #5fe0c8)', loss: '#ff5a7a' };
const NS = 'http://www.w3.org/2000/svg';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function el(layer: HTMLElement, cls: string, x: number, y: number, text = ''): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  d.style.left = `${x}px`;
  d.style.top = `${y}px`;
  d.textContent = text;
  layer.appendChild(d);
  return d;
}
const mid = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** A glowing streak along a gentle curve from a to b; resolves when the head lands. */
async function streak(layer: HTMLElement, svg: SVGSVGElement, a: Rect, b: Rect, color: string, ms: number): Promise<void> {
  const p0 = mid(a);
  const p1 = mid(b);
  const nx = -(p1.y - p0.y);
  const ny = p1.x - p0.x;
  const len = Math.hypot(nx, ny) || 1;
  const bow = Math.min(70, len * 0.16);
  const c = { x: (p0.x + p1.x) / 2 + (nx / len) * bow, y: (p0.y + p1.y) / 2 + (ny / len) * bow };
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', `M${p0.x},${p0.y} Q${c.x},${c.y} ${p1.x},${p1.y}`);
  path.setAttribute('class', 'hit-trail');
  path.style.stroke = color;
  svg.appendChild(path);
  const L = path.getTotalLength?.() ?? len;
  path.style.strokeDasharray = `${L * 0.35} ${L * 2}`;
  const head = el(layer, 'hit-head', p0.x, p0.y);
  head.style.setProperty('--c', color);
  const kf: Keyframe[] = [];
  for (let i = 0; i <= 12; i++) {
    const q = path.getPointAtLength ? path.getPointAtLength((L * i) / 12) : { x: p0.x + ((p1.x - p0.x) * i) / 12, y: p0.y + ((p1.y - p0.y) * i) / 12 };
    kf.push({ left: `${q.x}px`, top: `${q.y}px` });
  }
  path.animate([{ strokeDashoffset: L * 0.35 }, { strokeDashoffset: -L }], { duration: ms + 180, easing: 'cubic-bezier(.5,0,.6,1)', fill: 'forwards' }).finished.then(() => path.remove(), () => path.remove());
  await head.animate(kf, { duration: ms, easing: 'cubic-bezier(.5,0,.9,.6)', fill: 'forwards' }).finished.catch(() => undefined);
  head.remove();
}

function burst(layer: HTMLElement, r: Rect, color: string, big: boolean): void {
  const c = mid(r);
  const ring = el(layer, 'hit-ring', c.x, c.y);
  ring.style.borderColor = color;
  const size = Math.max(r.w, r.h) * (big ? 2.2 : 1.6);
  ring.animate([{ width: '10px', height: '10px', opacity: 1 }, { width: `${size}px`, height: `${size}px`, opacity: 0 }], { duration: 520, easing: 'ease-out' }).finished.then(() => ring.remove(), () => ring.remove());
  const n = big ? 10 : 7;
  for (let i = 0; i < n; i++) {
    const s = el(layer, 'hit-spark', c.x, c.y);
    s.style.setProperty('--c', color);
    const an = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const d = Math.max(r.w, r.h) * 0.55 + Math.random() * 26;
    s.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${Math.cos(an) * d}px, ${Math.sin(an) * d}px) scale(.3)`, opacity: 0 }], { duration: 460 + Math.random() * 200, easing: 'cubic-bezier(.1,.8,.3,1)' }).finished.then(() => s.remove(), () => s.remove());
  }
}

function floatNum(layer: HTMLElement, r: Rect, text: string, cls: string, above: boolean): void {
  // over a life orb the number would cover the total it changes, so it rises from just above it
  const c = mid(r);
  const f = el(layer, `hit-num ${cls}`, c.x, above ? r.y - 14 : c.y, text);
  f.animate(
    [
      { opacity: 0, transform: 'translateY(10px) scale(.5)' },
      { opacity: 1, transform: 'scale(1.25)', offset: 0.15 },
      { opacity: 1, transform: 'scale(1)', offset: 0.3 },
      { opacity: 1, transform: 'translateY(-22px)', offset: 0.75 },
      { opacity: 0, transform: 'translateY(-40px)' },
    ],
    { duration: 1250, easing: 'ease-out' },
  ).finished.then(() => f.remove(), () => f.remove());
}

function jolt(target: Element | null, amt: number): void {
  target?.animate(
    [{ transform: 'none' }, { transform: `translate(${-amt}px, 2px)` }, { transform: `translate(${amt}px, -2px)` }, { transform: `translate(${-amt / 2}px, 1px)` }, { transform: 'none' }],
    { duration: 340, easing: 'ease-out', composite: 'add' },
  );
}

function lunge(src: Element | null, from: Rect, to: Rect): Promise<void> {
  if (!src) return Promise.resolve();
  const a = mid(from);
  const b = mid(to);
  return src
    .animate([{ transform: 'none' }, { transform: `translate(${(b.x - a.x) * 0.16}px, ${(b.y - a.y) * 0.16}px) scale(1.05)`, offset: 0.45 }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.5,0,.3,1)', composite: 'add' })
    .finished.then(() => undefined, () => undefined);
}

// ------------------------------------------------------------------ life drain ----
/** Ease each held-back life total toward its target, one frame at a time. */
class LifeDrain {
  target = new Map<PlayerId, number>();
  pending = new Map<PlayerId, number>();
  raf = 0;
  hold(pid: PlayerId, start: number): void {
    if (useShownLife.getState().life[pid] === undefined) {
      useShownLife.getState().put(pid, start);
      this.target.set(pid, start);
    }
    this.pending.set(pid, (this.pending.get(pid) ?? 0) + 1);
  }
  step(pid: PlayerId, delta: number): void {
    const cur = this.target.get(pid) ?? useShownLife.getState().life[pid];
    if (cur !== undefined) this.target.set(pid, cur + delta);
    this.kick();
  }
  done(pid: PlayerId): void {
    this.pending.set(pid, (this.pending.get(pid) ?? 1) - 1);
    this.kick();
  }
  kick(): void {
    if (!this.raf) this.raf = requestAnimationFrame(this.tick);
  }
  tick = (): void => {
    this.raf = 0;
    const st = useShownLife.getState();
    let busy = false;
    for (const [pid, t] of this.target) {
      const cur = st.life[pid];
      if (cur === undefined) continue;
      if (cur !== t) {
        const diff = t - cur;
        st.put(pid, cur + Math.sign(diff) * Math.max(1, Math.round(Math.abs(diff) * 0.18)));
        busy = true;
      } else if ((this.pending.get(pid) ?? 0) <= 0) {
        st.put(pid, undefined); // caught up: show the real total again
        this.target.delete(pid);
        this.pending.delete(pid);
      } else busy = true;
    }
    if (busy) this.raf = requestAnimationFrame(this.tick);
  };
  reset(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.target.clear();
    this.pending.clear();
    useShownLife.getState().clear();
  }
}

// ------------------------------------------------------------------ component ----
export function HitFx({ view, on }: { view: GameView; on: boolean }) {
  const layer = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const prev = useRef<GameView | null>(null);
  const lastSeq = useRef(0);
  const seen = useRef<Seen>({ byId: new Map(), byName: new Map() });
  const queue = useRef<Beat[]>([]);
  const running = useRef(false);
  const drain = useRef(new LifeDrain());

  useLayoutEffect(() => {
    const maxSeq = view.log.reduce((m, e) => Math.max(m, e.seq), 0);
    const before = prev.current;
    prev.current = view;
    if (!on || !before || before.gameId !== view.gameId) {
      lastSeq.current = maxSeq;
      seen.current = snapshot();
      return;
    }
    const hits = hitsBetween(before, view, lastSeq.current);
    lastSeq.current = Math.max(lastSeq.current, maxSeq);
    for (const hit of hits) {
      if (hit.to.kind === 'player' && hit.life) {
        const was = before.players.find((p) => p.id === hit.to.id)?.life;
        if (was !== undefined) drain.current.hold(hit.to.id, was);
      }
      queue.current.push({ hit, from: sourceAnchor(hit.src, view, seen.current), to: targetAnchor(hit.to, seen.current) });
    }
    // far behind (bots trading blows fast): apply the oldest beats at once instead of replaying them all
    while (queue.current.length > MAX_QUEUE) {
      const b = queue.current.shift()!;
      if (b.hit.to.kind === 'player' && b.hit.life) {
        drain.current.step(b.hit.to.id, b.hit.life);
        drain.current.done(b.hit.to.id);
      }
    }
    seen.current = snapshot();
    if (queue.current.length && !running.current) void pump();
  }, [view, on]);

  useEffect(() => {
    if (!on) {
      queue.current = [];
      drain.current.reset();
    }
  }, [on]);
  useEffect(() => {
    const d = drain.current;
    return () => d.reset();
  }, []);

  async function pump(): Promise<void> {
    running.current = true;
    try {
      while (queue.current.length) {
        const b = queue.current.shift()!;
        await play(b);
        await sleep(beatGap(queue.current.length + 1));
      }
    } finally {
      running.current = false;
    }
  }

  async function play(b: Beat): Promise<void> {
    const L = layer.current;
    const S = svg.current;
    const { hit } = b;
    const pid = hit.to.kind === 'player' ? hit.to.id : null;
    const finish = () => {
      if (pid && hit.life) drain.current.done(pid);
    };
    const to = resolve(b.to);
    if (!L || !S || !to) {
      if (pid && hit.life) drain.current.step(pid, hit.life);
      return finish();
    }
    const color = hit.kind === 'gain' ? COLORS.gain : hit.combat ? COLORS.combat : hit.kind === 'loss' && !hit.src ? COLORS.loss : COLORS.spell;
    const from = resolve(b.from);
    if (from && Math.hypot(mid(from).x - mid(to).x, mid(from).y - mid(to).y) > 20) {
      if (hit.combat && b.from?.sel) await lunge(findEl(b.from.sel), from, to);
      await streak(L, S, from, to, color, hit.combat ? 300 : 400);
    }
    // impact
    const big = hit.to.kind === 'player';
    if (hit.kind !== 'gain' || hit.src) burst(L, to, color, big);
    const sign = hit.kind === 'gain' ? '+' : '−';
    floatNum(L, to, `${sign}${hit.amount}`, hit.kind === 'gain' ? 'hit-num-gain' : big ? 'hit-num-big' : '', big);
    if (hit.kind !== 'gain') {
      const tgtEl = b.to.sel ? findEl(b.to.sel) : null;
      jolt(tgtEl, big ? 6 : 4);
      if (pid) {
        const mat = document.querySelector(`[data-player="${esc(pid)}"]`);
        jolt(mat, 3);
        mat?.animate([{ boxShadow: 'inset 0 0 0 2px var(--wt-ember, #f0708f), inset 0 0 40px color-mix(in srgb, var(--wt-ember, #f0708f) 40%, transparent)' }, { boxShadow: 'inset 0 0 0 0 transparent' }], { duration: 700, easing: 'ease-out' });
      }
    } else {
      const tgtEl = b.to.sel ? findEl(b.to.sel) : null;
      tgtEl?.animate([{ boxShadow: '0 0 0 3px var(--teal, #5fe0c8), 0 0 26px var(--teal, #5fe0c8)' }, { boxShadow: '0 0 0 0 transparent' }], { duration: 900, easing: 'ease-out' });
    }
    if (pid && hit.life) drain.current.step(pid, hit.life);
    finish();
  }

  return (
    <div className="hit-fx" ref={layer} aria-hidden>
      <svg ref={svg} />
    </div>
  );
}

/** A player's life total as text, held back while a hit is on its way. */
export function ShownLife({ p }: { p: PlayerView }) {
  return <>{useLifeShown(p)}</>;
}
