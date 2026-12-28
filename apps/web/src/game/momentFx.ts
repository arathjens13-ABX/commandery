// The big moments, animated (detected in moments.ts, played from BoardMotion's layout effect): a commander arrives
// in gold, a countered spell gets stamped and shatters off the stack, drawn cards stream from library to hand and
// milled cards tumble into the graveyard, tokens pop in one after another, equipment clanks onto its creature,
// transforming cards flip over, and a knocked-out player's seat cracks and goes grey with why they're out.
import type { GameView, ObjectId, PlayerId } from '@commandery/shared';
import { knockoutWords, type Moments } from './moments';
import { playSpells } from './spellFx';

export type Rect = { x: number; y: number; w: number; h: number };
export const esc = (s: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s);
export const mid = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
export const gone = (d: Element) => () => d.remove();
const html = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function rectOf(el: Element | null | undefined): Rect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
}
export function findEl(sel: string): HTMLElement | null {
  for (const part of sel.split(', ')) for (const el of document.querySelectorAll<HTMLElement>(part)) if (el.getBoundingClientRect().width) return el;
  return null;
}
export function tileEl(id: ObjectId): HTMLElement | null {
  return findEl(`.tile[data-id="${esc(id)}"], .tile[data-members~="${esc(id)}"]`);
}
export function bit(layer: HTMLElement, cls: string, x: number, y: number, inner = ''): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  d.style.left = `${x}px`;
  d.style.top = `${y}px`;
  if (inner) d.innerHTML = inner;
  layer.appendChild(d);
  return d;
}
const seat = (pid: PlayerId) => document.querySelector<HTMLElement>(`[data-player="${esc(pid)}"]`);
const pile = (pid: PlayerId, which: 'lib' | 'gy' | 'hand', you: PlayerId | null): HTMLElement | null => {
  const s = `[data-player="${esc(pid)}"]`;
  if (which === 'lib') return findEl(`${s} .zpile-lib, ${s} .nx-stat[aria-label^="Library"], ${s}`);
  if (which === 'gy') return findEl(`${s} .zpile-gy, ${s} .nx-stat[aria-label^="Graveyard"], ${s}`);
  return findEl(pid === you ? `.nx-hand .wt-hand, ${s}` : `${s} .nx-stat[aria-label^="Cards in hand"], ${s}`);
};
function bump(el: Element | null): void {
  el?.animate([{ scale: '1' }, { scale: '1.22' }, { scale: '1' }], { duration: 380, easing: 'cubic-bezier(.3,1.6,.5,1)', composite: 'add' });
}
export function ring(layer: HTMLElement, at: { x: number; y: number }, size: number, color: string, ms = 520, delay = 0): void {
  const g = bit(layer, 'mo-ring', at.x, at.y);
  g.style.borderColor = color;
  g.animate([{ width: '12px', height: '12px', opacity: 1 }, { width: `${size}px`, height: `${size}px`, opacity: 0 }], { duration: ms, delay, easing: 'ease-out', fill: 'backwards' }).finished.then(gone(g), gone(g));
}
export function sparks(layer: HTMLElement, at: { x: number; y: number }, n: number, color: string, reach: number, delay = 0): void {
  for (let i = 0; i < n; i++) {
    const s = bit(layer, 'mo-spark', at.x, at.y);
    s.style.setProperty('--c', color);
    const an = (i / n) * Math.PI * 2 + Math.random() * 0.5;
    const d = reach * (0.6 + Math.random() * 0.5);
    s.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${Math.cos(an) * d}px, ${Math.sin(an) * d}px) scale(.3)`, opacity: 0 }], { duration: 420 + Math.random() * 200, delay, easing: 'cubic-bezier(.1,.8,.3,1)', fill: 'backwards' }).finished.then(gone(s), gone(s));
  }
}
/** A card back or face flying from one box to another, with a turn and an arc. */
function fly(layer: HTMLElement, cls: string, inner: string, from: Rect, to: Rect, delay: number, ms: number, spin: number, onLand?: () => void): void {
  const a = mid(from);
  const b = mid(to);
  const c = bit(layer, cls, a.x, a.y, inner);
  const lift = Math.min(90, Math.abs(b.x - a.x) * 0.25 + 30);
  c.animate(
    [
      { transform: 'translate(-50%,-50%) scale(.6) rotate(0deg)', opacity: 0 },
      { transform: `translate(calc(-50% + ${(b.x - a.x) * 0.5}px), calc(-50% + ${(b.y - a.y) * 0.5 - lift}px)) scale(1.05) rotate(${spin / 2}deg)`, opacity: 1, offset: 0.5 },
      { transform: `translate(calc(-50% + ${b.x - a.x}px), calc(-50% + ${b.y - a.y}px)) scale(.6) rotate(${spin}deg)`, opacity: 0.85 },
    ],
    { duration: ms, delay, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'backwards' },
  ).finished.then(() => {
    c.remove();
    onLand?.();
  }, gone(c));
}

export interface MomentCtx {
  view: GameView;
  prev: GameView;
  /** Where things were a moment ago: battlefield tiles by id, stack items under `stack:<id>`. */
  old: Map<string, Rect>;
  quake(amt: number, color?: string): void;
  seatColor(pid: PlayerId): string;
}

export function playMoments(L: HTMLElement, m: Moments, ctx: MomentCtx): void {
  const { view, prev, old } = ctx;
  const you = view.you;

  // 1) a commander arrives: it lands big in gold, with rays and its name
  m.commanders.slice(0, 4).forEach((id, i) => {
    const el = tileEl(id);
    const r = rectOf(el);
    if (!el || !r) return;
    const o = view.objects[id]!;
    const color = ctx.seatColor(o.controller);
    const delay = 420 + i * 200; // after the card's flight from the stack lands
    el.animate(
      [
        { scale: '1', filter: 'none' },
        { scale: '1.45', filter: 'brightness(1.6) drop-shadow(0 0 22px #ffd166)', offset: 0.25 },
        { scale: '.94', filter: 'brightness(1.2) drop-shadow(0 0 16px #ffd166)', offset: 0.55 },
        { scale: '1', filter: 'none' },
      ],
      { duration: 1100, delay, easing: 'cubic-bezier(.3,.7,.3,1)', composite: 'add', fill: 'backwards' },
    );
    const c = mid(r);
    for (let k = 0; k < 16; k++) {
      const ray = bit(L, 'mo-ray', c.x, c.y);
      ray.style.rotate = `${(k * 360) / 16}deg`;
      ray.animate([{ scale: '1 .1', opacity: 0 }, { scale: '1 1', opacity: 0.95, offset: 0.35 }, { scale: '1 1.35', opacity: 0 }], { duration: 1000, delay: delay + 120 + k * 12, easing: 'ease-out', fill: 'backwards' }).finished.then(gone(ray), gone(ray));
    }
    ring(L, c, Math.max(r.w, r.h) * 3, '#ffd166', 700, delay + 150);
    ring(L, c, Math.max(r.w, r.h) * 2, color, 600, delay + 260);
    const tag = bit(L, 'mo-tag mo-tag-cmd', c.x, r.y - 12, `<span>Commander</span>${html(o.name ?? '')}`);
    tag.style.setProperty('--c', color);
    tag.animate([{ opacity: 0, translate: '-50% 10px', scale: '.7' }, { opacity: 1, translate: '-50% 0', scale: '1', offset: 0.15 }, { opacity: 1, translate: '-50% 0', scale: '1', offset: 0.8 }, { opacity: 0, translate: '-50% -8px', scale: '1' }], { duration: 2200, delay: delay + 200, easing: 'ease-out', fill: 'backwards' }).finished.then(gone(tag), gone(tag));
    setTimeout(() => ctx.quake(o.controller === you ? 7 : 5, '#ffd166'), delay + 280);
  });

  // 2) countered: the spell on the stack is stamped COUNTERED, cracks, and drops into its owner's graveyard
  m.countered.slice(0, 4).forEach((c, i) => {
    const r = old.get(`stack:${c.stackId}`) ?? rectOf(document.querySelector('.nx-stack, .wt-stack'));
    if (!r) return;
    const delay = i * 250;
    const ghost = bit(L, 'mo-stackghost', r.x, r.y, `<b>${html(c.name)}</b><svg viewBox="0 0 50 70" preserveAspectRatio="none" aria-hidden="true"><path d="M8 4 L22 26 L16 38 L30 52 L26 66 M22 26 L40 20 M30 52 L44 58 M16 38 L5 44"/></svg>`);
    ghost.style.width = `${r.w}px`;
    ghost.style.height = `${r.h}px`;
    ghost.style.setProperty('--c', ctx.seatColor(c.owner));
    const stamp = bit(L, 'mo-stamp', r.x + r.w / 2, r.y + r.h / 2, 'Countered');
    stamp.animate([{ scale: '3', opacity: 0, rotate: '-24deg' }, { scale: '.92', opacity: 1, rotate: '-12deg', offset: 0.5 }, { scale: '1', opacity: 1, rotate: '-12deg' }], { duration: 300, delay: delay + 120, easing: 'ease-out', fill: 'both' });
    setTimeout(() => {
      ghost.classList.add('mo-cracked');
      sparks(L, mid(r), 10, '#ff5a5a', Math.max(40, r.w * 0.6));
      ghost.animate([{ translate: '0 0' }, { translate: '-6px 2px' }, { translate: '5px -2px' }, { translate: '0 0' }], { duration: 240 });
    }, delay + 300);
    const to = rectOf(pile(c.owner, 'gy', you));
    const a = mid(r);
    const b = to ? mid(to) : { x: a.x, y: a.y + 60 };
    ghost
      .animate(
        [
          { transform: 'none', opacity: 1, filter: 'none' },
          { transform: 'none', opacity: 1, filter: 'grayscale(1) brightness(.7)', offset: 0.5 },
          { transform: `translate(${(b.x - a.x) * 0.5}px, ${(b.y - a.y) * 0.5 - 40}px) rotate(-18deg) scale(.7)`, opacity: 1, filter: 'grayscale(1) brightness(.6)', offset: 0.75 },
          { transform: `translate(${b.x - a.x}px, ${b.y - a.y}px) rotate(-6deg) scale(.3)`, opacity: 0.2, filter: 'grayscale(1) brightness(.5)' },
        ],
        { duration: 1500, delay, easing: 'cubic-bezier(.45,0,.4,1)', fill: 'both' },
      )
      .finished.then(() => {
        ghost.remove();
        stamp.remove();
        bump(to ? pile(c.owner, 'gy', you) : null);
      }, () => (ghost.remove(), stamp.remove()));
    stamp.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, delay: delay + 1050, fill: 'forwards' });
  });

  // 3) draws: card backs stream from the library to the hand; a big draw says how many
  for (const d of m.draws) {
    const from = rectOf(pile(d.player, 'lib', you));
    const handEl = pile(d.player, 'hand', you);
    const to = rectOf(handEl);
    if (!from || !to) continue;
    const shown = Math.min(d.n, 8);
    const gap = Math.max(45, Math.min(90, 700 / shown));
    for (let i = 0; i < shown; i++) fly(L, 'mo-card mo-back', '', from, to, i * gap, 520, 8 - Math.random() * 16, i === shown - 1 ? () => bump(handEl) : undefined);
    if (d.n >= 3) {
      const c = mid(to);
      const f = bit(L, 'mo-count', c.x, (d.player === you ? to.y : c.y) - 14, `Draws ${d.n}`);
      f.style.setProperty('--c', ctx.seatColor(d.player));
      f.animate([{ opacity: 0, translate: '-50% 8px', scale: '.6' }, { opacity: 1, translate: '-50% 0', scale: '1.1', offset: 0.2 }, { opacity: 1, translate: '-50% -6px', scale: '1', offset: 0.75 }, { opacity: 0, translate: '-50% -20px' }], { duration: 1500 + shown * gap, easing: 'ease-out' }).finished.then(gone(f), gone(f));
    }
  }

  // 4) mills: the cards peel off the library, turn face up and tumble into the graveyard
  for (const ml of m.mills) {
    const from = rectOf(pile(ml.player, 'lib', you));
    const gyEl = pile(ml.player, 'gy', you);
    const to = rectOf(gyEl);
    if (!from || !to) continue;
    const ids = ml.ids.slice(-10);
    const gap = Math.max(50, Math.min(100, 800 / ids.length));
    ids.forEach((id, i) => {
      const o = view.objects[id];
      fly(L, 'mo-card mo-face', `<span>${html(o?.name ?? '')}</span>`, from, to, i * gap, 640, (i % 2 ? 1 : -1) * (160 + Math.random() * 120), i === ids.length - 1 ? () => bump(gyEl) : undefined);
    });
    if (ml.ids.length >= 3) {
      const c = mid(to);
      const f = bit(L, 'mo-count', c.x, to.y - 14, `Mills ${ml.ids.length}`);
      f.style.setProperty('--c', ctx.seatColor(ml.player));
      f.animate([{ opacity: 0, translate: '-50% 8px' }, { opacity: 1, translate: '-50% 0', offset: 0.2 }, { opacity: 1, translate: '-50% -6px', offset: 0.75 }, { opacity: 0, translate: '-50% -20px' }], { duration: 1500 + ids.length * gap, easing: 'ease-out' }).finished.then(gone(f), gone(f));
    }
  }

  // 5) tokens: each pops in after the one before, with a little burst
  const tiles = [...new Set(m.tokens.map(tileEl).filter((e): e is HTMLElement => !!e))].slice(0, 30);
  const step = Math.min(110, 1100 / Math.max(1, tiles.length));
  tiles.forEach((el, i) => {
    const r = rectOf(el);
    const delay = i * step;
    el.animate([{ scale: '0', opacity: 0, filter: 'brightness(2)' }, { scale: '1.18', opacity: 1, filter: 'brightness(1.5)', offset: 0.6 }, { scale: '1', opacity: 1, filter: 'none' }], { duration: 420, delay, easing: 'cubic-bezier(.3,1.4,.5,1)', fill: 'backwards' });
    if (r) {
      ring(L, mid(r), Math.max(r.w, r.h) * 1.6, ctx.seatColor(view.objects[el.dataset.id!]?.controller ?? ''), 460, delay + 120);
      sparks(L, mid(r), 6, '#fff', Math.max(r.w, r.h) * 0.7, delay + 150);
    }
  });

  // 6) equipment and auras: they swing onto their creature with a clank
  m.attached.slice(0, 8).forEach((a, i) => {
    const host = tileEl(a.to);
    const r = rectOf(host);
    if (!host || !r) return;
    const delay = 300 + i * 160; // the row glide moves the equipment first
    host.animate([{ filter: 'none', scale: '1' }, { filter: 'brightness(1.7)', scale: '1.08', offset: 0.3 }, { filter: 'none', scale: '1' }], { duration: 420, delay, composite: 'add', fill: 'backwards' });
    const at = { x: r.x + r.w * 0.75, y: r.y + r.h * 0.75 };
    ring(L, at, Math.max(r.w, r.h) * 1.4, '#cfd8e3', 420, delay);
    sparks(L, at, 9, '#ffe9a8', Math.max(r.w, r.h) * 0.6, delay);
  });

  // 7) transform: the card flips over to its other face
  for (const id of m.flipped.slice(0, 10)) {
    const el = tileEl(id);
    if (!el) continue;
    el.animate([{ transform: 'perspective(600px) rotateY(0deg)', filter: 'none' }, { transform: 'perspective(600px) rotateY(90deg) scale(1.1)', filter: 'brightness(2.2)', offset: 0.45 }, { transform: 'perspective(600px) rotateY(0deg) scale(1)', filter: 'none' }], { duration: 640, easing: 'cubic-bezier(.4,0,.3,1)', composite: 'add' });
    const r = rectOf(el);
    if (r) ring(L, mid(r), Math.max(r.w, r.h) * 1.8, '#c9a8ff', 600, 280);
  }

  // 8) knocked out: the seat cracks, drains to grey, and says why
  for (const k of m.knockouts) {
    const s = seat(k.player);
    const r = rectOf(s);
    if (!s || !r) continue;
    const name = view.players.find((p) => p.id === k.player)?.name ?? 'A player';
    const color = ctx.seatColor(k.player);
    const crack = bit(L, 'mo-seatcrack', r.x, r.y, '<svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true"><path d="M50 30 L38 12 L30 0 M38 12 L20 16 L0 10 M50 30 L64 18 L78 2 M64 18 L86 22 L100 16 M50 30 L44 46 L36 60 M44 46 L22 50 L4 58 M50 30 L62 44 L70 60 M62 44 L84 46 L100 54"/></svg>');
    crack.style.width = `${r.w}px`;
    crack.style.height = `${r.h}px`;
    crack.animate([{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: 3200, easing: 'ease-out' }).finished.then(gone(crack), gone(crack));
    // a dark sheet over the seat rather than a filter on it: repainting a whole board through a filter stalls Safari
    const dim = bit(L, 'mo-seatdim', r.x, r.y);
    dim.style.width = `${r.w}px`;
    dim.style.height = `${r.h}px`;
    crack.before(dim);
    dim.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: 3200, easing: 'ease-out' }).finished.then(gone(dim), gone(dim));
    const c = mid(r);
    const banner = bit(L, 'mo-out', c.x, c.y, `<b>${html(k.player === you ? 'You are out' : `${name} is out`)}</b><span>${html(knockoutWords(k.reason, k.conceded))}</span>`);
    banner.style.setProperty('--c', color);
    banner.animate([{ opacity: 0, scale: '1.6' }, { opacity: 1, scale: '.95', offset: 0.1 }, { opacity: 1, scale: '1', offset: 0.15 }, { opacity: 1, scale: '1', offset: 0.85 }, { opacity: 0, scale: '1' }], { duration: 3200, easing: 'ease-out' }).finished.then(gone(banner), gone(banner));
    sparks(L, c, 16, color, Math.min(220, r.w * 0.4));
    ctx.quake(12, color);
  }
  // 9) spells and abilities that resolved: what they do flies from the stack to each target
  playSpells(L, m.resolved, ctx);
  void prev;
}
