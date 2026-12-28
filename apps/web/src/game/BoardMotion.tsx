// The battlefield in motion: rows glide instead of snapping when cards arrive or leave, cards that leave
// go somewhere you can see (dying cards crack and drop into the graveyard, exile burns away, bounced
// cards fly back to the hand), lands turn with a little settle and send their mana to the pool or the
// stack, and the untap step ripples across the board. A board wipe sends a shock wave out from the spell
// and breaks each card as it passes; attackers charge their target and blockers step in to meet them. Only with animations on and no reduced-motion request.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CardView, GameView, ObjectId, PlayerId } from '@commandery/shared';
import { seatColor } from './LaneTable';
import { momentsBetween } from './moments';
import { playMoments } from './momentFx';
import { claims } from './action/claims';
import { blocksBetween, chargesBetween, exitsBetween, isWipe, manaBetween, tapsBetween, type Exit, type ExitDest } from './boardFlow';

/** A box on screen; `chip` marks a text-only tile (drawn as a name, never turned when tapped). */
type Rect = { x: number; y: number; w: number; h: number; chip?: boolean };

const esc = (s: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s);
const TILE = '.seats .tile[data-id], .nx-boards .tile[data-id]';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const mid = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

export function rectOf(el: Element | null): Rect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
}
/** First visible match, trying each comma-separated selector in order. */
export function findEl(sel: string): HTMLElement | null {
  for (const part of sel.split(', ')) for (const el of document.querySelectorAll<HTMLElement>(part)) if (el.getBoundingClientRect().width) return el;
  return null;
}
export function tileEl(id: ObjectId): HTMLElement | null {
  return findEl(`.tile[data-id="${esc(id)}"], .tile[data-members~="${esc(id)}"]`);
}

/** Where a card that left lands: its owner's pile for that zone (my seat and opponents' seats draw them differently). */
export function pileSelector(owner: PlayerId, dest: ExitDest, you: PlayerId | null): string {
  const s = `[data-player="${esc(owner)}"]`;
  switch (dest) {
    case 'graveyard':
      return `${s} .zpile-gy, ${s} .nx-stat[aria-label^="Graveyard"], ${s}`;
    case 'exile':
      return `${s} .zpile-ex, ${s} .nx-stat[aria-label^="Exile"], ${s}`;
    case 'library':
      return `${s} .zpile-lib, ${s} .nx-stat[aria-label^="Library"], ${s}`;
    case 'hand':
      return owner === you ? `.nx-hand .wt-hand, ${s}` : `${s} .nx-stat[aria-label^="Cards in hand"], ${s} .wt-portrait, ${s}`;
    case 'command':
      return `${s} .cz, ${s} .wt-portrait, ${s}`;
    default:
      return s;
  }
}

/** Snapshot of where every battlefield tile is, keyed by object id (group members share their tile's rect),
 *  plus each stack item under `stack:<id>` (a wipe's shock wave starts where its spell was). */
let lastSeen: Map<ObjectId, Rect> = new Map();
/** Where everything was before the update that is being drawn. */
export const placesBefore = (): ReadonlyMap<ObjectId, Rect> => lastSeen;

function snapshot(): Map<ObjectId, Rect> {
  const m = new Map<ObjectId, Rect>();
  for (const el of document.querySelectorAll<HTMLElement>('[data-stack-id]')) {
    const r = rectOf(el);
    if (r) m.set(`stack:${el.dataset.stackId}`, r);
  }
  for (const el of document.querySelectorAll<HTMLElement>(TILE)) {
    const r0 = rectOf(el);
    if (!r0) continue;
    const r: Rect = { ...r0, chip: el.classList.contains('tile-chip') };
    m.set(el.dataset.id!, r);
    for (const id of (el.dataset.members ?? '').split(' ')) if (id) m.set(id, r);
  }
  return m;
}

