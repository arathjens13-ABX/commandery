import { finish, Track, type Finish, type Mode, type Stereo } from './dsp';
import type { SoundName, SoundSet } from './names';

type Recipe = { secs: number; fin?: Finish; draw(t: Track): void };
type Kit = Record<SoundName, Recipe>;

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

const WOOD: Mode[] = [{ r: 1, g: 1, d: 0.05 }, { r: 2.57, g: 0.45, d: 0.028 }, { r: 4.95, g: 0.2, d: 0.014 }, { r: 7.2, g: 0.08, d: 0.008 }];
const MARIMBA: Mode[] = [{ r: 1, g: 1, d: 0.24 }, { r: 3.93, g: 0.28, d: 0.07 }, { r: 9.6, g: 0.07, d: 0.025 }];
const GLASS: Mode[] = [{ r: 1, g: 1, d: 0.34 }, { r: 2.32, g: 0.4, d: 0.2 }, { r: 4.25, g: 0.22, d: 0.1 }, { r: 6.63, g: 0.1, d: 0.05 }];
const STEEL: Mode[] = [{ r: 1, g: 0.8, d: 0.2 }, { r: 1.51, g: 0.6, d: 0.16 }, { r: 2.63, g: 0.7, d: 0.13 }, { r: 3.87, g: 0.5, d: 0.09 }, { r: 5.41, g: 0.35, d: 0.06 }, { r: 7.13, g: 0.2, d: 0.04 }];
const CHIP: Mode[] = [{ r: 1, g: 1, d: 0.016 }, { r: 1.63, g: 0.7, d: 0.013 }, { r: 2.41, g: 0.45, d: 0.009 }];
const BELL: Mode[] = [{ r: 0.5, g: 0.3, d: 1.1 }, { r: 1, g: 1, d: 0.9 }, { r: 1.19, g: 0.3, d: 0.6 }, { r: 2, g: 0.45, d: 0.45 }, { r: 3.01, g: 0.22, d: 0.26 }, { r: 4.17, g: 0.12, d: 0.14 }];

// ------------------------------------------------------------------ on a table ----
const slide = (t: Track, at: number, len = 0.09, g = 0.5, up = true) =>
  t.noise({ at, f: up ? 1500 : 3800, to: up ? 4200 : 1500, sweep: len, a: len * 0.6, d: len * 0.3, q: 0.8, g }).noise({ at, kind: 'hp', f: 5200, a: len * 0.7, d: len * 0.2, g: g * 0.18 });
const flick = (t: Track, at: number, g = 0.5, f = 2600) => t.noise({ at, f, q: 0.9, a: 0.001, d: 0.009, g }).noise({ at: at + 0.004, kind: 'lp', f: 900, a: 0.001, d: 0.014, g: g * 0.8 });
const slap = (t: Track, at: number, g = 0.6, f = 150) =>
  t.noise({ at, kind: 'lp', f: 2600, to: 700, sweep: 0.03, a: 0.001, d: 0.016, g }).tone({ at, f: f * 1.5, to: f, sweep: 0.03, d: 0.05, g: g * 0.9 }).strike(at, f * 2.1, WOOD, g * 0.25);
const thump = (t: Track, at: number, f: number, d: number, g = 0.8) => t.tone({ at, f: f * 2.6, to: f, sweep: 0.05, a: 0.001, d, g }).noise({ at, kind: 'lp', f: 1100, to: 300, sweep: 0.05, a: 0.001, d: 0.025, g: g * 0.6 });
const rip = (t: Track, at: number, len: number, g = 0.5) => { for (let k = 0; k < len; k += t.between(0.004, 0.011)) t.noise({ at: at + k, f: 1500 + (k / len) * 2600 + t.between(-300, 300), q: 1.2, a: 0.0005, d: 0.005, g: g * t.between(0.4, 1) }); };
const mallet = (t: Track, at: number, n: number, g = 0.5) => t.strike(at, hz(n), MARIMBA, g).noise({ at, kind: 'lp', f: 1500, a: 0.0005, d: 0.006, g: g * 0.25 });
const chip = (t: Track, at: number, g = 0.5, f = 2300) => t.strike(at, f * t.between(0.94, 1.06), CHIP, g).noise({ at, f: 4200, a: 0.0005, d: 0.003, g: g * 0.5 });

const ROOM: Finish = { room: 0.12, size: 0.5, damp: 0.6 };
const onTable = (db: number, more: Finish = {}): Finish => ({ ...ROOM, db, ...more });
const putDown = (more: (t: Track) => void): Recipe => ({ secs: 0.9, fin: onTable(-3), draw: (t) => { slide(t, 0, 0.08, 0.35); slap(t, 0.09, 0.45); more(t); } });

