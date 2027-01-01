// Sounds drawn from scratch
export const RATE = 44100;
export interface Stereo { l: Float32Array<ArrayBuffer>; r: Float32Array<ArrayBuffer> }

export type Wave = 'sine' | 'tri' | 'square' | 'saw';
interface Env {
  /** Start, in seconds. */
  at?: number;
  /** Level, 0 to 1. */
  g?: number;
  /** Attack and decay time, in seconds. */
  a?: number;
  d?: number;
  /** Time held before the decay. */
  hold?: number;
}
export interface ToneOpts extends Env { f: number; to?: number; sweep?: number; wave?: Wave; duty?: number; vib?: number; vibHz?: number; fm?: number; fmRatio?: number; fmD?: number }
export interface NoiseOpts extends Env { kind?: 'lp' | 'bp' | 'hp'; f: number; to?: number; sweep?: number; q?: number }
export interface Mode { r: number; g: number; d: number }

export function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const level = (t: number, a: number, hold: number, d: number) => (t < a ? t / a : t < a + hold ? 1 : Math.exp(-(t - a - hold) / d));
/** Smooth corner for square and saw */
const blep = (p: number, dt: number) => {
  if (p < dt) { const x = p / dt; return x + x - x * x - 1; }
  if (p > 1 - dt) { const x = (p - 1) / dt; return x * x + x + x + 1; }
  return 0;
};

export class Track {
  readonly d: Float32Array<ArrayBuffer>;
  readonly rnd: () => number;
  constructor(readonly secs: number, seed = 1) {
    this.d = new Float32Array(Math.ceil(secs * RATE));
    this.rnd = seeded(seed);
  }
  between(a: number, b: number): number { return a + this.rnd() * (b - a); }

  private span(at: number, len: number): [number, number] {
    const from = Math.max(0, Math.round(at * RATE));
    return [from, Math.min(this.d.length, from + Math.ceil(len * RATE))];
  }

  tone({ at = 0, f, to = f, sweep, g = 0.5, a = 0.002, d = 0.1, hold = 0, wave = 'sine', duty = 0.5, vib = 0, vibHz = 6, fm = 0, fmRatio = 1, fmD = d }: ToneOpts): this {
    const [from, end] = this.span(at, a + hold + d * 7);
    const sw = sweep ?? a + hold + d * 2;
    let p = 0, m = 0;
    for (let i = from; i < end; i++) {
      const t = (i - from) / RATE;
      const k = Math.min(1, t / sw);
      const hz = f * Math.pow(to / f, k) * (1 + vib * Math.sin(2 * Math.PI * vibHz * t));
      const dt = hz / RATE;
      p = (p + dt) % 1;
      m = (m + dt * fmRatio) % 1;
      let y: number;
      if (wave === 'sine') y = Math.sin(2 * Math.PI * p + (fm ? fm * Math.exp(-t / fmD) * Math.sin(2 * Math.PI * m) : 0));
      else if (wave === 'tri') y = 1 - 4 * Math.abs(p - 0.5);
      else if (wave === 'saw') y = 2 * p - 1 - blep(p, dt);
      else y = (p < duty ? 1 : -1) + 1 - 2 * duty + blep(p, dt) - blep((p + 1 - duty) % 1, dt);
      this.d[i]! += y * g * level(t, a, hold, d);
    }
    return this;
  }

  noise({ at = 0, kind = 'bp', f, to = f, sweep, q = 1, g = 0.5, a = 0.002, d = 0.1, hold = 0 }: NoiseOpts): this {
    const [from, end] = this.span(at, a + hold + d * 7);
    const sw = sweep ?? a + hold + d * 2;
    let lo = 0, band = 0;
    for (let i = from; i < end; i++) {
      const t = (i - from) / RATE;
      const hz = Math.min(RATE / 6.5, f * Math.pow(to / f, Math.min(1, t / sw)));
      const c = 2 * Math.sin((Math.PI * hz) / RATE);
      const x = this.rnd() * 2 - 1;
      lo += c * band;
      const hi = x - lo - band / q;
      band += c * hi;
      this.d[i]! += (kind === 'lp' ? lo : kind === 'hp' ? hi : band / Math.sqrt(q)) * g * level(t, a, hold, d);
    }
    return this;
  }

  /** Struck wood, metal or glass */
  strike(at: number, f: number, modes: readonly Mode[], g = 0.5, a = 0.0008): this {
    for (const m of modes) if (f * m.r < 16000) this.tone({ at, f: f * m.r, g: g * m.g, a, d: m.d });
    return this;
  }