// ------------------------------------------------------------------ small effects ----
function bit(layer: HTMLElement, cls: string, x: number, y: number): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  d.style.left = `${x}px`;
  d.style.top = `${y}px`;
  layer.appendChild(d);
  return d;
}
const gone = (d: Element) => () => d.remove();

/** Shards thrown off a breaking card, falling with a bit of gravity. */
function shards(layer: HTMLElement, r: Rect, n: number): void {
  const c = mid(r);
  for (let i = 0; i < n; i++) {
    const s = bit(layer, 'bm-shard', c.x + (Math.random() - 0.5) * r.w * 0.6, c.y + (Math.random() - 0.5) * r.h * 0.6);
    const an = Math.random() * Math.PI * 2;
    const d = r.w * (0.5 + Math.random() * 0.7);
    const dx = Math.cos(an) * d;
    const dy = Math.sin(an) * d * 0.6;
    s.animate(
      [
        { transform: 'translate(0,0) rotate(0deg)', opacity: 1 },
        { transform: `translate(${dx * 0.7}px, ${dy * 0.7 - 18}px) rotate(${180 + Math.random() * 180}deg)`, opacity: 1, offset: 0.45 },
        { transform: `translate(${dx}px, ${dy + 40}px) rotate(${360 + Math.random() * 200}deg)`, opacity: 0 },
      ],
      { duration: 650 + Math.random() * 300, easing: 'cubic-bezier(.2,.6,.5,1)' },
    ).finished.then(gone(s), gone(s));
  }
}

function embers(layer: HTMLElement, r: Rect, n: number): void {
  for (let i = 0; i < n; i++) {
    const s = bit(layer, 'bm-ember', r.x + Math.random() * r.w, r.y + r.h * (0.25 + Math.random() * 0.75));
    s.animate([{ opacity: 0, transform: 'none' }, { opacity: 1, offset: 0.2 }, { opacity: 0, transform: `translate(${(Math.random() - 0.5) * 30}px, ${-50 - Math.random() * 70}px) scale(.4)` }], {
      duration: 800 + Math.random() * 400,
      delay: Math.random() * 300,
      easing: 'ease-out',
    }).finished.then(gone(s), gone(s));
  }
}

function ring(layer: HTMLElement, r: Rect, color: string): void {
  const c = mid(r);
  const d = bit(layer, 'bm-ring', c.x, c.y);
  d.style.borderColor = color;
  const s = Math.min(140, Math.max(r.w, r.h) * 2.2);
  d.animate([{ width: '8px', height: '8px', opacity: 1 }, { width: `${s}px`, height: `${s}px`, opacity: 0 }], { duration: 520, easing: 'ease-out' }).finished.then(gone(d), gone(d));
}

function jolt(el: Element | null, amt: number): void {
  amt *= SHAKE;
  el?.animate([{ translate: '0 0' }, { translate: `${-amt}px ${amt / 2}px` }, { translate: `${amt}px ${-amt / 2}px` }, { translate: `${-amt / 2}px 0` }, { translate: '0 0' }], { duration: 300, easing: 'ease-out', composite: 'add' });
}

/** The whole table shakes and flashes (a wipe, a huge hit). */
/** Shakes are kept gentle (AGR, Dec 27: "tone down the screen shake"): every shake is scaled by this, and a new
 * table shake within 600ms of the last one only flashes, so blows in a row don't pile up into a long rattle. */
export const SHAKE = 0.5;
let lastQuake = 0;

