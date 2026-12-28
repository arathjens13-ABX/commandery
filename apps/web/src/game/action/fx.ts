// The sparks, smoke, splinters and light of the action styles, drawn on one canvas over the table. The canvas is only there
// while something on it moves. What a hit looks like follows the colour of the creature or spell behind it.
import type { CardView } from '@commandery/shared';
import type { Box, Pt } from './show';

export type Element = 'R' | 'U' | 'G' | 'B' | 'W' | 'M';
/** Dark to light. M is plain steel, for cards without a colour. */
export const PALETTE: Record<Element, readonly [string, string, string]> = {
  R: ['#ff5a1f', '#ff9d2e', '#ffd257'], U: ['#2f8be6', '#5fc3ff', '#d6f3ff'], G: ['#4fc34a', '#a6e34f', '#e6ffb0'],
  B: ['#7a3fd1', '#b98cff', '#e2ccff'], W: ['#ffd766', '#fff2b8', '#ffffff'], M: ['#ffb057', '#ffe2b0', '#ffffff'],
};
export const elementOf = (o: CardView | undefined): Element => {
  const c = o?.colors ?? [];
  return c.includes('R') ? 'R' : (c[0] ?? 'M');
};

type Kind = 'glow' | 'line' | 'chip' | 'smoke';
interface Bit { kind: Kind; x: number; y: number; vx: number; vy: number; g: number; drag: number; age: number; life: number; size: number; c: string; al: number }
interface Shape { age: number; life: number; draw(g: CanvasRenderingContext2D, k: number): void }
type Spray = Partial<Bit> & { dir?: number; fan?: number };

const MOST_BITS = 700;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(a: readonly T[], i: number): T => a[i % a.length]!;

const sprites = new Map<string, HTMLCanvasElement>();
/** A soft dot, painted once for each colour: far cheaper than a new gradient for every spark. */
function sprite(c: string, core: boolean): HTMLCanvasElement {
  const key = c + core;
  let s = sprites.get(key);
  if (s) return s;
  s = document.createElement('canvas');
  s.width = s.height = 64;
  const g = s.getContext('2d')!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, core ? '#ffffff' : c);
  if (core) r.addColorStop(0.25, c);
  r.addColorStop(1, `${c}00`);
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  sprites.set(key, s);
  return s;
}

export class Fx {
  private el: HTMLCanvasElement | null = null;
  private bits: Bit[] = [];
  private shapes: Shape[] = [];
  private raf = 0;
  private last = 0;
  constructor(private readonly layer: HTMLElement, private readonly pace: () => number) {}