  /** A plucked string */
  pluck(at: number, f: number, g = 0.5, ring = 0.996, bright = 0.5): this {
    const n = Math.max(2, Math.round(RATE / f));
    const s = new Float32Array(n);
    let low = 0;
    for (let i = 0; i < n; i++) { low += (this.rnd() * 2 - 1 - low) * (0.2 + bright * 0.8); s[i] = low; }
    const [from, end] = this.span(at, 3);
    for (let i = from, k = 0; i < end; i++, k = (k + 1) % n) {
      const y = s[k]!;
      s[k] = ring * 0.5 * (y + s[(k + 1) % n]!);
      this.d[i]! += y * g * Math.min(1, (i - from) / 40);
    }
    return this;
  }
}

export interface Finish {
  /** Loudness against the other sounds, in dB. */
  db?: number;
  room?: number;
  size?: number;
  damp?: number;
  drive?: number;
  /** Softens everything above this frequency. */
  soft?: number;
  crush?: number;
}

const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const PASSES = [556, 441, 341, 225];
function reverb(x: Float32Array, size: number, damp: number, spread: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(x.length);
  for (const c of COMBS) {
    const line = new Float32Array(c + spread);
    let k = 0, low = 0;
    for (let i = 0; i < x.length; i++) {
      const y = line[k]!;
      low = y * (1 - damp) + low * damp;
      line[k] = x[i]! + low * size;
      if (++k === line.length) k = 0;
      out[i]! += y / COMBS.length;
    }
  }
  for (const c of PASSES) {
    const line = new Float32Array(c + spread);
    let k = 0;
    for (let i = 0; i < out.length; i++) {
      const y = line[k]!;
      const v = out[i]!;
      line[k] = v + y * 0.5;
      out[i] = y - v;
      if (++k === line.length) k = 0;
    }
  }
  return out;
}

export function loudness({ l, r }: Stereo): number {
  const win = Math.round(0.06 * RATE);
  let best = 0, sum = 0, wasL = 0, wasR = 0, hl = 0, hr = 0;
  const e = new Float32Array(l.length);
  const c = Math.exp((-2 * Math.PI * 160) / RATE);
  for (let i = 0; i < l.length; i++) {
    hl = c * (hl + l[i]! - wasL); wasL = l[i]!;
    hr = c * (hr + r[i]! - wasR); wasR = r[i]!;
    e[i] = (hl * hl + hr * hr) / 2;
    sum += e[i]! - (i >= win ? e[i - win]! : 0);
    if (sum > best) best = sum;
  }
  return 10 * Math.log10(best / win + 1e-12);
}
export const peak = ({ l, r }: Stereo): number => { let m = 0; for (const x of [l, r]) for (const v of x) m = Math.max(m, Math.abs(v)); return m; };

const BASE_DB = -19;
const CEILING = 0.89;

export function finish(t: Track, { db = 0, room = 0, size = 0.75, damp = 0.35, drive = 0, soft = 0, crush = 0 }: Finish = {}): Stereo {
  const dry = t.d;
  let low = 0, held = 0, was = 0, flat = 0;
  for (let i = 0; i < dry.length; i++) { flat = 0.9985 * (flat + dry[i]! - was); was = dry[i]!; dry[i] = flat; }
  const k = soft ? 1 - Math.exp((-2 * Math.PI * soft) / RATE) : 1;
  let top = 1e-9;
  for (const v of dry) top = Math.max(top, Math.abs(v));
  for (let i = 0; i < dry.length; i++) {
    let v = dry[i]! / top;
    if (drive) v = Math.tanh(v * (1 + drive)) / Math.tanh(1 + drive);
    if (crush) { if (i % crush === 0) held = Math.round(v * 24) / 24; v = held; }
    low += (v - low) * k;
    dry[i] = low;
  }
  const out: Stereo = { l: Float32Array.from(dry), r: Float32Array.from(dry) };
  if (room) {
    const wl = reverb(dry, size, damp, 0);
    const wr = reverb(dry, size, damp, 23);
    for (let i = 0; i < dry.length; i++) { out.l[i]! += wl[i]! * room; out.r[i]! += wr[i]! * room; }
  }
  const gain = Math.min(CEILING / Math.max(1e-6, peak(out)), Math.pow(10, (BASE_DB + db - loudness(out)) / 20));
  const n = dry.length;
  const fade = Math.min(n, Math.round(0.05 * RATE));
  for (let i = 0; i < n; i++) {
    const f = gain * Math.min(1, (n - 1 - i) / fade);
    out.l[i]! *= f;
    out.r[i]! *= f;
  }
  let end = n;
  while (end > 1000 && Math.abs(out.l[end - 1]!) < 2e-4 && Math.abs(out.r[end - 1]!) < 2e-4) end--;
  return { l: out.l.slice(0, end), r: out.r.slice(0, end) };
}
