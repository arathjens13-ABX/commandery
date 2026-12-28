import { elementOf, PALETTE, sprite, type Element, type Fx } from './fx';
import type { CardView } from '@commandery/shared';
import { wayOf, type Way } from './kin';
import type { Box, Pt, Show } from './show';

export interface Blow { from: Pt; to: Box; clip: Box; kind: Element; power: number; size?: number; landAt?: number }
type G = CanvasRenderingContext2D;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const clamp = (k: number) => Math.min(1, Math.max(0, k));
const smooth = (k: number) => k * k * (3 - 2 * k);
const inside = (b: Box, m = 0.12): Pt => ({ x: b.x + b.w * rnd(m, 1 - m), y: b.y + b.h * rnd(m, 1 - m) });
const mid = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const curve = (a: Pt, c: Pt, b: Pt, t: number): Pt => ({ x: (1 - t) ** 2 * a.x + 2 * t * (1 - t) * c.x + t * t * b.x, y: (1 - t) ** 2 * a.y + 2 * t * (1 - t) * c.y + t * t * b.y });

interface Act { ms: number; hit: number; draw(g: G, k: number, ms: number): void; land?(): void }
type Move = (fx: Fx, b: Blow, c: readonly [string, string, string], size: number) => Act;

function tentacle(g: G, a: Pt, b: Pt, bend: number, grown: number, wide: number, wave: number, ink: string, rim: string, extra?: (p: Pt, i: number, an: number) => void): void {
  const n = 22;
  const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = -(b.y - a.y) / d;
  const ny = (b.x - a.x) / d;
  const pts = Array.from({ length: n + 1 }, (_, i) => {
    const t = (i / n) * grown;
    const s = Math.sin(t * Math.PI) * bend + Math.sin(t * 9 + wave) * wide * 0.7 * t;
    return { x: mix(a.x, b.x, t) + nx * s, y: mix(a.y, b.y, t) + ny * s };
  });
  const thick = (i: number) => (1 - i / n) * Math.min(1, 0.15 + i / 5);
  for (const [w, col] of [[wide * 1.35, rim], [wide, ink]] as const) {
    g.fillStyle = col;
    g.beginPath();
    pts.forEach((p, i) => { const r = w * thick(i) + 0.6; g[i ? 'lineTo' : 'moveTo'](p.x + nx * r, p.y + ny * r); });
    [...pts].reverse().forEach((p, i) => { const r = w * thick(n - i) + 0.6; g.lineTo(p.x - nx * r, p.y - ny * r); });
    g.fill();
  }
  if (extra) pts.forEach((p, i) => { if (i && i % 3 === 0) extra(p, i, Math.atan2(p.y - pts[i - 1]!.y, p.x - pts[i - 1]!.x)); });
}
function gash(g: G, a: Pt, b: Pt, bow: number, drawn: number, thick: number, fade: number, glow: string): void {
  const n = 18;
  const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = -(b.y - a.y) / d;
  const ny = (b.x - a.x) / d;
  const line = (r: number, side: 1 | -1) => Array.from({ length: n + 1 }, (_, i) => {
    const t = (i / n) * drawn;
    const s = Math.sin(t * Math.PI) * bow + side * r * Math.sin((i / n) * Math.PI);
    return { x: mix(a.x, b.x, t) + nx * s, y: mix(a.y, b.y, t) + ny * s };
  });
  for (const [r, col, mode, al] of [[thick * 1.7, glow, 'lighter', 0.55], [thick, '#120304', 'source-over', 0.92], [thick * 0.42, '#ffffff', 'lighter', Math.max(0, 1 - (1 - fade) * 3)]] as const) {
    g.globalCompositeOperation = mode;
    g.globalAlpha = al * fade;
    g.fillStyle = col;
    g.beginPath();
    line(r, 1).forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](p.x, p.y));
    line(r, -1).reverse().forEach((p) => g.lineTo(p.x, p.y));
    g.fill();
  }
}