const table: Kit = {
  draw: { secs: 0.35, fin: onTable(-9), draw: (t) => { slide(t, 0, 0.11, 0.5); flick(t, 0.115, 0.4); } },
  shuffle: { secs: 1.3, fin: onTable(-7), draw: (t) => {
    for (let i = 0, at = 0.02; i < 30; i++) { flick(t, at, 0.18 + 0.3 * Math.sin((i / 30) * Math.PI), t.between(1900, 3200)); at += 0.012 + 0.012 * Math.abs(i / 15 - 1); }
    for (let i = 0; i < 24; i++) flick(t, 0.68 + i * 0.011, 0.12 + i * 0.008, 2000 + i * 90);
    slap(t, 0.99, 0.5);
  } },
  land: { secs: 0.5, fin: onTable(-3), draw: (t) => { slide(t, 0, 0.05, 0.25); slap(t, 0.05, 0.7, 105); } },
  tap: { secs: 0.2, fin: onTable(-13), draw: (t) => { slide(t, 0, 0.035, 0.35); flick(t, 0.04, 0.5, 2100); } },
  untap: { secs: 0.7, fin: onTable(-9), draw: (t) => { for (let i = 0; i < 6; i++) { slide(t, i * 0.06, 0.03, 0.2); flick(t, i * 0.06 + 0.03, 0.35 + i * 0.04, 1900 + i * 160); } } },
  castW: putDown((t) => { t.strike(0.1, hz(84), GLASS, 0.3); t.strike(0.17, hz(91), GLASS, 0.18); }),
  castU: putDown((t) => { for (const [i, f] of [620, 880, 760].entries()) t.tone({ at: 0.1 + i * 0.075, f, to: f * 1.9, sweep: 0.05, a: 0.003, d: 0.035, g: 0.4 - i * 0.08 }); }),
  castB: putDown((t) => { t.tone({ at: 0.09, f: hz(43), wave: 'saw', a: 0.05, d: 0.2, g: 0.16, vib: 0.006 }).tone({ at: 0.09, f: hz(44), wave: 'saw', a: 0.08, d: 0.18, g: 0.1 }).noise({ at: 0.1, kind: 'lp', f: 500, a: 0.06, d: 0.14, g: 0.3 }); }),
  castR: putDown((t) => { t.noise({ at: 0.09, kind: 'hp', f: 2600, a: 0.012, d: 0.05, g: 0.4 }).noise({ at: 0.13, f: 700, to: 1500, a: 0.05, d: 0.13, g: 0.45 }); for (let i = 0; i < 9; i++) flick(t, t.between(0.15, 0.5), t.between(0.08, 0.25), t.between(2500, 5000)); }),
  castG: putDown((t) => { mallet(t, 0.1, 60, 0.45); mallet(t, 0.17, 67, 0.35); }),
  castM: putDown((t) => { t.strike(0.1, 1250, STEEL, 0.25); }),
  place: { secs: 0.45, fin: onTable(-6), draw: (t) => { slide(t, 0, 0.05, 0.25); slap(t, 0.05, 0.6, 165); } },
  trigger: { secs: 0.4, fin: onTable(-11), draw: (t) => { t.strike(0, 720, WOOD, 0.5); t.strike(0.075, 960, WOOD, 0.45); } },
  counter: { secs: 0.7, fin: onTable(-2), draw: (t) => { slap(t, 0, 0.8, 120); rip(t, 0.09, 0.2, 0.5); flick(t, 0.36, 0.3); } },
  commander: { secs: 1.6, fin: onTable(1, { room: 0.22, size: 0.7 }), draw: (t) => { for (let i = 0; i < 8; i++) t.strike(i * 0.045, 170 + i * 6, WOOD, 0.15 + i * 0.05); thump(t, 0.38, 62, 0.16, 1); slap(t, 0.38, 0.6, 110); for (const [i, n] of [72, 79, 84].entries()) t.strike(0.42 + i * 0.07, hz(n), GLASS, 0.24); } },
  token: { secs: 0.3, fin: onTable(-8), draw: (t) => { chip(t, 0, 0.6); chip(t, 0.055, 0.4, 2500); chip(t, 0.095, 0.2, 2600); } },
  equip: { secs: 0.7, fin: onTable(-7), draw: (t) => { t.strike(0, 1650, STEEL, 0.35); t.strike(0.07, 2150, STEEL, 0.3); flick(t, 0.07, 0.4); } },
  flip: { secs: 0.5, fin: onTable(-7), draw: (t) => { slide(t, 0, 0.1, 0.45); slide(t, 0.11, 0.07, 0.35, false); slap(t, 0.2, 0.45, 170); } },
  attack: { secs: 0.8, fin: onTable(-2), draw: (t) => { slide(t, 0, 0.1, 0.35); thump(t, 0.08, 85, 0.07, 0.8); thump(t, 0.24, 75, 0.1, 1); t.strike(0.24, 210, WOOD, 0.3); } },
  block: { secs: 0.5, fin: onTable(-3), draw: (t) => { t.strike(0, 430, WOOD, 0.9); t.strike(0.012, 640, WOOD, 0.6); slap(t, 0.01, 0.5, 130); } },
  hit: { secs: 0.45, fin: onTable(-2), draw: (t) => { thump(t, 0, 72, 0.06, 0.9); slap(t, 0.002, 0.6, 140); } },
  hitBig: { secs: 1, fin: onTable(2, { drive: 1.2, room: 0.2 }), draw: (t) => { thump(t, 0, 48, 0.17, 1); slap(t, 0.002, 0.8, 95); t.noise({ kind: 'lp', f: 2200, to: 200, sweep: 0.2, d: 0.08, g: 0.7 }); for (let i = 0; i < 6; i++) chip(t, t.between(0.08, 0.35), t.between(0.05, 0.16), t.between(900, 2200)); } },
  burn: { secs: 0.9, fin: onTable(-2, { drive: 0.6 }), draw: (t) => { t.noise({ f: 400, to: 1900, sweep: 0.12, a: 0.06, d: 0.13, g: 0.9, q: 0.7 }); thump(t, 0.08, 70, 0.08, 0.6); for (let i = 0; i < 14; i++) flick(t, t.between(0.08, 0.6), t.between(0.1, 0.35), t.between(2200, 5200)); } },
  die: { secs: 0.7, fin: onTable(-4), draw: (t) => { rip(t, 0, 0.24, 0.6); slap(t, 0.27, 0.55, 95); } },
  wipe: { secs: 2, fin: onTable(3, { drive: 1, room: 0.25, size: 0.75 }), draw: (t) => { t.noise({ f: 300, to: 2400, sweep: 0.45, a: 0.4, d: 0.12, q: 0.6, g: 0.8 }); thump(t, 0.42, 42, 0.3, 1.2); for (let i = 0; i < 20; i++) { const at = 0.45 + Math.pow(t.rnd(), 1.4) * 1; flick(t, at, t.between(0.1, 0.35), t.between(1500, 3400)); if (i % 3 === 0) chip(t, at, 0.15); } } },
  exile: { secs: 1, fin: onTable(-4, { room: 0.3, size: 0.75 }), draw: (t) => { t.noise({ f: 700, to: 6000, sweep: 0.38, a: 0.36, d: 0.02, q: 1.4, g: 0.6 }); t.strike(0.39, hz(96), GLASS, 0.25); } },
  bounce: { secs: 0.45, fin: onTable(-7), draw: (t) => { flick(t, 0, 0.5, 2000); slide(t, 0.02, 0.17, 0.5); } },
  heal: { secs: 1, fin: onTable(-6), draw: (t) => { for (const [i, n] of [79, 83, 86].entries()) t.strike(i * 0.085, hz(n), GLASS, 0.4); } },
  lose: { secs: 0.6, fin: onTable(-4), draw: (t) => { thump(t, 0, 90, 0.06, 0.7); mallet(t, 0.02, 50, 0.4); mallet(t, 0.12, 47, 0.4); } },
  plus: { secs: 0.7, fin: onTable(-8), draw: (t) => { mallet(t, 0, 72, 0.45); mallet(t, 0.075, 79, 0.45); } },
  minus: { secs: 0.7, fin: onTable(-8), draw: (t) => { mallet(t, 0, 67, 0.45); mallet(t, 0.085, 61, 0.45); } },
  poison: { secs: 0.8, fin: onTable(-5), draw: (t) => { for (let i = 0; i < 7; i++) { const f = t.between(220, 520); t.tone({ at: i * 0.07 + t.between(0, 0.03), f, to: f * 2.4, sweep: 0.06, a: 0.004, d: 0.03, g: t.between(0.3, 0.6) }); } } },
  crown: { secs: 1.2, fin: onTable(-4, { room: 0.2 }), draw: (t) => { for (let i = 0; i < 5; i++) t.strike(i * 0.05, 2400 + i * 140, STEEL, 0.2); t.strike(0.28, hz(79), GLASS, 0.4); t.strike(0.28, hz(84), GLASS, 0.3); } },
  roll: { secs: 0.9, fin: onTable(-5), draw: (t) => { for (let i = 0; i < 15; i++) { const at = i * 0.042 + t.between(0, 0.022); t.strike(at, t.between(900, 1700), WOOD, t.between(0.2, 0.6)); flick(t, at, 0.12); } } },
  slam: { secs: 0.6, fin: onTable(-1), draw: (t) => { for (const [i, g] of [1, 0.45, 0.2].entries()) { t.strike([0, 0.1, 0.16][i]!, 1150, WOOD, 0.6 * g); slap(t, [0, 0.1, 0.16][i]!, 0.6 * g, 120); } } },
  coin: { secs: 1.2, fin: onTable(-5), draw: (t) => { t.strike(0, 2750, STEEL, 0.5); for (let i = 0; i < 7; i++) t.strike(0.42 + 0.3 * (1 - Math.pow(0.72, i)), 2300, STEEL, 0.28 * Math.pow(0.78, i)); } },
  nat20: { secs: 1.5, fin: onTable(-2, { room: 0.25, size: 0.7 }), draw: (t) => { for (const [i, n] of [72, 76, 79, 84, 88].entries()) { mallet(t, i * 0.07, n, 0.4); t.strike(i * 0.07, hz(n + 12), GLASS, 0.14); } } },
  turn: { secs: 1.1, fin: onTable(-3), draw: (t) => { mallet(t, 0, 76, 0.5); mallet(t, 0.13, 83, 0.5); t.strike(0.13, hz(95), GLASS, 0.08); } },
  nudge: { secs: 0.7, fin: onTable(-4), draw: (t) => { t.strike(0, 520, WOOD, 0.7); t.strike(0.13, 520, WOOD, 0.7); mallet(t, 0.13, 76, 0.25); } },
  clock: { secs: 0.25, fin: onTable(-7), draw: (t) => { t.strike(0, 1900, WOOD, 0.6); chip(t, 0, 0.25, 3100); } },
  out: { secs: 1.4, fin: onTable(1, { room: 0.25, size: 0.7 }), draw: (t) => { thump(t, 0, 55, 0.2, 1); for (const [i, n] of [55, 51, 48].entries()) mallet(t, 0.12 + i * 0.16, n, 0.5); } },
  win: { secs: 2.4, fin: onTable(0, { room: 0.25, size: 0.7 }), draw: (t) => { for (const [n, at] of [[67, 0], [72, 0.13], [76, 0.26], [79, 0.39], [84, 0.6]] as const) { mallet(t, at, n, 0.5); mallet(t, at, n - 12, 0.3); } for (const n of [84, 88, 91]) t.strike(0.6, hz(n), GLASS, 0.2); thump(t, 0.6, 65, 0.15, 0.5); } },
  defeat: { secs: 2.2, fin: onTable(-1, { room: 0.25, size: 0.7 }), draw: (t) => { for (const [n, at] of [[67, 0], [63, 0.2], [60, 0.4], [55, 0.68]] as const) { mallet(t, at, n, 0.5); mallet(t, at, n - 12, 0.4); } thump(t, 0.68, 50, 0.2, 0.5); } },
};