  clear(): void {
    this.bits = [];
    this.shapes = [];
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.el?.remove();
    this.el = null;
  }
  private wake(): void {
    if (this.raf) return;
    if (!this.el) {
      this.el = document.createElement('canvas');
      this.el.className = 'ax-fx';
      const d = Math.min(1.5, devicePixelRatio || 1);
      this.el.width = innerWidth * d;
      this.el.height = innerHeight * d;
      this.el.getContext('2d')?.scale(d, d);
      this.layer.appendChild(this.el);
    }
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }
  private tick = (now: number): void => {
    // a frame can carry a time from just before the effect began: a negative age would break the drawing
    const dt = Math.max(0, Math.min(48, now - this.last)) * this.pace();
    this.last = now;
    for (const b of this.bits) {
      b.age += dt;
      const d = Math.exp(-b.drag * dt);
      b.vx *= d;
      b.vy = b.vy * d + b.g * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
    }
    for (const s of this.shapes) s.age += dt;
    this.bits = this.bits.filter((b) => b.age < b.life);
    this.shapes = this.shapes.filter((s) => s.age < s.life);
    if (!this.bits.length && !this.shapes.length) return this.clear();
    this.paint();
    this.raf = requestAnimationFrame(this.tick);
  };
  private paint(): void {
    const g = this.el?.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, innerWidth, innerHeight);
    for (const b of this.bits) {
      if (b.kind !== 'smoke') continue;
      const k = b.age / b.life;
      const s = b.size * (0.6 + k);
      g.globalAlpha = b.al * Math.sin(Math.min(1, k + 0.12) * Math.PI);
      g.drawImage(sprite(b.c, false), b.x - s / 2, b.y - s / 2, s, s);
    }
    g.globalCompositeOperation = 'lighter';
    for (const s of this.shapes) { g.save(); s.draw(g, s.age / s.life); g.restore(); }
    g.lineCap = 'round';
    for (const b of this.bits) {
      const k = 1 - b.age / b.life;
      if (b.kind === 'glow') {
        const s = b.size * (0.4 + k * 0.6);
        g.globalAlpha = Math.min(1, k * 1.6) * b.al;
        g.drawImage(sprite(b.c, true), b.x - s / 2, b.y - s / 2, s, s);
      } else if (b.kind === 'line') {
        g.globalAlpha = Math.min(1, k * 1.6) * b.al;
        g.strokeStyle = b.c;
        g.lineWidth = b.size * k;
        g.beginPath();
        g.moveTo(b.x, b.y);
        g.lineTo(b.x - b.vx * 48, b.y - b.vy * 48);
        g.stroke();
      }
    }
    g.globalCompositeOperation = 'source-over';
    for (const b of this.bits) {
      if (b.kind !== 'chip') continue;
      const s = b.size * 0.5;
      g.save();
      g.globalAlpha = Math.min(1, (1 - b.age / b.life) * 2);
      g.translate(b.x, b.y);
      g.rotate(b.age * 0.012);
      g.scale(1, Math.cos(b.age * 0.014 + b.size));
      g.fillStyle = b.c;
      g.beginPath();
      g.moveTo(-s, -s * 0.5);
      g.lineTo(s * 0.8, -s * 0.7);
      g.lineTo(s * 0.4, s * 0.8);
      g.fill();
      g.restore();
    }
    g.globalAlpha = 1;
  }

  private bit(b: Partial<Bit> & Pt): void {
    if (this.bits.length >= MOST_BITS) return;
    this.bits.push({ kind: 'glow', vx: 0, vy: 0, g: 0, drag: 0.0015, age: 0, life: 700, size: 14, c: '#ffffff', al: 1, ...b });
    this.wake();
  }
  private shape(life: number, draw: Shape['draw']): void {
    this.shapes.push({ age: 0, life, draw });
    this.wake();
  }
  /** `n` bits thrown out of a point, all round or in one direction. Speed `v` in px per ms. */
  burst(at: Pt, colors: readonly string[], n: number, v: number, { dir, fan = 0.8, ...o }: Spray = {}): void {
    const many = innerWidth < 700 ? 0.6 : 1;
    for (let i = 0; i < n * many; i++) {
      const a = dir === undefined ? rnd(0, Math.PI * 2) : dir + rnd(-fan, fan);
      const k = rnd(0.15, 1) * v;
      this.bit({ x: at.x, y: at.y, vx: Math.cos(a) * k, vy: Math.sin(a) * k, life: rnd(320, 850), size: rnd(7, 24), c: pick(colors, i), g: 0.0006, ...o });
    }
  }
  streaks(at: Pt, colors: readonly string[], n: number, v = 1.3, o: Spray = {}): void {
    this.burst(at, colors, n, v, { kind: 'line', drag: 0.004, g: 0.0011, size: 3.4, ...o });
  }
  chips(at: Pt, colors: readonly string[], n: number, v = 0.7, o: Spray = {}): void {
    this.burst(at, colors, n, v, { kind: 'chip', drag: 0.001, g: 0.002, life: rnd(700, 1100), ...o });
  }
  smoke(at: Pt, n: number, wide = 30, c = '#6d655e', al = 0.24): void {
    for (let i = 0; i < n; i++) this.bit({ kind: 'smoke', x: at.x + rnd(-wide, wide), y: at.y + rnd(-10, 10), vx: rnd(-0.1, 0.1), vy: rnd(-0.09, 0), life: rnd(600, 1300), size: rnd(50, 110), c, al, drag: 0.001 });
  }
  /** Dust pushed out to both sides by something that lands. */
  dust(at: Pt, wide: number, c = '#a08a70'): void {
    for (let i = 0; i < 16; i++) this.bit({ kind: 'smoke', x: at.x + (i % 2 ? 1 : -1) * wide * 0.3, y: at.y, vx: (i % 2 ? 1 : -1) * rnd(0.05, 0.4) * (wide / 130), vy: rnd(-0.07, 0.01), life: rnd(380, 800), size: rnd(18, 52), c, al: 0.26, drag: 0.004 });
  }
  ring(at: Pt, c: string, r: number, ms = 460, w = 9, flat = 1): void {
    this.shape(ms, (g, k) => {
      const out = 1 - (1 - k) ** 3;
      g.globalAlpha = 1 - k;
      g.strokeStyle = c;
      g.lineWidth = w * (1 - k) + 0.5;
      g.beginPath();
      g.ellipse(at.x, at.y, r * out + 4, (r * out + 4) * flat, 0, 0, Math.PI * 2);
      g.stroke();
    });
  }
  /** A curved cut that opens and closes along its length. */
  slash(at: Pt, angle: number, len: number, c: string, ms = 280, thick = 22): void {
    this.shape(ms, (g, k) => {
      const a = -len / 2 + len * Math.max(0, k * 1.6 - 0.6);
      const b = -len / 2 + len * Math.min(1, k * 2.2);
      g.translate(at.x, at.y);
      g.rotate(angle);
      for (const [m, col] of [[1, c], [0.45, '#ffffff']] as const) {
        const t = thick * (1 - k) * m;
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(a, 0);
        g.quadraticCurveTo((a + b) / 2, -t - 12, b, 0);
        g.quadraticCurveTo((a + b) / 2, t - 12, a, 0);
        g.fill();
      }
    });
  }
  /** Shafts of light out of one point. */
  rays(at: Pt, c: string, r: number, ms = 520): void {
    const all = Array.from({ length: 11 }, (_, i) => ({ a: (i / 11) * Math.PI * 2 + rnd(-0.2, 0.2), w: rnd(0.03, 0.1), l: rnd(0.6, 1) }));
    this.shape(ms, (g, k) => {
      const grad = g.createRadialGradient(at.x, at.y, 0, at.x, at.y, r);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.3, c);
      grad.addColorStop(1, `${c}00`);
      g.fillStyle = grad;
      g.globalAlpha = (1 - k) * 0.85;
      for (const { a, w, l } of all) {
        const n = r * l * (0.4 + 0.6 * Math.min(1, k * 3));
        const t = a + k * 0.25;
        g.beginPath();
        g.moveTo(at.x, at.y);
        g.lineTo(at.x + Math.cos(t - w) * n, at.y + Math.sin(t - w) * n);
        g.lineTo(at.x + Math.cos(t + w) * n, at.y + Math.sin(t + w) * n);
        g.fill();
      }
    });
  }
  /** A flash at the point of contact, there for a few frames. */
  flash(at: Pt, r: number, c = '#fff4d8', ms = 150): void {
    this.shape(ms, (g, k) => {
      const s = r * (0.7 + k * 0.6);
      g.globalAlpha = 1 - k;
      g.drawImage(sprite(c, true), at.x - s, at.y - s, s * 2, s * 2);
    });
  }
  /** Sparks shed by something on the move, for as long as it moves. */
  trail(el: HTMLElement, colors: readonly string[], ms: number): void {
    let had: Pt | null = null;
    this.shape(ms, () => {
      const r = el.getBoundingClientRect();
      if (!r.width) return;
      const p = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      if (had) for (let i = 0; i < 3; i++) {
        const k = Math.random();
        this.bit({ x: had.x + (p.x - had.x) * k + rnd(-0.35, 0.35) * r.width, y: had.y + (p.y - had.y) * k + rnd(-0.35, 0.35) * r.height, vx: rnd(-0.03, 0.03), vy: rnd(-0.03, 0.03), life: rnd(180, 420), size: rnd(8, 26), c: pick(colors, i) });
      }
      had = p;
    });
  }
  /** Light drawn along a curve into a pile: what is left of a card. */
  wisps(from: Pt, to: Pt, colors: readonly string[], n = 12, ms = 520): void {
    for (let i = 0; i < n; i++) {
      const a = { x: from.x + rnd(-45, 45), y: from.y + rnd(-60, 60) };
      const c = { x: (a.x + to.x) / 2 + rnd(-90, 90), y: Math.min(a.y, to.y) - rnd(10, 90) };
      const life = ms * rnd(0.75, 1.3);
      const col = pick(colors, i);
      const s0 = rnd(12, 22);
      this.shape(life, (g, k) => {
        const e = k * k * (3 - 2 * k);
        const s = s0 * (1 - k * 0.5);
        g.globalAlpha = Math.min(1, (1 - k) * 4) * 0.9;
        // the head and a short tail behind it
        for (let j = 0; j < 4; j++) {
          const q = Math.max(0, e - j * 0.035);
          const x = (1 - q) ** 2 * a.x + 2 * q * (1 - q) * c.x + q * q * to.x;
          const y = (1 - q) ** 2 * a.y + 2 * q * (1 - q) * c.y + q * q * to.y;
          const z = s * (1 - j * 0.2);
          g.drawImage(sprite(col, true), x - z / 2, y - z / 2, z, z);
        }
      });
    }
  }
  /** Slow motes rising in a part of the table, while two sides face each other. */
  motes(box: Box, colors: readonly string[], ms: number): void {
    let next = 0;
    let t = 0;
    let was = performance.now();
    this.shape(ms, () => {
      const now = performance.now();
      t += now - was;
      was = now;
      if (t < next) return;
      next = t + 60;
      this.bit({ x: box.x + rnd(0, box.w), y: box.y + rnd(0.3, 1) * box.h, vx: rnd(-0.015, 0.015), vy: rnd(-0.07, -0.02), life: rnd(700, 1500), size: rnd(4, 12), c: pick(colors, Math.floor(rnd(0, 3))), al: 0.7, drag: 0 });
    });
  }

  /** The moment of contact. `dir` is where the blow is going, `power` about 0.6 for a small one to 1.6 for a huge one. */
  hit(at: Pt, dir: number, el: Element, power: number): void {
    const c = PALETTE[el];
    const p = Math.min(1.6, power);
    this.flash(at, 90 * p);
    this.streaks(at, el === 'M' ? c : ['#ffffff', c[1], c[2]], 16 * p, 1.1 + p * 0.4, { dir, fan: 1.2 });
    this.ring(at, c[1], 130 * p);
    if (el === 'R') {
      this.burst(at, c, 34 * p, 0.55 * p, { dir, fan: 1.4, g: -0.0002, size: rnd(16, 34) });
      this.smoke(at, 6 * p, 30 * p);
    } else if (el === 'U') {
      this.chips(at, ['#d6f3ff', '#8fd0ff', '#ffffff'], 16 * p, 0.75 * p, { dir, fan: 1.3 });
      this.burst(at, c, 18 * p, 0.45 * p);
    } else if (el === 'G') {
      for (const k of [-1, 0, 1]) this.slash({ x: at.x - Math.sin(dir) * k * 26 * p, y: at.y + Math.cos(dir) * k * 26 * p }, dir + 0.5, 190 * p, c[1], 260 + k * 40);
      this.chips(at, ['#5fae3d', '#8bd14a', '#3e7d2c'], 14 * p, 0.6 * p);
    } else if (el === 'B') {
      this.smoke(at, 9 * p, 34 * p, '#2a1440', 0.5);
      this.slash(at, dir + 0.9, 230 * p, c[1], 300, 28);
      this.burst(at, c, 16 * p, 0.35 * p);
    } else if (el === 'W') {
      this.rays(at, '#ffe9a8', 210 * p);
      this.burst(at, c, 16 * p, 0.4 * p);
    } else this.chips(at, ['#d9dde4', '#9aa3b2', '#ffffff'], 10 * p, 0.7 * p, { dir, fan: 1.2 });
  }
}