export function quake(amt: number, color = '#fff'): void {
  const root = document.querySelector('.table-root');
  const now = performance.now();
  const shake = now - lastQuake > 600;
  if (shake) lastQuake = now;
  amt *= SHAKE;
  // the parts of the table shake, not the table: moving that would take the layers fixed to the window with it, and
  // everything flying over the table would jump down by the height of the header
  if (shake) for (const part of root?.children ?? []) if (getComputedStyle(part).position !== 'fixed') part.animate(
    [{ translate: '0 0' }, { translate: `${-amt}px ${amt * 0.6}px` }, { translate: `${amt * 0.8}px ${-amt * 0.5}px` }, { translate: `${-amt * 0.5}px ${amt * 0.3}px` }, { translate: `${amt * 0.3}px 0` }, { translate: '0 0' }],
    { duration: 460, easing: 'ease-out', composite: 'add' },
  );
  const f = document.createElement('div');
  f.className = 'bm-flash';
  f.style.background = `radial-gradient(circle at 50% 45%, color-mix(in srgb, ${color} 55%, transparent), transparent 70%)`;
  document.querySelector('.bm-layer')?.appendChild(f);
  f.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 0 }], { duration: 520, easing: 'ease-out' }).finished.then(gone(f), gone(f));
}

/** A shock wave rolling out across the table from one point. */
function wave(layer: HTMLElement, at: { x: number; y: number }, reach: number, ms: number): void {
  for (const [cls, lag] of [['bm-wave', 0], ['bm-wave bm-wave-2', 110]] as const) {
    const d = bit(layer, cls, at.x, at.y);
    d.animate([{ width: '20px', height: '20px', opacity: 1 }, { opacity: 0.9, offset: 0.7 }, { width: `${reach * 2}px`, height: `${reach * 2}px`, opacity: 0 }], { duration: ms, delay: lag, easing: 'linear', fill: 'backwards' }).finished.then(gone(d), gone(d));
  }
  const core = bit(layer, 'bm-wave-core', at.x, at.y);
  core.animate([{ transform: 'scale(.2)', opacity: 1 }, { transform: 'scale(1.6)', opacity: 0 }], { duration: 480, easing: 'ease-out' }).finished.then(gone(core), gone(core));
}