const MOVES: Record<Way, Move> = {
  breath: (fx, b, c, size) => {
    const puffs = Array.from({ length: b.power > 1 ? 84 : 46 }, (_, i) => ({ to: inside(b.to, -0.02), at: (i / (b.power > 1 ? 84 : 46)) * 0.5, z: rnd(0.75, 1.25), up: rnd(-0.1, 0.1) * size, turn: rnd(0, 6) }));
    const lick = b.kind === 'R' ? -0.16 : 0;
    const thick = b.kind === 'R' ? 1 : b.kind === 'U' || b.kind === 'W' ? 0.4 : 0.65;
    return {
      ms: 1050, hit: 0.26,
      draw(g, k, ms) {
        for (const p of puffs) {
          const t = clamp((k - p.at) / 0.4);
          if (!t || t >= 1) continue;
          const go = 1 - (1 - t) ** 2.2;
          const x = mix(b.from.x, p.to.x, go) + Math.sin(ms / 90 + p.turn) * size * 0.02 * go;
          const y = mix(b.from.y, p.to.y, go) + p.up * go + lick * size * t * t;
          const z = size * p.z * mix(0.09, 0.62, go);
          const col = t < 0.16 ? c[2] : t < 0.5 ? c[1] : c[0];
          g.globalAlpha = Math.min(1, (1 - t) * 1.5) * (t < 0.16 ? 0.5 : 0.62) * thick;
          g.drawImage(sprite(col, false), x - z / 2, y - z / 2, z, z);
        }
        if (Math.random() < 0.6 && k < 0.8) fx.smoke(inside(b.to), 1, 30, b.kind === 'B' ? '#1c0d2c' : b.kind === 'U' ? '#cfe6f5' : '#3b332f', 0.3);
        if (k < 0.7) for (let i = 0; i < 2; i++) { const q = inside(b.to); fx.bit({ x: q.x, y: q.y, vx: rnd(-0.15, 0.15), vy: rnd(-0.3, 0.05), life: rnd(260, 620), size: rnd(5, 14), c: c[2] }); }
      },
      land() {
        if (b.kind === 'U') fx.chips(mid(b.to), ['#d6f3ff', '#8fd0ff', '#ffffff'], 34, 0.8);
        fx.ring(mid(b.to), c[1], size * 0.7);
      },
    };
  },
  claws: (fx, b, c, size) => {
    const m = mid(b.to);
    const swipes = (b.power > 1 ? [1, -1] : [1]).map((side, j) => ({ side, at: j * 0.16, w: rnd(0.95, 1.1) }));
    return {
      ms: 1050, hit: 0.1,
      draw(g, k) {
        for (const s of swipes) for (let i = 0; i < 4; i++) {
          const t = clamp((k - s.at - i * 0.012) / 0.12);
          if (!t) continue;
          const off = (i - 1.5) * size * 0.17;
          const l = size * s.w * (0.52 - Math.abs(i - 1.5) * 0.06);
          const a = { x: m.x + s.side * (l * 0.75) + off, y: m.y - l * 0.8 + Math.abs(off) * 0.2 };
          const z = { x: m.x - s.side * (l * 0.75) + off, y: m.y + l * 0.8 };
          gash(g, a, z, s.side * size * 0.1, smooth(t), size * 0.032, 1 - clamp((k - 0.55) / 0.45), c[0]);
        }
      },
      land() { fx.streaks(m, ['#ffffff', c[1], c[2]], 22, 1.3); fx.chips(m, [c[0], '#3a1412', c[1]], 10, 0.6); },
    };
  },
  blades: (fx, b, c, size) => {
    const m = mid(b.to);
    const cuts = (b.power > 1 ? [-0.6, 0.75] : [-0.6]).map((an, i) => ({ an, at: i * 0.17 }));
    const l = Math.min(size * 0.95, Math.hypot(b.to.w, b.to.h) * 0.6);
    return {
      ms: 950, hit: 0.1,
      draw(g, k) {
        for (const { an, at } of cuts) {
          const t = clamp((k - at) / 0.1);
          if (!t) continue;
          const [x, y] = [Math.cos(an) * l, Math.sin(an) * l];
          const fade = 1 - clamp((k - 0.5) / 0.5);
          gash(g, { x: m.x - x, y: m.y - y }, { x: m.x + x, y: m.y + y }, size * 0.05, smooth(t), size * 0.03, fade, c[1]);
          if (t < 1) {
            const p = { x: m.x - x + 2 * x * t, y: m.y - y + 2 * y * t };
            g.globalAlpha = 1;
            g.globalCompositeOperation = 'lighter';
            g.translate(p.x, p.y);
            g.rotate(an);
            g.fillStyle = '#ffffff';
            g.beginPath();
            g.moveTo(size * 0.26, 0);
            g.lineTo(-size * 0.34, -size * 0.045);
            g.lineTo(-size * 0.28, size * 0.03);
            g.fill();
            g.rotate(-an);
            g.translate(-p.x, -p.y);
          }
        }
      },
      land() { for (const { an } of cuts) fx.streaks(m, ['#ffffff', c[2], '#dfe6f0'], 14, 1.5, { dir: an, fan: 0.25 }); fx.flash(m, size * 0.4); },
    };
  },
  arrows: (fx, b, c, size) => {
    const many = b.power > 1 ? 16 : 9;
    const len = Math.max(38, size * 0.2);
    const all = Array.from({ length: many }, (_, i) => {
      const to = inside(b.to, 0.1);
      const from = { x: b.from.x + rnd(-0.5, 0.5) * b.to.w * 0.8, y: b.from.y };
      return { from, to, c: { x: (from.x + to.x) / 2 + rnd(-40, 40), y: Math.min(from.y, to.y) - rnd(20, 90) }, at: (i / many) * 0.26, shake: rnd(0, 6), sound: false };
    });
    return {
      ms: 1250, hit: 0.24,
      draw(g, k, ms) {
        for (const a of all) {
          const t = clamp((k - a.at) / 0.2);
          if (!t) continue;
          const p = curve(a.from, a.c, a.to, t);
          const q = curve(a.from, a.c, a.to, Math.max(0, t - 0.04));
          const stuck = t >= 1;
          if (stuck && !a.sound) { a.sound = true; fx.streaks(a.to, ['#ffffff', c[1]], 5, 0.7); }
          const an = Math.atan2(p.y - q.y || a.to.y - a.c.y, p.x - q.x || a.to.x - a.c.x) + (stuck ? Math.sin(ms / 18 + a.shake) * 0.1 * Math.max(0, 1 - (k - a.at - 0.2) * 7) : 0);
          g.save();
          g.globalAlpha = 1 - clamp((k - 0.78) / 0.22);
          g.translate(p.x, p.y);
          g.rotate(an);
          if (!stuck) {
            g.globalCompositeOperation = 'lighter';
            g.fillStyle = `${c[1]}88`;
            g.beginPath();
            g.moveTo(0, 0); g.lineTo(-len * 2.6, -2.5); g.lineTo(-len * 2.6, 2.5);
            g.fill();
          }
          g.globalCompositeOperation = 'source-over';
          g.strokeStyle = '#20140c';
          g.lineWidth = 6;
          g.beginPath(); g.moveTo(-len, 0); g.lineTo(-4, 0); g.stroke();
          g.strokeStyle = '#c99a63';
          g.lineWidth = 3;
          g.stroke();
          g.fillStyle = '#eef3f8';
          if (!stuck) { g.beginPath(); g.moveTo(9, 0); g.lineTo(-7, -6); g.lineTo(-3, 0); g.lineTo(-7, 6); g.fill(); }
          g.fillStyle = c[1];
          for (const s of [-1, 1]) { g.beginPath(); g.moveTo(-len + 13, 0); g.lineTo(-len + 2, s * 7); g.lineTo(-len - 7, s * 7); g.lineTo(-len, 0); g.fill(); }
          g.restore();
        }
      },
    };
  },
  shots: (fx, b, c, size) => {
    const all = Array.from({ length: b.power > 1 ? 11 : 6 }, (_, i) => ({ from: { x: b.from.x + (i % 2 ? 1 : -1) * size * 0.16, y: b.from.y }, to: inside(b.to, 0.15), at: i * 0.05, went: false, done: false }));
    return {
      ms: 1000, hit: 0.16,
      draw(g, k) {
        g.lineCap = 'round';
        for (const a of all) {
          const t = clamp((k - a.at) / 0.11);
          if (!t) continue;
          if (!a.went) { a.went = true; fx.flash(a.from, size * 0.13, c[2], 110); }
          if (t >= 1) {
            if (!a.done) { a.done = true; fx.ring(a.to, c[1], size * 0.2, 320, 8); fx.flash(a.to, size * 0.24, c[1], 200); fx.streaks(a.to, ['#ffffff', c[1], c[2]], 12, 1.2); fx.smoke(a.to, 1, 8); }
            continue;
          }
          const [x0, y0, x1, y1] = [t - 0.45, t - 0.45, t, t].map((v, i) => (i % 2 ? mix(a.from.y, a.to.y, Math.max(0, v)) : mix(a.from.x, a.to.x, Math.max(0, v)))) as [number, number, number, number];
          for (const [w, col] of [[size * 0.09, c[0]], [size * 0.05, c[1]], [size * 0.022, '#ffffff']] as const) {
            g.strokeStyle = col;
            g.lineWidth = w;
            g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
          }
        }
      },
    };
  },
  spell: (fx, b, c, size) => {
    const m = { x: mix(b.from.x, b.to.x + b.to.w / 2, 0.25), y: mix(b.from.y, b.to.y + b.to.h / 2, 0.25) };
    const r = size * 0.34;
    const orbs = Array.from({ length: b.power > 1 ? 7 : 4 }, (_, i, n = b.power > 1 ? 7 : 4) => ({ from: { x: m.x + Math.cos((i / n) * Math.PI * 2) * r * 0.8, y: m.y + Math.sin((i / n) * Math.PI * 2) * r * 0.4 }, to: inside(b.to, 0.18), c: { x: m.x + (i % 2 ? 1 : -1) * rnd(0.5, 1.2) * size * 0.6, y: mix(m.y, b.to.y + b.to.h / 2, rnd(0.1, 0.6)) }, at: 0.24 + i * 0.03, done: false }));
    const marks = Array.from({ length: 14 }, () => [rnd(-1, 1), rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)]);
    return {
      ms: 1150, hit: 0.46,
      draw(g, k, ms) {
        const open = smooth(clamp(k / 0.2)) * (1 - clamp((k - 0.62) / 0.2));
        if (open > 0) {
          g.save();
          g.translate(m.x, m.y);
          g.scale(1, 0.5);
          g.globalAlpha = open;
          g.lineJoin = 'round';
          for (const [w, col] of [[7, c[0]], [2.5, c[2]]] as const) {
            g.strokeStyle = col;
            g.lineWidth = w;
            for (const q of [1, 0.82, 0.4]) { g.beginPath(); g.arc(0, 0, r * open * q, 0, Math.PI * 2); g.stroke(); }
            for (const turn of [0, Math.PI]) {
              g.beginPath();
              for (let i = 0; i <= 3; i++) { const an = turn + ms / 900 + (i * Math.PI * 2) / 3; g[i ? 'lineTo' : 'moveTo'](Math.cos(an) * r * 0.82 * open, Math.sin(an) * r * 0.82 * open); }
              g.stroke();
            }
            marks.forEach((q, i) => {
              const an = (i / marks.length) * Math.PI * 2 - ms / 1400;
              const [x, y] = [Math.cos(an) * r * 0.91 * open, Math.sin(an) * r * 0.91 * open];
              const z = r * 0.05;
              g.beginPath(); g.moveTo(x + q[0]! * z, y + q[1]! * z); g.lineTo(x + q[2]! * z, y + q[3]! * z); g.lineTo(x + q[1]! * z, y - q[0]! * z); g.stroke();
            });
          }
          g.restore();
        }
        for (const o of orbs) {
          const t = clamp((k - o.at) / 0.22);
          if (!t || o.done) continue;
          const e = t ** 1.5;
          g.save();
          g.globalCompositeOperation = 'lighter';
          for (let i = 9; i >= 0; i--) {
            const p = curve(o.from, o.c, o.to, Math.max(0, e - i * 0.03));
            const z = size * (i ? 0.1 * (1 - i / 11) : 0.15) * (0.5 + 0.5 * Math.min(1, t * 4));
            g.globalAlpha = i ? 0.45 * (1 - i / 10) : 1;
            g.drawImage(sprite(c[i % 2]!, !i), p.x - z / 2, p.y - z / 2, z, z);
          }
          g.restore();
          if (t >= 1) { o.done = true; fx.ring(o.to, c[1], size * 0.24, 380, 7); fx.burst(o.to, c, 10, 0.4); }
        }
      },
    };
  },
  light: (fx, b, c, size) => {
    const down = b.from.y > b.to.y + b.to.h / 2;
    const y0 = b.clip.y - 20;
    const foot = b.to.y + b.to.h;
    const y1 = down ? Math.max(foot, Math.min(b.from.y, foot + b.to.h * 0.3)) : b.clip.y + b.clip.h + 20;
    const all = Array.from({ length: b.power > 1 ? 6 : 3 }, (_, i) => i).map((i, _i, a) => ({ x: b.to.x + (b.to.w * (i + rnd(0.3, 0.7))) / a.length, w: rnd(0.07, 0.15) * size, at: i * 0.045 }));
    return {
      ms: 1100, hit: 0.16,
      draw(g, k) {
        for (const a of all) {
          const t = clamp((k - a.at) / 0.12);
          if (!t) continue;
          const fade = 1 - clamp((k - 0.45 - a.at) / 0.4);
          const w = a.w * smooth(t) * (0.6 + 0.4 * fade);
          for (const [q, col, al] of [[1.6, c[0], 0.35], [1, c[1], 0.6], [0.4, '#ffffff', 0.95]] as const) {
            const grad = g.createLinearGradient(a.x - w * q, 0, a.x + w * q, 0);
            grad.addColorStop(0, `${col}00`);
            grad.addColorStop(0.5, col);
            grad.addColorStop(1, `${col}00`);
            g.globalAlpha = al * fade;
            g.fillStyle = grad;
            g.beginPath();
            g.moveTo(a.x - w * q * 0.5, y0); g.lineTo(a.x + w * q * 0.5, y0); g.lineTo(a.x + w * q, y1); g.lineTo(a.x - w * q, y1);
            g.fill();
          }
        }
      },
      land() { fx.rays(mid(b.to), '#ffe9a8', size * 0.8, 800); fx.motes(b.to, PALETTE.W, 800); },
    };
  },
  shade: (fx, b, _, size) => {
    const all = Array.from({ length: b.power > 1 ? 10 : 6 }, (_x, i) => i).map((i, _i, a) => ({ from: { x: mix(b.from.x, b.to.x + ((i + 0.5) / a.length) * b.to.w, 0.75), y: b.from.y + rnd(-0.03, 0.12) * size }, to: inside(b.to, 0.08), bend: rnd(-0.28, 0.28) * size, w: rnd(0.045, 0.085) * size, at: rnd(0, 0.14), wave: rnd(0, 6) }));
    return {
      ms: 1250, hit: 0.3,
      draw(g, k, ms) {
        g.globalCompositeOperation = 'source-over';
        for (const a of all) {
          const grown = smooth(clamp((k - a.at) / 0.26)) * (1 - smooth(clamp((k - 0.68) / 0.3)));
          if (grown > 0.02) { g.globalAlpha = 0.95; tentacle(g, a.from, a.to, a.bend, grown, a.w, ms / 160 + a.wave, '#0b0512', '#6d3ad0'); }
        }
      },
      land() { fx.smoke(mid(b.to), 12, b.to.w * 0.3, '#160a24', 0.6); fx.burst(mid(b.to), PALETTE.B, 16, 0.4); },
    };
  },
  venom: (fx, b, _, size) => {
    const m = mid(b.to);
    const drops = Array.from({ length: 9 }, (_x, i) => ({ an: ((i + rnd(-0.3, 0.3)) / 9) * Math.PI * 2, l: rnd(0.25, 0.55) * size, w: rnd(0.01, 0.022) * size, bend: rnd(-0.12, 0.12) * size }));
    return {
      ms: 1200, hit: 0.2,
      draw(g, k, ms) {
        g.globalCompositeOperation = 'source-over';
        const spread = smooth(clamp((k - 0.2) / 0.4));
        const fade = 1 - clamp((k - 0.75) / 0.25);
        if (spread) for (const d of drops) {
          g.globalAlpha = 0.9 * fade;
          tentacle(g, m, { x: m.x + Math.cos(d.an) * d.l, y: m.y + Math.sin(d.an) * d.l }, d.bend, spread, d.w, ms / 300, '#8dff3c', '#123d06');
        }
        const shut = k < 0.2 ? smooth(k / 0.2) : 1 - clamp((k - 0.34) / 0.16);
        if (shut <= 0) return;
        g.globalAlpha = Math.min(1, shut * 2);
        for (const v of [-1, 1]) for (const h of [-1, 1]) {
          const [x, y] = [m.x + h * size * (v < 0 ? 0.2 : 0.1), m.y + v * mix(size * 0.5, size * (v < 0 ? -0.08 : 0.1), shut)];
          const long = size * (v < 0 ? 0.5 : 0.24);
          const thick = size * (v < 0 ? 0.085 : 0.05);
          g.fillStyle = '#f6f2df';
          g.strokeStyle = '#1b140c';
          g.lineWidth = 4;
          g.beginPath();
          g.moveTo(x - thick, y + v * long);
          g.quadraticCurveTo(x - thick * 0.9 + h * thick * 0.7, y + v * long * 0.45, x - h * thick * 0.6, y);
          g.quadraticCurveTo(x + thick * 0.9 + h * thick * 0.7, y + v * long * 0.45, x + thick, y + v * long);
          g.closePath();
          g.stroke();
          g.fill();
        }
      },
      land() { fx.burst(m, ['#8dff3c', '#d6ff7a', '#3f9b1c'], 26, 0.45); fx.smoke(m, 6, size * 0.2, '#2f5a12', 0.4); },
    };
  },
  quake: (fx, b, c, size) => {
    const m = mid(b.to);
    const cracks = Array.from({ length: 11 }, (_, i) => {
      const an = (i / 11) * Math.PI * 2 + rnd(-0.2, 0.2);
      let [x, y] = [0, 0];
      return Array.from({ length: 7 }, (_x, j) => { const l = size * rnd(0.06, 0.12); const q = an + rnd(-0.55, 0.55); if (j) { x += Math.cos(q) * l; y += Math.sin(q) * l; } return { x: m.x + x, y: m.y + y }; });
    });
    return {
      ms: 1200, hit: 0.14,
      draw(g, k) {
        const t = clamp((k - 0.14) / 0.14);
        if (!t) {
          const q = k / 0.14;
          g.globalCompositeOperation = 'source-over';
          g.globalAlpha = 0.65 * q;
          g.fillStyle = '#000000';
          g.beginPath();
          g.ellipse(m.x, m.y, size * mix(0.75, 0.34, q), size * mix(0.4, 0.2, q), 0, 0, Math.PI * 2);
          g.fill();
          return;
        }
        const fade = 1 - clamp((k - 0.7) / 0.3);
        g.lineJoin = 'round';
        g.lineCap = 'round';
        for (const [w, col, mode] of [[size * 0.05, c[0], 'lighter'], [size * 0.03, '#0d0906', 'source-over'], [size * 0.008, c[2], 'lighter']] as const) {
          g.globalCompositeOperation = mode;
          g.globalAlpha = fade * (mode === 'lighter' ? 0.6 : 1);
          g.strokeStyle = col;
          for (const line of cracks) {
            const upto = 1 + t * (line.length - 1);
            for (let i = 1; i < upto; i++) { g.lineWidth = w * (1 - (i - 1) / line.length); g.beginPath(); g.moveTo(line[i - 1]!.x, line[i - 1]!.y); g.lineTo(line[i]!.x, line[i]!.y); g.stroke(); }
          }
        }
      },
      land() {
        fx.ring(m, c[2], size * 0.95, 620, 16, 0.5);
        fx.ring(m, '#ffffff', size * 0.6, 460, 9, 0.5);
        fx.dust(m, size * 0.7);
        fx.chips(m, ['#8a7a68', '#5d5146', '#b8a68f', c[0]], 30, 0.95);
      },
    };
  },
  wave: (fx, b, c0, size) => {
    const c = b.kind === 'R' || b.kind === 'M' ? PALETTE.U : c0;
    const up = b.from.y > b.to.y + b.to.h / 2 ? -1 : 1;
    const base = b.to;
    return {
      ms: 1250, hit: 0.3,
      draw(g, k, ms) {
        const rise = k < 0.4 ? smooth(k / 0.4) : 1 - smooth(clamp((k - 0.5) / 0.5));
        const far = up < 0 ? b.to.y : b.to.y + b.to.h;
        for (let l = 0; l < 3; l++) {
          const top = mix(b.from.y, far, rise * (1 - l * 0.13));
          g.globalCompositeOperation = 'source-over';
          g.globalAlpha = [0.5, 0.62, 0.78][l]! * Math.min(1, rise * 3);
          const grad = g.createLinearGradient(0, top, 0, b.from.y - up * size * 0.3);
          grad.addColorStop(0, l === 2 ? '#0f4f8f' : c[0]);
          grad.addColorStop(1, `${c[0]}00`);
          g.fillStyle = grad;
          const y = (x: number) => top + Math.sin(x / (size * 0.17) + ms / (190 - l * 30) + l * 2) * size * 0.05 + Math.sin(x / (size * 0.07) - ms / 140) * size * 0.018;
          g.beginPath();
          g.moveTo(base.x, b.from.y - up * size * 0.3);
          for (let x = base.x; x <= base.x + base.w + 14; x += 14) g.lineTo(x, y(x));
          g.lineTo(base.x + base.w, b.from.y - up * size * 0.3);
          g.fill();
          g.globalAlpha = 0.9 * Math.min(1, rise * 2);
          g.strokeStyle = l ? '#dff5ff' : '#ffffff';
          g.lineWidth = size * (0.03 - l * 0.007);
          g.beginPath();
          for (let x = base.x; x <= base.x + base.w + 14; x += 14) g[x === base.x ? 'moveTo' : 'lineTo'](x, y(x));
          g.stroke();
          if (k < 0.7) for (let i = 0; i < 2; i++) { const x = base.x + Math.random() * base.w; fx.bit({ x, y: y(x), vx: rnd(-0.12, 0.12), vy: up * rnd(0.05, 0.3), g: 0.0009, life: rnd(240, 560), size: rnd(5, 16), c: '#dff5ff' }); }
        }
      },
      land() { fx.burst(mid(b.to), ['#dff5ff', c[1], '#ffffff'], 40, 0.7); },
    };
  },
  roots: (fx, b, _, size) => {
    const all = Array.from({ length: b.power > 1 ? 9 : 5 }, (_x, i) => i).map((i, _i, a) => ({ from: { x: mix(b.from.x, b.to.x + ((i + rnd(0.1, 0.9)) / a.length) * b.to.w, 0.8), y: b.from.y + rnd(-0.03, 0.1) * size }, to: inside(b.to, 0.06), bend: rnd(-0.35, 0.35) * size, w: rnd(0.035, 0.065) * size, at: rnd(0, 0.16), wave: rnd(0, 6) }));
    return {
      ms: 1350, hit: 0.32,
      draw(g, k, ms) {
        g.globalCompositeOperation = 'source-over';
        for (const a of all) {
          const grown = smooth(clamp((k - a.at) / 0.28)) * (1 - smooth(clamp((k - 0.74) / 0.25)));
          if (grown <= 0.02) continue;
          tentacle(g, a.from, a.to, a.bend, grown, a.w, ms / 700 + a.wave, '#3f6b25', '#14240b', (p, i, an) => {
            const z = a.w * 1.5 * (1 - i / 26);
            const side = i % 2 ? 1 : -1;
            g.save();
            g.translate(p.x, p.y);
            g.rotate(an + side * 1.1);
            g.fillStyle = i % 4 ? '#6fb63a' : '#a4dd57';
            g.beginPath();
            g.moveTo(0, 0); g.quadraticCurveTo(z, -z * 0.8, z * 2.3, 0); g.quadraticCurveTo(z, z * 0.8, 0, 0);
            g.fill();
            g.restore();
          });
        }
      },
      land() { fx.chips(mid(b.to), ['#6fb63a', '#a4dd57', '#3e7d2c', '#6b4a2c'], 26, 0.6); fx.dust(mid(b.to), size * 0.3, '#5b4630'); },
    };
  },
  mob: (fx, b, c, size) => {
    const n = b.power > 1 ? 15 : 8;
    const long = Math.max(26, size * 0.15);
    const all = Array.from({ length: n }, (_, i) => {
      const to = inside(b.to, 0.1);
      const from = { x: b.from.x + rnd(-0.5, 0.5) * b.to.w * 0.9, y: b.from.y + rnd(0, 30) };
      return { from, to, c: { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - rnd(30, 130) }, at: (i / n) * 0.34, spin: rnd(0.016, 0.026) * (i % 2 ? 1 : -1), done: false, torch: i % 3 > 0 };
    });
    return {
      ms: 1150, hit: 0.28,
      draw(g, k, ms) {
        g.globalCompositeOperation = 'source-over';
        for (const a of all) {
          const t = clamp((k - a.at) / 0.24);
          if (!t || a.done) continue;
          if (t >= 1) {
            a.done = true;
            if (a.torch) { fx.flash(a.to, size * 0.26, '#ff9a3c', 240); fx.burst(a.to, PALETTE.R, 14, 0.4); fx.smoke(a.to, 2, 14); } else { fx.streaks(a.to, ['#ffffff', c[1]], 9, 1); fx.chips(a.to, ['#8a7a68', '#5d5146'], 7, 0.6); }
            continue;
          }
          const p = curve(a.from, a.c, a.to, t);
          g.save();
          g.translate(p.x, p.y);
          g.rotate(ms * a.spin);
          g.strokeStyle = '#1b0f07';
          g.lineWidth = 9;
          g.lineCap = 'round';
          g.beginPath(); g.moveTo(-long / 2, 0); g.lineTo(long / 2, 0); g.stroke();
          g.strokeStyle = '#a06a3a';
          g.lineWidth = 5;
          g.stroke();
          if (!a.torch) {
            g.fillStyle = '#d7dee6';
            g.strokeStyle = '#1b0f07';
            g.lineWidth = 3;
            g.beginPath(); g.moveTo(long * 0.32, 0); g.quadraticCurveTo(long * 0.3, -long * 0.34, long * 0.12, -long * 0.42); g.quadraticCurveTo(long * 0.62, -long * 0.42, long * 0.56, 0); g.closePath(); g.stroke(); g.fill();
          }
          g.restore();
          if (a.torch) { const an = ms * a.spin; const e = { x: p.x + (Math.cos(an) * long) / 2, y: p.y + (Math.sin(an) * long) / 2 }; for (const col of PALETTE.R) fx.bit({ x: e.x + rnd(-3, 3), y: e.y + rnd(-3, 3), vy: -0.04, life: rnd(120, 300), size: rnd(0.07, 0.13) * size, c: col, g: 0 }); }
        }
      },
    };
  },
  swarm: (fx, b, c, size) => {
    const all = Array.from({ length: b.power > 1 ? 64 : 34 }, () => ({ from: { x: b.from.x + rnd(-0.5, 0.5) * b.to.w * 0.7, y: b.from.y + rnd(-10, 40) }, to: inside(b.to, 0.03), at: rnd(0, 0.3), z: rnd(0.026, 0.05) * size, p: rnd(0, 6), side: rnd(-0.3, 0.3) * size }));
    return {
      ms: 1200, hit: 0.3,
      draw(g, k, ms) {
        g.globalCompositeOperation = 'source-over';
        for (const a of all) {
          const t = clamp((k - a.at) / 0.24);
          if (!t) continue;
          const q = curve(a.from, { x: (a.from.x + a.to.x) / 2 + a.side, y: (a.from.y + a.to.y) / 2 }, a.to, t);
          const busy = t >= 1 ? size * 0.05 : size * 0.025;
          const x = q.x + Math.sin(ms / 60 + a.p) * busy;
          const y = q.y + Math.cos(ms / 47 + a.p * 2) * busy;
          g.save();
          g.globalAlpha = 1 - clamp((k - 0.78) / 0.2);
          g.translate(x, y);
          g.rotate(t >= 1 ? ms / 90 + a.p : Math.atan2(a.to.y - a.from.y, a.to.x - a.from.x));
          g.fillStyle = '#0c0a0a';
          g.strokeStyle = c[1];
          g.lineWidth = 2;
          g.beginPath(); g.ellipse(0, 0, a.z, a.z * 0.5, 0, 0, Math.PI * 2); g.stroke(); g.fill();
          const legs = Math.sin(ms / 24 + a.p) * a.z * 0.3;
          g.strokeStyle = '#0c0a0a';
          for (const s of [-1, 1]) for (const f of [-0.5, 0, 0.5]) { g.beginPath(); g.moveTo(f * a.z, 0); g.lineTo(f * a.z + legs, s * a.z * 0.95); g.stroke(); }
          g.fillStyle = c[2];
          for (const s of [-1, 1]) { g.beginPath(); g.arc(a.z * 0.7, s * a.z * 0.2, a.z * 0.14, 0, Math.PI * 2); g.fill(); }
          g.restore();
          if (t >= 1 && k < 0.75 && Math.random() < 0.04) fx.slash({ x, y }, rnd(0, 3), a.z * 4, c[2], 160, 7);
        }
      },
    };
  },
};