// ------------------------------------------------------------------ magic ----
const drum = (t: Track, at: number, f: number, d: number, g = 1) => t.tone({ at, f: f * 1.9, to: f, sweep: 0.09, a: 0.002, d, g }).tone({ at, f: f * 2.8, to: f * 1.6, sweep: 0.05, a: 0.002, d: d * 0.4, g: g * 0.35 }).noise({ at, kind: 'lp', f: 900, to: 250, sweep: 0.06, a: 0.001, d: 0.03, g: g * 0.55 });
const whoosh = (t: Track, at: number, len: number, lo: number, hi: number, g = 0.5) => t.noise({ at, f: lo, to: hi, sweep: len, a: len * 0.65, d: len * 0.22, q: 1.6, g }).noise({ at, f: lo * 1.7, to: hi * 1.5, sweep: len, a: len * 0.75, d: len * 0.15, q: 1, g: g * 0.35 });
const harp = (t: Track, at: number, n: number, g = 0.5) => t.pluck(at, hz(n), g, 0.9965, 0.35).tone({ at, f: hz(n), d: 0.3, g: g * 0.25 });
const bell = (t: Track, at: number, n: number, g = 0.4) => t.strike(at, hz(n), BELL, g);
const pad = (t: Track, at: number, n: number, a: number, d: number, g = 0.2) => { for (const k of [0.996, 1.004]) t.tone({ at, f: hz(n) * k, wave: 'tri', a, d, g, vib: 0.003, vibHz: 5 }).tone({ at, f: hz(n) * 2 * k, a: a * 1.4, d: d * 0.8, g: g * 0.3 }); };
const brass = (t: Track, at: number, n: number, hold: number, g = 0.3) => t.tone({ at, f: hz(n), fm: 2.2, fmRatio: 1, fmD: hold * 2.5, a: 0.035, hold, d: 0.14, g, vib: 0.002 }).tone({ at, f: hz(n) * 1.004, fm: 1.6, fmRatio: 1, fmD: hold * 2, a: 0.05, hold, d: 0.16, g: g * 0.6 });
const shimmer = (t: Track, at: number, len: number, lo: number, hi: number, n: number, g = 0.12) => { for (let i = 0; i < n; i++) t.tone({ at: at + (i / n) * len + t.between(0, 0.02), f: t.between(lo, hi), a: 0.002, d: t.between(0.06, 0.16), g: g * t.between(0.4, 1) }); };