/** Sparks where two creatures meet. */
function clash(layer: HTMLElement, at: { x: number; y: number }, color: string): void {
  const c = bit(layer, 'bm-clash', at.x, at.y);
  c.style.setProperty('--c', color);
  c.animate([{ transform: 'scale(.2) rotate(0deg)', opacity: 1 }, { transform: 'scale(2.2) rotate(60deg)', opacity: 0 }], { duration: 440, easing: 'ease-out' }).finished.then(gone(c), gone(c));
  const r = bit(layer, 'bm-ring', at.x, at.y);
  r.style.borderColor = color;
  r.animate([{ width: '10px', height: '10px', opacity: 1, borderWidth: '4px' }, { width: '150px', height: '150px', opacity: 0, borderWidth: '1px' }], { duration: 460, easing: 'ease-out' }).finished.then(gone(r), gone(r));
  for (let i = 0; i < 14; i++) {
    const s = bit(layer, 'bm-spark', at.x, at.y);
    s.style.setProperty('--c', color);
    const an = (i / 14) * Math.PI * 2 + Math.random() * 0.5;
    const d = 40 + Math.random() * 50;
    s.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${Math.cos(an) * d}px, ${Math.sin(an) * d}px) scale(.3)`, opacity: 0 }], { duration: 380 + Math.random() * 160, easing: 'cubic-bezier(.1,.8,.3,1)' }).finished.then(gone(s), gone(s));
  }
}

function bump(el: Element | null): void {
  el?.animate([{ scale: '1' }, { scale: '1.22' }, { scale: '1' }], { duration: 420, easing: 'cubic-bezier(.3,1.6,.5,1)', composite: 'add' });
}

// ------------------------------------------------------------------ a card that left ----
interface Ghost {
  key: string;
  o: CardView;
  rect: Rect;
  exit: Exit;
  /** false when many leave at once: lighter, no seat shake. */
  big: boolean;
  /** broken by a wipe's shock wave: breaks when the wave reaches it, then goes to its pile. */
  wiped?: boolean;
  delay: number;
  /** Stays in sight while it waits: the spell that takes it is still on its way. */
  held?: boolean;
}

function ExitGhost({ g, layer, you, done, render }: { g: Ghost; layer: HTMLElement | null; you: PlayerId | null; done(key: string): void; render(o: CardView): ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !layer) return void done(g.key);
    let live = true;
    const run = async () => {
      if (g.held) el.style.opacity = '1';
      if (g.delay) await sleep(g.delay);
      const { dest, owner } = g.exit;
      const r = g.rect;
      const pile = findEl(pileSelector(owner, dest, you));
      const to = rectOf(pile);
      const toward = (k: number, extra = '') => {
        if (!to) return `translate(0px, ${-20 * k}px)${extra}`;
        const a = mid(r);
        const b = mid(to);
        return `translate(${(b.x - a.x) * k}px, ${(b.y - a.y) * k - (k > 0 && k < 1 ? 46 : 0)}px)${extra}`;
      };
      const endScale = to ? Math.max(0.22, Math.min(1, to.h / r.h)) : 0.6;
      el.style.opacity = '1';
      if (dest === 'graveyard' || dest === 'gone') {
        // white flash, crack, grey; then it drops into the graveyard (a token just shatters where it was)
        await el.animate([{ filter: 'none', transform: 'none' }, { filter: 'brightness(2.4)', transform: 'scale(1.07)' }, { filter: 'grayscale(1) brightness(.6)', transform: 'scale(1)' }], { duration: g.big ? 360 : 220, easing: 'ease-out', fill: 'forwards' }).finished;
        el.classList.add('bm-cracked');
        shards(layer, r, g.big ? 9 : g.wiped ? 6 : 3);
        if (g.wiped) jolt(el, 7);
        if (g.big) {
          jolt(el, 5);
          jolt(document.querySelector(`[data-player="${esc(owner)}"]`), 3);
        }
        if (dest === 'gone') {
          await el.animate([{ opacity: 1, transform: 'none', filter: 'grayscale(1) brightness(.6)' }, { opacity: 0, transform: 'scale(.7) rotate(-6deg)', filter: 'grayscale(1) brightness(.4) blur(2px)' }], { duration: 420, easing: 'ease-in', fill: 'forwards' }).finished;
          return;
        }
        await sleep(g.big ? 220 : 80);
        await el.animate(
          [
            { transform: 'none', opacity: 1, filter: 'grayscale(1) brightness(.6)' },
            { transform: toward(0.5, ` rotate(-14deg) scale(${(1 + endScale) / 2})`), opacity: 1, offset: 0.5 },
            { transform: toward(1, ` rotate(-4deg) scale(${endScale})`), opacity: 0.25, filter: 'grayscale(1) brightness(.5)' },
          ],
          { duration: g.big ? 560 : 440, easing: 'cubic-bezier(.45,0,.4,1)', fill: 'forwards' },
        ).finished;
      } else if (dest === 'exile') {
        // bleaches to white and burns away upward, then a mote of light drops into exile
        embers(layer, r, g.big ? 18 : g.wiped ? 12 : 6);
        await el.animate(
          [
            { filter: 'none', transform: 'none', opacity: 1 },
            { filter: 'brightness(3) saturate(0)', transform: 'scale(1.04)', opacity: 1, offset: 0.3 },
            { filter: 'brightness(4) saturate(0) blur(3px)', transform: 'translateY(-34px) scaleY(1.2)', opacity: 0 },
          ],
          { duration: g.big ? 760 : 520, easing: 'ease-in', fill: 'forwards' },
        ).finished;
        if (to) {
          const a = mid(r);
          const b = mid(to);
          const m = bit(layer, 'bm-mote', a.x, a.y - 34);
          await m.animate([{ transform: 'none' }, { transform: `translate(${b.x - a.x}px, ${b.y - a.y + 34}px) scale(.6)` }], { duration: 360, easing: 'cubic-bezier(.5,0,.5,1)' }).finished.catch(() => undefined);
          m.remove();
        }
      } else {
        // hand, library, command zone: lifts off and flies there (to the library face down)
        const flip = dest === 'library' ? ' scaleX(0)' : '';
        await el.animate(
          [
            { transform: 'none', opacity: 1 },
            { transform: 'translateY(-18px) scale(1.08)', opacity: 1, offset: 0.2 },
            { transform: toward(0.6, ` scale(${(1 + endScale) / 2}) rotate(6deg)`), opacity: 1, offset: 0.6 },
            { transform: toward(1, ` scale(${endScale})${flip}`), opacity: dest === 'hand' && owner === you ? 0.9 : 0.3 },
          ],
          { duration: 640, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'forwards' },
        ).finished;
      }
      if (to) {
        bump(pile);
        if (g.big && dest !== 'hand' && to.w < 160) ring(layer, to, dest === 'exile' ? '#fff' : 'var(--wt-ink, #fff)');
      }
    };
    run()
      .catch(() => undefined)
      .finally(() => live && done(g.key));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // a tapped card is drawn turned, inside a box the size of its (sideways) tile
  const turned = g.o.tapped && !g.rect.chip;
  const inner = turned ? { width: g.rect.h, height: g.rect.w, left: (g.rect.w - g.rect.h) / 2, top: (g.rect.h - g.rect.w) / 2, rotate: '90deg' } : { inset: 0 };
  return (
    <div ref={ref} className="bm-ghost" style={{ left: g.rect.x, top: g.rect.y, width: g.rect.w, height: g.rect.h, opacity: 0 }}>
      <div className="bm-in" style={inner}>
        {g.rect.chip ? <span className="bm-chip">{g.o.name ?? 'Card'}</span> : render(g.o)}
        <svg className="bm-crack" viewBox="0 0 50 70" preserveAspectRatio="none" aria-hidden>
          <path d="M8 4 L22 26 L16 38 L30 52 L26 66 M22 26 L40 20 M30 52 L44 58 M16 38 L5 44" />
        </svg>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ the board ----
export function BoardMotion({ view, on, render }: { view: GameView; on: boolean; render(o: CardView): ReactNode }) {
  const prev = useRef<GameView | null>(null);
  const rects = useRef<Map<ObjectId, Rect>>(new Map());
  const remember = (m: Map<ObjectId, Rect>) => { rects.current = lastSeen = m; };
  const layer = useRef<HTMLDivElement>(null);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);

  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = view;
    const old = rects.current;
    if (!on || !before || before.gameId !== view.gameId || !layer.current) {
      remember(snapshot());
      return;
    }
    const L = layer.current;

    // 1) cards that left: a ghost of each plays out its exit where the tile was. A wipe (4+ dying or exiled
    //    at once) starts with a shock wave from the spell; each card breaks as the wave reaches it.
    const exits = exitsBetween(before, view).filter((e) => old.has(e.id) && claims.exits.get(e.id) !== false);
    if (exits.length && exits.length <= 40) {
      const wiped = isWipe(exits);
      const big = !wiped && exits.length <= 6;
      let origin: { x: number; y: number } | null = null;
      let speed = 0;
      if (wiped) {
        const spell = before.stack.find((s) => !view.stack.some((t) => t.id === s.id) && old.has(`stack:${s.id}`));
        const fromSpell = spell ? old.get(`stack:${spell.id}`)! : null;
        const field = rectOf(document.querySelector('.nx-boards') ?? document.querySelector('.seats'));
        origin = fromSpell ? mid(fromSpell) : field ? mid(field) : { x: innerWidth / 2, y: innerHeight / 2 };
        const reach = Math.max(...exits.map((e) => Math.hypot(mid(old.get(e.id)!).x - origin!.x, mid(old.get(e.id)!).y - origin!.y))) + 120;
        speed = Math.max(1.4, reach / 900); // px per ms: the farthest card breaks within about 0.9s
        wave(L, origin, reach, reach / speed);
        quake(9);
      }
      const add: Ghost[] = [];
      exits.forEach((e, i) => {
        const o = before.objects[e.id];
        const rect = old.get(e.id)!;
        const held = claims.exits.get(e.id) || 0;
        const delay = held ? held : origin ? Math.hypot(mid(rect).x - origin.x, mid(rect).y - origin.y) / speed : big ? i * 90 : 0;
        if (o) add.push({ key: `${view.version}:${e.id}`, o, rect, exit: e, big, wiped: wiped && e.dest !== 'hand' && e.dest !== 'library', delay, held: held > 0 });
      });
      setGhosts((g) => [...g, ...add]);
    }

    // 2) the rest of the board glides from where it was to where it is now
    const now = snapshot();
    const moving: [HTMLElement, number, number][] = [];
    for (const el of document.querySelectorAll<HTMLElement>(TILE)) {
      const a = old.get(el.dataset.id!);
      const b = now.get(el.dataset.id!);
      if (!a || !b) continue;
      const dx = a.x + a.w / 2 - (b.x + b.w / 2);
      const dy = a.y + a.h / 2 - (b.y + b.h / 2);
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moving.push([el, dx, dy]);
    }
    if (moving.length <= 80) {
      for (const [el, dx, dy] of moving) el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)', composite: 'add' });
    }

    // 3) taps turn with a small settle; the untap step ripples from left to right
    const { tapped, untapped } = tapsBetween(before, view);
    if (tapped.length <= 40) {
      for (const id of tapped) {
        const el = tileEl(id);
        if (!el) continue;
        if (el.classList.contains('tile-chip')) el.animate([{ filter: 'brightness(1.8)' }, { filter: 'none' }], { duration: 360 });
        else el.animate([{ transform: 'none' }, { transform: 'rotate(100deg)', offset: 0.65 }, { transform: 'rotate(86deg)', offset: 0.85 }, { transform: 'rotate(90deg)' }], { duration: 380, easing: 'cubic-bezier(.3,.7,.4,1)' });
      }
    }
    if (untapped.length && untapped.length <= 60) {
      const els = untapped.map(tileEl).filter((e): e is HTMLElement => !!e);
      const uniq = [...new Set(els)].sort((p, q) => {
        const a = p.getBoundingClientRect();
        const b = q.getBoundingClientRect();
        return Math.abs(a.top - b.top) > 30 ? a.top - b.top : a.left - b.left;
      });
      const step = Math.min(55, 900 / Math.max(1, uniq.length));
      uniq.forEach((el, i) => {
        const wait = i * step;
        const total = wait + 380;
        if (el.classList.contains('tile-chip')) {
          el.animate([{ filter: 'none' }, { filter: 'none', offset: wait / total }, { filter: 'brightness(1.7)', offset: (wait + 120) / total }, { filter: 'none' }], { duration: total });
          return;
        }
        el.animate(
          [{ transform: 'rotate(90deg)' }, { transform: 'rotate(90deg)', offset: wait / total }, { transform: 'rotate(-7deg)', offset: (wait + 270) / total }, { transform: 'none' }],
          { duration: total, easing: 'cubic-bezier(.3,.7,.4,1)' },
        );
      });
    }

    // 4) mana: a pip flies from each land that tapped to the spell it paid for, or to the pool
    for (const f of manaBetween(before, view, tapped)) {
      const dest = f.to.kind === 'stack' ? findEl(`[data-stack-id="${esc(f.to.id)}"]`) : findEl(f.player === view.you ? '.nx-hand .wt-pool, .wt-pool' : `[data-player="${esc(f.player)}"] .pool, [data-player="${esc(f.player)}"] .wt-portrait`);
      const to = rectOf(dest);
      if (!to) continue;
      f.from.slice(0, 10).forEach((src, i) => {
        const fr = rectOf(tileEl(src.id));
        if (!fr) return;
        const a = mid(fr);
        const b = mid(to);
        const p = bit(L, `bm-pip pip pip-md pip-${src.color.toLowerCase()}`, a.x, a.y);
        p.animate(
          [
            { transform: 'scale(.3)', opacity: 0 },
            { transform: `translate(${(b.x - a.x) * 0.45}px, ${(b.y - a.y) * 0.45 - 40}px) scale(1.25)`, opacity: 1, offset: 0.5 },
            { transform: `translate(${b.x - a.x}px, ${b.y - a.y}px) scale(.7)`, opacity: 0.9 },
          ],
          { duration: 560, delay: 120 + i * 80, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'backwards' },
        ).finished.then(() => {
          p.remove();
          if (i === f.from.length - 1) bump(dest);
        }, gone(p));
      });
    }

    // 5) combat: attackers charge at what they attack, blockers step in to meet their attacker
    const charges = claims.charges ? [] : chargesBetween(before, view);
    if (charges.length && charges.length <= 30) {
      charges.forEach((c, i) => {
        const el = tileEl(c.id);
        const fr = rectOf(el);
        const to = rectOf(c.target.kind === 'player' ? findEl(`[data-player="${esc(c.target.id)}"] .nx-life, [data-player="${esc(c.target.id)}"] .wt-life, [data-player="${esc(c.target.id)}"] .wt-portrait, [data-player="${esc(c.target.id)}"]`) : tileEl(c.target.id));
        if (!el || !fr || !to) return;
        const a = mid(fr);
        const b = mid(to);
        const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const k = Math.min(110, dist * 0.4) / dist;
        const delay = i * 130;
        const ux = (b.x - a.x) * k;
        const uy = (b.y - a.y) * k;
        // rears back and crouches, then snaps forward hard, overshoots, and settles back home
        el.animate(
          [
            { translate: '0 0', scale: '1', filter: 'none' },
            { translate: `${-ux * 0.3}px ${-uy * 0.3}px`, scale: '0.92', filter: 'brightness(1.1)', offset: 0.28 },
            { translate: `${ux}px ${uy}px`, scale: '1.22', filter: 'drop-shadow(0 0 18px var(--wt-ember, #f0708f)) brightness(1.3)', offset: 0.5 },
            { translate: `${ux * 0.85}px ${uy * 0.85}px`, scale: '1.16', filter: 'drop-shadow(0 0 12px var(--wt-ember, #f0708f)) brightness(1.15)', offset: 0.62 },
            { translate: '0 0', scale: '1', filter: 'none' },
          ],
          { duration: 820, delay, easing: 'cubic-bezier(.5,0,.2,1)', composite: 'add', fill: 'backwards' },
        );
        // a kick of dust where it pushed off
        setTimeout(() => {
          if (!L.isConnected) return;
          const d = bit(L, 'bm-dust', a.x, a.y);
          d.animate([{ transform: 'scale(.4)', opacity: 0.9 }, { transform: 'scale(1.8)', opacity: 0 }], { duration: 480, easing: 'ease-out' }).finished.then(gone(d), gone(d));
          jolt(el.closest('[data-player]'), 3);
        }, delay + 230);
        const t = bit(L, 'bm-charge', a.x, a.y);
        t.style.width = `${dist}px`;
        t.style.rotate = `${Math.atan2(b.y - a.y, b.x - a.x)}rad`;
        t.animate([{ scale: '0 1', opacity: 1 }, { scale: '1 1.4', opacity: 0.9, offset: 0.45 }, { scale: '1 .6', opacity: 0 }], { duration: 640, delay: delay + 230, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' }).finished.then(gone(t), gone(t));
      });
      const hit = new Set(charges.filter((c) => c.target.kind === 'player').map((c) => c.target.id));
      for (const pid of hit) {
        const seat = document.querySelector(`[data-player="${esc(pid)}"]`);
        seat?.animate([{ boxShadow: 'inset 0 0 0 0 transparent' }, { boxShadow: 'inset 0 0 0 4px var(--wt-ember, #f0708f), inset 0 0 80px color-mix(in srgb, var(--wt-ember, #f0708f) 55%, transparent)', offset: 0.35 }, { boxShadow: 'inset 0 0 0 0 transparent' }], { duration: 1000, delay: 560 });
        setTimeout(() => jolt(seat, 5), 560);
      }
    }
    const blocks = blocksBetween(before, view).filter((b) => !claims.blocks.has(b.attacker));
    if (blocks.length && blocks.length <= 30) {
      blocks.forEach((bl, i) => {
        const el = tileEl(bl.id);
        const fr = rectOf(el);
        const to = rectOf(tileEl(bl.attacker));
        if (!el || !fr || !to) return;
        const a = mid(fr);
        const b = mid(to);
        const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const k = Math.min(130, dist * 0.45) / dist;
        const delay = i * 180;
        const ux = (b.x - a.x) * k;
        const uy = (b.y - a.y) * k;
        // the blocker slams into its attacker; both are knocked back by the hit
        el.animate(
          [
            { translate: '0 0', scale: '1', filter: 'none' },
            { translate: `${-ux * 0.15}px ${-uy * 0.15}px`, scale: '0.95', offset: 0.2 },
            { translate: `${ux}px ${uy}px`, scale: '1.16', filter: 'brightness(1.4) drop-shadow(0 0 14px #9fd8ff)', offset: 0.42 },
            { translate: `${ux * 0.7}px ${uy * 0.7}px`, scale: '1.08', filter: 'brightness(1.1)', offset: 0.55 },
            { translate: '0 0', scale: '1', filter: 'none' },
          ],
          { duration: 760, delay, easing: 'cubic-bezier(.4,0,.2,1)', composite: 'add', fill: 'backwards' },
        );
        tileEl(bl.attacker)?.animate(
          [{ translate: '0 0', filter: 'none' }, { translate: '0 0', offset: 0.4 }, { translate: `${ux * 0.4}px ${uy * 0.4}px`, filter: 'brightness(1.6)', offset: 0.5 }, { translate: `${-ux * 0.08}px ${-uy * 0.08}px`, filter: 'none', offset: 0.7 }, { translate: '0 0' }],
          { duration: 760, delay, easing: 'ease-out', composite: 'add' },
        );
        const at = { x: a.x + (b.x - a.x) * Math.min(0.5, k + 0.05), y: a.y + (b.y - a.y) * Math.min(0.5, k + 0.05) };
        setTimeout(() => {
          if (!L.isConnected) return;
          clash(L, at, '#9fd8ff');
          quake(5, '#9fd8ff');
        }, delay + 320);
      });
    }

    // 6) the big moments: a commander arriving, a spell countered, draws and mills, tokens, equip, transform, knockouts
    // a spell's own effect waits until the spell has reached its target, when the action style lets it fly there
    const lands = Math.max(claims.flight, ...[...claims.exits.values()].map(Number));
    const moments = () => playMoments(L, momentsBetween(before, view), { view, prev: before, old, quake, seatColor: (pid) => seatColor(view, pid) });
    if (lands) setTimeout(() => L.isConnected && moments(), lands);
    else moments();

    remember(now);
    // card sizes refit a moment after a change (the board shrinks or grows to fit): remember the settled spots
    const v = view.version;
    const t = setTimeout(() => {
      if (prev.current?.version === v) remember(snapshot());
    }, 480);
    return () => clearTimeout(t);
  }, [view, on]);

  const done = (key: string) => setGhosts((g) => g.filter((x) => x.key !== key));
  return (
    <div className="bm-layer" ref={layer} aria-hidden>
      {ghosts.map((g) => (
        <ExitGhost key={g.key} g={g} layer={layer.current} you={view.you} done={done} render={render} />
      ))}
    </div>
  );
}