export async function attackWith(show: Show, fx: Fx, way: Way, b: Blow): Promise<void> {
  const c = PALETTE[b.kind];
  const size = b.size ?? Math.max(90, Math.min(460, Math.sqrt(b.to.w * Math.max(b.to.h, b.clip.h * 0.4)) * 0.95));
  const act = MOVES[way](fx, b, c, size);
  const lead = act.ms * act.hit;
  if (b.landAt && b.landAt > lead) await show.wait(b.landAt - lead);
  if (show.over) return;
  let landed = false;
  fx.shape(act.ms, (g, k) => {
    g.beginPath();
    g.rect(b.clip.x, b.clip.y, b.clip.w, b.clip.h);
    g.clip();
    act.draw(g, k, k * act.ms);
    if (!landed && k >= act.hit) { landed = true; act.land?.(); }
  });
  await show.wait(lead);
}

const FROM_BELOW: readonly Way[] = ['wave', 'roots', 'shade'];
export const around = (at: Pt, w: number, h = w): Box => ({ x: at.x - w / 2, y: at.y - h / 2, w, h });
export const joined = (all: Box[]): Box => {
  const [x, y] = [Math.min(...all.map((b) => b.x)), Math.min(...all.map((b) => b.y))];
  return { x, y, w: Math.max(...all.map((b) => b.x + b.w)) - x, h: Math.max(...all.map((b) => b.y + b.h)) - y };
};
export function kinBlow(show: Show, fx: Fx, o: CardView | undefined, from: Pt, to: Box, { power = 1.2, clip, size, landAt }: { power?: number; clip?: Box; size?: number; landAt?: number } = {}): Promise<void> {
  const way = wayOf(o);
  const m = mid(to);
  const flat = Math.abs(from.x - m.x) > Math.abs(from.y - m.y);
  const start = flat && FROM_BELOW.includes(way) ? { x: m.x, y: to.y + to.h } : from;
  const span = size ?? Math.max(48, Math.min(420, Math.sqrt(to.w * to.h) * 1.1));
  const pad = span * 0.4;
  return attackWith(show, fx, way, { from: start, to, clip: clip ?? joined([{ x: to.x - pad, y: to.y - pad, w: to.w + pad * 2, h: to.h + pad * 2 }, around(start, pad)]), kind: elementOf(o), power, size: span, landAt });
}