const echo = (db: number, room = 0.4, size = 0.8, more: Finish = {}): Finish => ({ db, room, size, damp: 0.35, ...more });
const blade = (t: Track, at: number, f: number, g = 0.3) => t.strike(at, f, STEEL.map((m) => ({ ...m, d: m.d * 1.8 })), g).noise({ at, kind: 'hp', f: 4500, a: 0.001, d: 0.02, g: g * 0.6 });

const spell: Kit = {
  draw: { secs: 0.7, fin: echo(-10, 0.25), draw: (t) => { whoosh(t, 0, 0.12, 1200, 3600, 0.4); harp(t, 0.09, 81, 0.22); } },
  shuffle: { secs: 1.6, fin: echo(-7, 0.3), draw: (t) => { for (let i = 0; i < 26; i++) flick(t, 0.02 + i * 0.027, 0.2 + 0.25 * Math.sin((i / 26) * Math.PI), t.between(1900, 3400)); for (const [i, n] of [64, 69, 71, 76, 81].entries()) harp(t, 0.45 + i * 0.06, n, 0.22); } },
  land: { secs: 1.2, fin: echo(-3, 0.3), draw: (t) => { drum(t, 0, 62, 0.14, 0.9); t.noise({ kind: 'lp', f: 400, to: 140, a: 0.01, d: 0.12, g: 0.7 }); harp(t, 0.04, 52, 0.3); harp(t, 0.09, 59, 0.2); } },
  tap: { secs: 0.4, fin: echo(-14, 0.25), draw: (t) => { flick(t, 0, 0.25, 2400); t.tone({ at: 0.01, f: hz(88), d: 0.05, g: 0.35 }); } },
  untap: { secs: 1, fin: echo(-9, 0.35), draw: (t) => { for (const [i, n] of [64, 69, 71, 76, 81, 83].entries()) harp(t, i * 0.045, n, 0.3); } },
  castW: { secs: 1.8, fin: echo(-3, 0.5, 0.84), draw: (t) => { whoosh(t, 0, 0.2, 900, 4200, 0.25); for (const n of [74, 78, 81]) pad(t, 0.05, n, 0.12, 0.3, 0.12); bell(t, 0.18, 86, 0.22); bell(t, 0.26, 93, 0.12); } },
  castU: { secs: 1.6, fin: echo(-3, 0.5, 0.84), draw: (t) => { whoosh(t, 0, 0.32, 2600, 500, 0.4); for (const [i, n] of [83, 78, 76, 71].entries()) t.tone({ at: 0.06 + i * 0.07, f: hz(n), to: hz(n) * 0.97, d: 0.14, g: 0.3, fm: 1.2, fmRatio: 2, fmD: 0.05 }); } },
  castB: { secs: 1.8, fin: echo(-2, 0.45, 0.84), draw: (t) => { whoosh(t, 0, 0.35, 250, 900, 0.5); pad(t, 0, 38, 0.18, 0.35, 0.28); pad(t, 0.04, 44, 0.22, 0.3, 0.2); t.tone({ at: 0.1, f: hz(62), to: hz(56), sweep: 0.5, a: 0.12, d: 0.2, g: 0.14, vib: 0.02 }); } },
  castR: { secs: 1.5, fin: echo(-1, 0.35, 0.78, { drive: 0.7 }), draw: (t) => { t.noise({ f: 300, to: 2200, sweep: 0.22, a: 0.17, d: 0.12, q: 0.7, g: 0.9 }); drum(t, 0.17, 58, 0.14, 0.7); for (let i = 0; i < 12; i++) flick(t, t.between(0.12, 0.6), t.between(0.08, 0.28), t.between(2400, 5200)); } },
  castG: { secs: 1.6, fin: echo(-3, 0.4), draw: (t) => { for (const [i, n] of [50, 57, 62, 66, 69].entries()) harp(t, i * 0.055, n, 0.4); drum(t, 0, 73, 0.1, 0.45); t.noise({ at: 0.05, f: 2600, to: 1500, a: 0.12, d: 0.12, q: 0.6, g: 0.18 }); } },
  castM: { secs: 1.6, fin: echo(-3, 0.45), draw: (t) => { whoosh(t, 0, 0.2, 700, 2600, 0.3); blade(t, 0.14, 830, 0.22); for (const n of [69, 76]) pad(t, 0.06, n, 0.12, 0.22, 0.12); } },
  place: { secs: 1, fin: echo(-6, 0.3), draw: (t) => { slap(t, 0, 0.35, 130); drum(t, 0, 80, 0.09, 0.5); harp(t, 0.03, 64, 0.2); } },
  trigger: { secs: 1, fin: echo(-11, 0.4), draw: (t) => { bell(t, 0, 88, 0.3); bell(t, 0.07, 95, 0.16); } },
  counter: { secs: 1.6, fin: echo(-1, 0.4), draw: (t) => { whoosh(t, 0, 0.14, 3000, 500, 0.5); drum(t, 0.13, 66, 0.12, 0.8); for (let i = 0; i < 16; i++) t.strike(0.13 + Math.pow(t.rnd(), 1.7) * 0.4, t.between(1800, 5200), GLASS, t.between(0.05, 0.18)); } },
  commander: { secs: 2.8, fin: echo(2, 0.45, 0.86), draw: (t) => { for (const [i, g] of [0.35, 0.5, 0.7].entries()) drum(t, i * 0.1, 70, 0.1, g); drum(t, 0.34, 48, 0.32, 1); for (const n of [50, 57, 62, 66]) brass(t, 0.34, n, 0.5, 0.17); bell(t, 0.36, 86, 0.14); } },
  token: { secs: 0.8, fin: echo(-8, 0.35), draw: (t) => { t.tone({ f: hz(69), to: hz(81), sweep: 0.05, d: 0.06, g: 0.4 }); bell(t, 0.05, 88, 0.16); flick(t, 0, 0.2); } },
  equip: { secs: 1.2, fin: echo(-6, 0.35), draw: (t) => { t.noise({ f: 2200, to: 6000, sweep: 0.16, a: 0.13, d: 0.04, q: 3, g: 0.35 }); blade(t, 0.15, 1240, 0.3); } },
  flip: { secs: 1.5, fin: echo(-5, 0.45), draw: (t) => { whoosh(t, 0, 0.3, 500, 3600, 0.4); shimmer(t, 0.1, 0.35, 1200, 3800, 14, 0.2); pad(t, 0.25, 66, 0.05, 0.25, 0.12); } },
  attack: { secs: 1.5, fin: echo(-1, 0.35), draw: (t) => { drum(t, 0, 68, 0.11, 0.8); drum(t, 0.15, 68, 0.11, 0.65); drum(t, 0.3, 52, 0.22, 1); brass(t, 0.28, 45, 0.22, 0.2); brass(t, 0.28, 52, 0.22, 0.13); } },
  block: { secs: 1.2, fin: echo(-2, 0.3), draw: (t) => { blade(t, 0, 620, 0.45); blade(t, 0.006, 910, 0.25); drum(t, 0, 95, 0.08, 0.6); } },
  hit: { secs: 0.9, fin: echo(-2, 0.25, 0.7), draw: (t) => { drum(t, 0, 66, 0.1, 1); t.noise({ f: 1800, to: 600, d: 0.03, g: 0.7, q: 0.7 }); } },
  hitBig: { secs: 1.8, fin: echo(3, 0.35, 0.82, { drive: 1.4 }), draw: (t) => { drum(t, 0, 42, 0.32, 1.2); t.noise({ kind: 'lp', f: 2800, to: 180, sweep: 0.3, d: 0.12, g: 0.8 }); blade(t, 0.004, 340, 0.12); } },
  burn: { secs: 1.5, fin: echo(0, 0.3, 0.78, { drive: 1 }), draw: (t) => { t.noise({ f: 350, to: 2400, sweep: 0.1, a: 0.07, d: 0.18, q: 0.7, g: 1 }); drum(t, 0.07, 50, 0.18, 0.9); for (let i = 0; i < 16; i++) flick(t, t.between(0.1, 0.8), t.between(0.06, 0.25), t.between(2400, 5400)); } },
  die: { secs: 1.5, fin: echo(-3, 0.45, 0.84), draw: (t) => { rip(t, 0, 0.16, 0.35); t.tone({ at: 0.02, f: hz(57), to: hz(45), sweep: 0.5, wave: 'tri', a: 0.02, d: 0.2, g: 0.35, vib: 0.012 }); t.tone({ at: 0.02, f: hz(60), to: hz(47), sweep: 0.5, a: 0.02, d: 0.18, g: 0.2 }); t.noise({ at: 0.06, f: 1400, to: 350, sweep: 0.4, a: 0.05, d: 0.16, q: 1.2, g: 0.4 }); } },
  wipe: { secs: 3.2, fin: echo(4, 0.5, 0.88, { drive: 1.2 }), draw: (t) => { t.noise({ f: 200, to: 3200, sweep: 0.6, a: 0.55, d: 0.06, q: 0.8, g: 0.6 }); pad(t, 0, 38, 0.5, 0.1, 0.2); drum(t, 0.6, 36, 0.55, 1.4); t.noise({ at: 0.6, kind: 'lp', f: 3000, to: 120, sweep: 0.9, a: 0.003, d: 0.35, g: 1 }); for (const n of [38, 44]) brass(t, 0.6, n, 0.4, 0.14); } },
  exile: { secs: 2, fin: echo(-3, 0.6, 0.87), draw: (t) => { whoosh(t, 0, 0.42, 600, 6000, 0.4); for (const n of [74, 81, 86]) pad(t, 0, n, 0.38, 0.12, 0.1); bell(t, 0.42, 98, 0.3); bell(t, 0.42, 91, 0.2); } },
  bounce: { secs: 1.1, fin: echo(-6, 0.4), draw: (t) => { whoosh(t, 0, 0.26, 500, 3000, 0.45); t.tone({ f: hz(64), to: hz(83), sweep: 0.24, a: 0.03, d: 0.1, g: 0.25 }); } },
  heal: { secs: 1.8, fin: echo(-6, 0.5, 0.84), draw: (t) => { for (const [i, n] of [74, 78, 81, 86].entries()) harp(t, i * 0.07, n, 0.35); for (const n of [62, 69]) pad(t, 0.05, n, 0.15, 0.3, 0.1); bell(t, 0.28, 93, 0.1); } },
  lose: { secs: 1.2, fin: echo(-4, 0.35), draw: (t) => { drum(t, 0, 58, 0.1, 0.7); t.tone({ f: hz(55), to: hz(48), sweep: 0.3, wave: 'tri', a: 0.01, d: 0.16, g: 0.4, vib: 0.01 }); } },
  plus: { secs: 1.2, fin: echo(-7, 0.4), draw: (t) => { whoosh(t, 0, 0.16, 500, 2200, 0.2); for (const [i, n] of [62, 69, 74].entries()) harp(t, i * 0.055, n, 0.4); } },
  minus: { secs: 1.2, fin: echo(-6, 0.4), draw: (t) => { for (const [i, n] of [69, 63, 57].entries()) harp(t, i * 0.065, n, 0.4); t.noise({ f: 900, to: 300, a: 0.04, d: 0.1, q: 1.4, g: 0.25 }); } },
  poison: { secs: 1.4, fin: echo(-4, 0.35), draw: (t) => { for (let i = 0; i < 9; i++) { const f = t.between(150, 420); t.tone({ at: i * 0.06 + t.between(0, 0.03), f, to: f * 2.6, sweep: 0.07, a: 0.005, d: 0.035, g: t.between(0.25, 0.55) }); } pad(t, 0, 45, 0.1, 0.2, 0.14); pad(t, 0, 51, 0.1, 0.2, 0.12); } },
  crown: { secs: 2.2, fin: echo(-2, 0.45, 0.84), draw: (t) => { for (const [i, n] of [62, 66, 69].entries()) brass(t, i * 0.11, n, i === 2 ? 0.3 : 0.06, 0.25); bell(t, 0.22, 86, 0.2); shimmer(t, 0.24, 0.4, 2200, 5200, 12, 0.1); } },
  roll: { secs: 1.1, fin: echo(-5, 0.3), draw: (t) => { for (let i = 0; i < 15; i++) t.strike(i * 0.042 + t.between(0, 0.022), t.between(1100, 2100), WOOD, t.between(0.2, 0.6)); whoosh(t, 0, 0.6, 500, 2400, 0.2); } },
  slam: { secs: 1.4, fin: echo(1, 0.35), draw: (t) => { drum(t, 0, 54, 0.2, 1); t.strike(0, 900, WOOD, 0.4); bell(t, 0.01, 74, 0.14); } },
  coin: { secs: 1.6, fin: echo(-4, 0.4), draw: (t) => { bell(t, 0, 98, 0.35); t.strike(0, 2900, STEEL, 0.3); for (let i = 0; i < 6; i++) t.strike(0.42 + 0.3 * (1 - Math.pow(0.72, i)), 2500, STEEL, 0.24 * Math.pow(0.78, i)); } },
  nat20: { secs: 2.6, fin: echo(0, 0.5, 0.86), draw: (t) => { for (const [i, n] of [62, 66, 69, 74, 78, 81].entries()) harp(t, i * 0.045, n, 0.35); for (const n of [62, 69, 74, 78]) brass(t, 0.27, n, 0.35, 0.13); shimmer(t, 0.3, 0.7, 2200, 5600, 24, 0.12); } },
  turn: { secs: 2, fin: echo(-3, 0.45, 0.84), draw: (t) => { bell(t, 0, 76, 0.4); bell(t, 0.14, 83, 0.4); harp(t, 0, 52, 0.2); } },
  nudge: { secs: 1.4, fin: echo(-4, 0.4), draw: (t) => { bell(t, 0, 83, 0.35); bell(t, 0.13, 83, 0.35); } },
  clock: { secs: 0.6, fin: echo(-6, 0.25), draw: (t) => { t.strike(0, 1500, WOOD, 0.5); bell(t, 0, 91, 0.12); } },
  out: { secs: 2.6, fin: echo(2, 0.5, 0.86), draw: (t) => { drum(t, 0, 40, 0.4, 1.1); for (const n of [38, 45, 50, 53]) brass(t, 0.06, n, 0.4, 0.15); bell(t, 0.05, 50, 0.25); } },
  win: { secs: 4, fin: echo(1, 0.45, 0.86), draw: (t) => { for (const [n, at, len] of [[62, 0, 0.08], [62, 0.16, 0.05], [66, 0.28, 0.08], [69, 0.44, 0.14]] as const) { brass(t, at, n, len, 0.25); brass(t, at, n - 12, len, 0.15); } for (const n of [50, 57, 62, 66, 69, 74]) brass(t, 0.72, n, 0.9, 0.14); drum(t, 0, 60, 0.12, 0.5); drum(t, 0.44, 60, 0.12, 0.6); drum(t, 0.72, 46, 0.4, 0.9); bell(t, 0.74, 86, 0.14); shimmer(t, 0.8, 0.9, 2200, 5200, 22, 0.08); } },
  defeat: { secs: 3.6, fin: echo(-1, 0.55, 0.88), draw: (t) => { for (const [n, at] of [[69, 0], [65, 0.28], [62, 0.56]] as const) { brass(t, at, n - 12, 0.16, 0.22); harp(t, at, n, 0.25); } for (const n of [38, 45, 50, 53]) brass(t, 0.9, n, 0.6, 0.15); drum(t, 0.9, 42, 0.4, 0.7); } },
};

