// Spells that look like what they do. When a spell or ability resolves, something in the card's colour flies from
// where it sat on the stack to each target, and lands as what it does: a shadow bolt and smoke for destroy, a column
// of light for exile, a swirl for bounce, a rune for a counterspell, rising chevrons for a boost, motes of light to
// the life total for life gain. Damage is left to HitFx, which already streaks from the source with the hit itself.
import type { GameView, PlayerId, StackItemView, TargetRef } from '@commandery/shared';
import { bit, esc, findEl, gone, mid, rectOf, ring, sparks, tileEl, type MomentCtx, type Rect } from './momentFx';
import { lookOf, type Look } from './spellLook';

const lifeEl = (pid: PlayerId) => {
  const s = `[data-player="${esc(pid)}"]`;
  return findEl(`${s} .wt-life, ${s} .seat-life, ${s} .wt-portrait, ${s}`);
};

function targetRect(t: TargetRef, old: Map<string, Rect>): Rect | null {
  if (t.kind === 'player') return rectOf(lifeEl(t.id));
  return rectOf(tileEl(t.id)) ?? old.get(t.id) ?? old.get(`stack:${t.id}`) ?? rectOf(findEl(`[data-stack-id="${esc(t.id)}"]`));
}

/** A glowing orb along a gentle arc, leaving a short trail; calls back when it lands. */
function orb(L: HTMLElement, from: Rect, to: Rect, look: Look, delay: number, ms: number, land: () => void): void {
  const a = mid(from);
  const b = mid(to);
  const nx = -(b.y - a.y);
  const ny = b.x - a.x;
  const len = Math.hypot(nx, ny) || 1;
  const bow = Math.min(80, len * 0.18);
  const c = { x: (a.x + b.x) / 2 + (nx / len) * bow, y: (a.y + b.y) / 2 + (ny / len) * bow };
  const at = (t: number) => ({ x: (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.x + t * t * b.x, y: (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.y + t * t * b.y });
  const head = bit(L, `sp-orb sp-orb-${look.kind}`, a.x, a.y);
  head.style.setProperty('--c', look.color);
  const kf: Keyframe[] = [];
  for (let i = 0; i <= 14; i++) {
    const q = at(i / 14);
    kf.push({ left: `${q.x}px`, top: `${q.y}px` });
  }
  head
    .animate(kf, { duration: ms, delay, easing: 'cubic-bezier(.45,0,.85,.7)', fill: 'backwards' })
    .finished.then(() => {
      head.remove();
      land();
    }, gone(head));
  // the trail: small dots dropped along the path, each fading where it was left
  for (let i = 1; i < 10; i++) {
    const q = at(i / 10);
    const d = bit(L, `sp-trail sp-trail-${look.kind}`, q.x, q.y);
    d.style.setProperty('--c', look.color);
    d.animate([{ opacity: 0, scale: '1' }, { opacity: 0.9, scale: '1', offset: 0.05 }, { opacity: 0, scale: '.2' }], { duration: 420, delay: delay + (ms * i) / 10, easing: 'ease-out', fill: 'backwards' }).finished.then(gone(d), gone(d));
  }
}

function glowTile(t: TargetRef, color: string, ms = 700): void {
  if (t.kind !== 'object') return;
  tileEl(t.id)?.animate([{ filter: 'none' }, { filter: `brightness(1.35) drop-shadow(0 0 14px ${color})`, offset: 0.25 }, { filter: 'none' }], { duration: ms, easing: 'ease-out' });
}

/** Chevrons rising (a boost) or sinking (a shrink) over a target. */
function chevrons(L: HTMLElement, r: Rect, color: string, up: boolean): void {
  const c = mid(r);
  for (let i = 0; i < 3; i++) {
    const ch = bit(L, `sp-chev ${up ? '' : 'sp-chev-down'}`, c.x, c.y + (up ? 18 : -18));
    ch.style.setProperty('--c', color);
    const dy = up ? -r.h * 0.6 : r.h * 0.6;
    ch.animate([{ opacity: 0, translate: '-50% -50%' }, { opacity: 1, offset: 0.25 }, { opacity: 0, translate: `-50% calc(-50% + ${dy}px)` }], { duration: 760, delay: i * 120, easing: 'ease-out', fill: 'backwards' }).finished.then(gone(ch), gone(ch));
  }
}

/** What a look does where it lands. */
function impact(L: HTMLElement, look: Look, t: TargetRef, r: Rect, ctx: MomentCtx): void {
  const c = mid(r);
  const size = Math.max(r.w, r.h);
  switch (look.kind) {
    case 'shadow': {
      for (let i = 0; i < 6; i++) {
        const p = bit(L, 'sp-smoke', c.x + (Math.random() - 0.5) * r.w * 0.6, c.y + (Math.random() - 0.5) * r.h * 0.5);
        p.style.setProperty('--c', look.color);
        p.animate([{ opacity: 0.9, scale: '.3' }, { opacity: 0, scale: '1.8', translate: `-50% calc(-50% - ${20 + Math.random() * 30}px)` }], { duration: 900, delay: i * 40, easing: 'ease-out', fill: 'backwards' }).finished.then(gone(p), gone(p));
      }
      ring(L, c, size * 1.6, look.color, 520);
      sparks(L, c, 8, look.color, size * 0.5);
      break;
    }
    case 'exile': {
      const beam = bit(L, 'sp-beam', c.x, 0);
      beam.style.setProperty('--c', look.color);
      beam.style.width = `${Math.max(40, r.w * 0.9)}px`;
      beam.style.height = `${c.y + r.h / 2}px`;
      beam.animate([{ opacity: 0, scale: '.2 1' }, { opacity: 1, scale: '1 1', offset: 0.25 }, { opacity: 0, scale: '.1 1' }], { duration: 760, easing: 'ease-out' }).finished.then(gone(beam), gone(beam));
      ring(L, c, size * 2, '#fff', 600, 120);
      for (let i = 0; i < 10; i++) {
        const e = bit(L, 'sp-ember', c.x + (Math.random() - 0.5) * r.w, c.y + (Math.random() - 0.2) * r.h * 0.5);
        e.style.setProperty('--c', look.color);
        e.animate([{ opacity: 1, translate: '-50% -50%' }, { opacity: 0, translate: `-50% calc(-50% - ${50 + Math.random() * 60}px)` }], { duration: 800 + Math.random() * 300, delay: 120 + i * 30, easing: 'ease-out', fill: 'backwards' }).finished.then(gone(e), gone(e));
      }
      break;
    }
    case 'bounce': {
      for (let i = 0; i < 2; i++) {
        const sw = bit(L, 'sp-swirl', c.x, c.y);
        sw.style.setProperty('--c', look.color);
        sw.style.width = sw.style.height = `${size * (1.1 + i * 0.4)}px`;
        sw.animate([{ opacity: 0, rotate: '0deg', scale: '.4' }, { opacity: 1, offset: 0.3 }, { opacity: 0, rotate: `${i ? -300 : 300}deg`, scale: '1.1' }], { duration: 800, delay: i * 80, easing: 'ease-out', fill: 'backwards' }).finished.then(gone(sw), gone(sw));
      }
      break;
    }
    case 'counter': {
      const rune = bit(L, 'sp-rune', c.x, c.y);
      rune.style.setProperty('--c', look.color);
      rune.style.width = rune.style.height = `${Math.min(size * 1.2, 220)}px`;
      rune.animate([{ opacity: 0, rotate: '-90deg', scale: '1.6' }, { opacity: 1, rotate: '0deg', scale: '1', offset: 0.35 }, { opacity: 0, rotate: '40deg', scale: '.8' }], { duration: 900, easing: 'ease-out' }).finished.then(gone(rune), gone(rune));
      sparks(L, c, 10, look.color, size * 0.5);
      break;
    }
    case 'pump':
    case 'shrink':
      glowTile(t, look.kind === 'pump' ? look.color : '#6b4b9a', 800);
      chevrons(L, r, look.kind === 'pump' ? look.color : '#c9a2ff', look.kind === 'pump');
      ring(L, c, size * 1.3, look.color, 480);
      break;
    case 'steal':
      glowTile(t, look.color, 900);
      if (t.kind === 'object') {
        const o = ctx.view.objects[t.id];
        if (o) ring(L, c, size * 1.8, ctx.seatColor(o.controller), 700, 100);
      }
      ring(L, c, size * 1.3, look.color, 500);
      break;
    case 'tap':
      glowTile(t, look.color, 700);
      ring(L, c, size * 1.4, look.color, 500);
      sparks(L, c, 6, '#e6f4ff', size * 0.4);
      break;
    default:
      glowTile(t, look.color, 600);
      ring(L, c, size * 1.5, look.color, 520);
      sparks(L, c, 8, look.color, size * 0.5);
  }
}

/** Motes of light from the stack to a player's life total. */
function motes(L: HTMLElement, from: Rect, pid: PlayerId, color: string, delay: number): void {
  const to = rectOf(lifeEl(pid));
  if (!to) return;
  const look: Look = { kind: 'life', color, verb: '' };
  for (let i = 0; i < 7; i++) {
    const jitter = { x: from.x + (Math.random() - 0.5) * from.w * 0.6, y: from.y + (Math.random() - 0.5) * from.h * 0.4, w: from.w, h: from.h };
    orb(L, jitter, to, look, delay + i * 70, 520 + Math.random() * 160, () => {
      if (i === 6) ring(L, mid(to), Math.max(to.w, to.h) * 1.8, color, 520);
    });
  }
}

const LIFE = '#8ff0c6';

export function playSpells(L: HTMLElement, items: StackItemView[], ctx: MomentCtx): void {
  const { view, old } = ctx;
  let n = 0;
  for (const it of items.slice(-6)) {
    const from = old.get(`stack:${it.id}`);
    if (!from) continue;
    const look = lookOf(view as GameView, it);
    const delay = n * 180;
    if (look.kind === 'fire') continue; // HitFx streaks the damage itself
    if (look.kind === 'life') {
      motes(L, from, it.controller, LIFE, delay);
      n++;
      continue;
    }
    if (!it.targets.length) {
      // no targets: the spell goes off where it was (a wipe's shock wave covers destroy and exile all)
      if (it.kind === 'triggered' || look.kind === 'shadow' || look.kind === 'exile') continue;
      const c = mid(from);
      ring(L, c, Math.max(from.w, from.h) * 1.4, look.color, 560, delay);
      sparks(L, c, 10, look.color, 90, delay);
      n++;
      continue;
    }
    it.targets.slice(0, 6).forEach((t, k) => {
      const to = targetRect(t, old);
      if (!to) return;
      if (look.kind === 'exile') {
        // the light comes down from above rather than flying across
        setTimeout(() => impact(L, look, t, to, ctx), delay + k * 90);
        return;
      }
      orb(L, from, to, look, delay + k * 90, look.kind === 'counter' ? 240 : 320, () => impact(L, look, t, to, ctx));
    });
    n++;
  }
}