// ------------------------------------------------------------------ arcade ----
const beep = (t: Track, at: number, n: number, len: number, g = 0.4, duty = 0.25, d = 0.03) => t.tone({ at, f: hz(n), wave: 'square', duty, a: 0.001, hold: len, d, g });
const run = (t: Track, notes: readonly number[], step: number, g = 0.4, duty = 0.25, last = 0.06) => notes.forEach((n, i) => beep(t, i * step, n, step * 0.75, g, duty, i === notes.length - 1 ? last : 0.012));
const zap = (t: Track, at: number, from: number, to: number, len: number, g = 0.4, duty = 0.5) => t.tone({ at, f: from, to, sweep: len, wave: 'square', duty, a: 0.001, hold: len * 0.7, d: len * 0.18, g });
const fuzz = (t: Track, at: number, f: number, to: number, len: number, g = 0.5) => t.noise({ at, kind: 'lp', f, to, sweep: len, a: 0.001, hold: len * 0.4, d: len * 0.25, g });
const kick = (t: Track, at: number, f = 60, len = 0.12, g = 0.8) => t.tone({ at, f: f * 4, to: f, sweep: len, wave: 'tri', a: 0.001, hold: len * 0.5, d: len * 0.4, g });
const cab = (db: number, crush = 2): Finish => ({ db: db - 2, crush, soft: 7500 });

const arcade: Kit = {
  draw: { secs: 0.2, fin: cab(-10), draw: (t) => run(t, [76, 83], 0.035, 0.4, 0.125, 0.02) },
  shuffle: { secs: 0.8, fin: cab(-8), draw: (t) => { for (let i = 0; i < 14; i++) beep(t, i * 0.036, [64, 71, 67, 74, 69, 76][i % 6]!, 0.02, 0.35, 0.125, 0.008); beep(t, 0.52, 83, 0.05); } },
  land: { secs: 0.4, fin: cab(-4), draw: (t) => { kick(t, 0, 65, 0.09); run(t, [48, 55], 0.06, 0.3, 0.5); } },
  tap: { secs: 0.1, fin: cab(-13), draw: (t) => beep(t, 0, 81, 0.015, 0.4, 0.125, 0.012) },
  untap: { secs: 0.4, fin: cab(-9), draw: (t) => run(t, [69, 73, 76, 81, 85], 0.036, 0.4, 0.125, 0.03) },
  castW: { secs: 0.6, fin: cab(-4), draw: (t) => run(t, [72, 76, 79, 84, 88], 0.045, 0.4, 0.25, 0.09) },
  castU: { secs: 0.6, fin: cab(-4), draw: (t) => { t.tone({ f: 500, to: 1300, sweep: 0.3, wave: 'tri', a: 0.004, hold: 0.24, d: 0.05, g: 0.6, vib: 0.12, vibHz: 18 }); } },
  castB: { secs: 0.7, fin: cab(-4), draw: (t) => { zap(t, 0, 220, 70, 0.34, 0.4, 0.25); zap(t, 0.03, 233, 74, 0.34, 0.3, 0.5); } },
  castR: { secs: 0.6, fin: cab(-3, 3), draw: (t) => { fuzz(t, 0, 900, 6000, 0.24, 0.7); zap(t, 0, 180, 900, 0.2, 0.3); } },
  castG: { secs: 0.6, fin: cab(-4), draw: (t) => run(t, [48, 55, 60, 64, 67], 0.05, 0.45, 0.5, 0.08) },
  castM: { secs: 0.5, fin: cab(-4), draw: (t) => run(t, [67, 79, 67, 79, 91], 0.036, 0.4, 0.125, 0.07) },
  place: { secs: 0.3, fin: cab(-7), draw: (t) => { kick(t, 0, 90, 0.06); beep(t, 0.03, 60, 0.04, 0.3, 0.5); } },
  trigger: { secs: 0.3, fin: cab(-11), draw: (t) => run(t, [79, 84], 0.05, 0.4, 0.125, 0.04) },
  counter: { secs: 0.6, fin: cab(-2), draw: (t) => { beep(t, 0, 45, 0.11, 0.5, 0.5); beep(t, 0.15, 39, 0.2, 0.5, 0.5); fuzz(t, 0, 3000, 500, 0.1, 0.3); } },
  commander: { secs: 1.4, fin: cab(0), draw: (t) => { run(t, [60, 60, 60, 67], 0.09, 0.4, 0.25, 0.02); for (const n of [60, 64, 67, 72]) beep(t, 0.36, n, 0.32, 0.2, 0.25, 0.12); kick(t, 0, 60); kick(t, 0.36, 45, 0.22, 1); } },
  token: { secs: 0.3, fin: cab(-8), draw: (t) => { beep(t, 0, 83, 0.045, 0.4, 0.25, 0.01); beep(t, 0.055, 88, 0.05, 0.4, 0.25, 0.05); } },
  equip: { secs: 0.4, fin: cab(-7), draw: (t) => run(t, [86, 81, 93], 0.045, 0.35, 0.125, 0.06) },
  flip: { secs: 0.5, fin: cab(-6), draw: (t) => run(t, [60, 72, 63, 75, 66, 78, 69, 81], 0.032, 0.35, 0.25, 0.05) },
  attack: { secs: 0.6, fin: cab(-3), draw: (t) => { run(t, [55, 55, 62], 0.085, 0.4, 0.5, 0.08); kick(t, 0, 70, 0.07); kick(t, 0.17, 55, 0.12); } },
  block: { secs: 0.3, fin: cab(-4), draw: (t) => { beep(t, 0, 91, 0.02, 0.4, 0.5, 0.05); beep(t, 0, 86, 0.02, 0.3, 0.5, 0.05); fuzz(t, 0, 5000, 2000, 0.06, 0.4); } },
  hit: { secs: 0.3, fin: cab(-3, 3), draw: (t) => { fuzz(t, 0, 4500, 700, 0.09, 0.8); kick(t, 0, 70, 0.08); } },
  hitBig: { secs: 0.8, fin: cab(2, 4), draw: (t) => { fuzz(t, 0, 5000, 250, 0.36, 1); kick(t, 0, 40, 0.28, 1); zap(t, 0, 300, 50, 0.2, 0.3); } },
  burn: { secs: 0.7, fin: cab(-1, 3), draw: (t) => { zap(t, 0, 1200, 160, 0.13, 0.35, 0.25); fuzz(t, 0.09, 4500, 400, 0.28, 0.9); } },
  die: { secs: 0.7, fin: cab(-4), draw: (t) => { for (let i = 0; i < 6; i++) zap(t, i * 0.055, 620 - i * 85, 420 - i * 62, 0.05, 0.4, 0.5); fuzz(t, 0.3, 1800, 300, 0.12, 0.5); } },
  wipe: { secs: 1.5, fin: cab(3, 5), draw: (t) => { zap(t, 0, 120, 1500, 0.35, 0.35, 0.5); fuzz(t, 0.36, 6000, 150, 0.8, 1.1); kick(t, 0.36, 34, 0.55, 1); } },
  exile: { secs: 0.7, fin: cab(-4), draw: (t) => { for (let i = 0; i < 11; i++) beep(t, i * 0.034, 64 + i * 3, 0.02, 0.4 - i * 0.02, 0.125, 0.01); } },
  bounce: { secs: 0.4, fin: cab(-6), draw: (t) => { zap(t, 0, 260, 900, 0.15, 0.4, 0.25); } },
  heal: { secs: 0.6, fin: cab(-6), draw: (t) => run(t, [72, 76, 79, 84], 0.055, 0.4, 0.25, 0.09) },
  lose: { secs: 0.4, fin: cab(-5), draw: (t) => { zap(t, 0, 420, 190, 0.11, 0.4); zap(t, 0.12, 300, 130, 0.12, 0.4); } },
  plus: { secs: 0.4, fin: cab(-7), draw: (t) => { zap(t, 0, 330, 660, 0.08, 0.35, 0.25); zap(t, 0.09, 440, 990, 0.1, 0.4, 0.25); } },
  minus: { secs: 0.4, fin: cab(-7), draw: (t) => { zap(t, 0, 660, 330, 0.08, 0.35, 0.25); zap(t, 0.09, 440, 180, 0.12, 0.4, 0.25); } },
  poison: { secs: 0.6, fin: cab(-5), draw: (t) => { for (let i = 0; i < 6; i++) t.tone({ at: i * 0.065, f: 180 + (i % 3) * 70, to: 420 + (i % 3) * 110, sweep: 0.05, wave: 'tri', a: 0.002, hold: 0.03, d: 0.012, g: 0.6 }); } },
  crown: { secs: 0.9, fin: cab(-4), draw: (t) => { run(t, [79, 79, 84, 88], 0.08, 0.4, 0.25, 0.14); beep(t, 0.24, 76, 0.06, 0.25, 0.25, 0.14); } },
  roll: { secs: 0.7, fin: cab(-7), draw: (t) => { for (let i = 0; i < 14; i++) beep(t, i * 0.043, 58 + Math.floor(t.rnd() * 26), 0.018, 0.4, 0.5, 0.006); } },
  slam: { secs: 0.4, fin: cab(-1, 3), draw: (t) => { kick(t, 0, 50, 0.14, 1); fuzz(t, 0, 3500, 500, 0.1, 0.6); beep(t, 0, 72, 0.05, 0.3); } },
  coin: { secs: 0.7, fin: cab(-5), draw: (t) => { beep(t, 0, 83, 0.06, 0.4, 0.5, 0.01); beep(t, 0.07, 88, 0.1, 0.4, 0.5, 0.16); } },
  nat20: { secs: 1.1, fin: cab(-1), draw: (t) => { run(t, [72, 76, 79, 84, 79, 84, 88, 91], 0.06, 0.4, 0.25, 0.18); kick(t, 0.42, 55, 0.14, 0.7); } },
  turn: { secs: 0.6, fin: cab(-4), draw: (t) => { beep(t, 0, 76, 0.07, 0.4, 0.25, 0.02); beep(t, 0.1, 83, 0.1, 0.4, 0.25, 0.12); } },
  nudge: { secs: 0.5, fin: cab(-5), draw: (t) => { beep(t, 0, 83, 0.05, 0.4, 0.25, 0.02); beep(t, 0.12, 83, 0.05, 0.4, 0.25, 0.05); } },
  clock: { secs: 0.2, fin: cab(-7), draw: (t) => beep(t, 0, 86, 0.03, 0.4, 0.5, 0.02) },
  out: { secs: 1.2, fin: cab(0, 3), draw: (t) => { run(t, [60, 57, 53, 48, 41], 0.11, 0.45, 0.5, 0.16); fuzz(t, 0.44, 2500, 200, 0.4, 0.6); } },
  win: { secs: 2, fin: cab(0), draw: (t) => { for (const [n, at, len] of [[67, 0, 0.07], [67, 0.1, 0.07], [67, 0.2, 0.07], [72, 0.3, 0.16], [69, 0.5, 0.07], [72, 0.6, 0.07], [76, 0.7, 0.45]] as const) { beep(t, at, n, len, 0.35, 0.25, 0.02); beep(t, at, n - 5, len, 0.2, 0.125, 0.02); } beep(t, 0.7, 84, 0.45, 0.2, 0.125, 0.15); for (const at of [0, 0.3, 0.7]) kick(t, at, 55, 0.12, 0.6); } },
  defeat: { secs: 1.8, fin: cab(-2), draw: (t) => { for (const [n, at, len] of [[67, 0, 0.13], [66, 0.18, 0.13], [65, 0.36, 0.13], [64, 0.54, 0.5]] as const) t.tone({ at, f: hz(n - 5), wave: 'square', duty: 0.25, a: 0.002, hold: len, d: 0.06, g: 0.4, vib: len > 0.3 ? 0.02 : 0, vibHz: 7 }); kick(t, 0.54, 45, 0.2, 0.6); } },
};

export const SETS: Record<SoundSet, Kit> = { table, spell, arcade };

export function render(set: SoundSet, name: SoundName, take = 0): Stereo {
  const r = SETS[set][name];
  const t = new Track(r.secs, 1 + take * 7919 + name.length * 31 + name.charCodeAt(0));
  r.draw(t);
  return finish(t, r.fin);
}
