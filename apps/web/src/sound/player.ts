import { useSettings } from '../lib/settings';
import { RATE, type Stereo } from './dsp';
import { SOUND_NAMES, takes, type SoundName, type SoundSet } from './names';
import type { Ask } from './worker';

export interface Play {
  /** Against the sound's own level. */
  gain?: number;
  x?: number;
  /** In milliseconds. */
  wait?: number;
  /** Worth hearing late */
  keep?: boolean;
  set?: SoundSet;
}

export const HEARD = 'commandery:sound';

const MOST_VOICES = 14;
const GAP_MS = 60;
const GAPS: Partial<Record<SoundName, number>> = { die: 170, exile: 170, bounce: 150, heal: 200, lose: 200, burn: 120, plus: 150, minus: 150, slam: 90, wipe: 600 };
const LATE_MS = 400;
const SLOW_WAKE_MS = 5000;

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let voices = 0;
let touched = false;
const bank = new Map<string, AudioBuffer>();
const asked = new Map<string, Promise<AudioBuffer | null>>();
const lastAt = new Map<SoundName, number>();
const lastTake = new Map<SoundName, number>();

const loud = (volume: number) => 1.6 * Math.pow(Math.max(0, Math.min(100, volume)) / 100, 1.7);

function audio(): AudioContext | null {
  if (ctx) return ctx;
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctx = w.AudioContext ?? w.webkitAudioContext;
  if (!Ctx || !touched) return null;
  try {
    const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'ambient';
    ctx = new Ctx({ latencyHint: 'interactive' });
    out = ctx.createGain();
    out.gain.value = loud(useSettings.getState().volume);
    const level = ctx.createDynamicsCompressor();
    level.threshold.value = -10;
    level.ratio.value = 6;
    level.attack.value = 0.004;
    level.release.value = 0.18;
    out.connect(level).connect(ctx.destination);
  } catch {
    ctx = null;
  }
  return ctx;
}

// ------------------------------------------------------------------ drawing them ----
let worker: Worker | null | undefined;
const waiting = new Map<string, (s: Stereo | null) => void>();
const keyOf = (a: Ask) => `${a.set}/${a.name}/${a.take}`;

function noWorker(): void {
  worker?.terminate();
  worker = null;
  for (const [k, done] of [...waiting]) { waiting.delete(k); done(null); }
}
function startWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<Ask & Stereo>) => { const k = keyOf(e.data); waiting.get(k)?.(e.data); waiting.delete(k); };
    worker.onerror = noWorker;
  } catch {
    worker = null;
  }
  return worker;
}
async function drawn(a: Ask): Promise<Stereo> {
  const w = startWorker();
  if (w) {
    const s = await new Promise<Stereo | null>((done) => { waiting.set(keyOf(a), done); w.postMessage(a); });
    if (s) return s;
  }
  const { render } = await import('./sets');
  await new Promise((r) => setTimeout(r));
  return render(a.set, a.name, a.take);
}

function load(a: Ask): Promise<AudioBuffer | null> {
  const k = keyOf(a);
  let p = asked.get(k);
  if (!p) {
    p = drawn(a).then((s) => {
      const c = audio();
      if (!c) { asked.delete(k); return null; }
      const b = c.createBuffer(2, s.l.length, RATE);
      b.getChannelData(0).set(s.l);
      b.getChannelData(1).set(s.r);
      bank.set(k, b);
      return b;
    }).catch(() => { asked.delete(k); return null; });
    asked.set(k, p);
  }
  return p;
}
export async function prepare(set: SoundSet, names: readonly SoundName[] = SOUND_NAMES, gently = false): Promise<void> {
  if (!audio()) return;
  for (const name of names) for (let take = 0; take < takes(name); take++) {
    if (bank.has(`${set}/${name}/${take}`)) continue;
    if (gently && useSettings.getState().soundSet !== set) return;
    const t = performance.now();
    await load({ set, name, take });
    if (gently) await new Promise((r) => setTimeout(r, Math.min(600, 40 + 4 * (performance.now() - t))));
  }
}

// ------------------------------------------------------------------ playing them ----
function start(c: AudioContext, b: AudioBuffer, name: SoundName, p: Play, wait: number): void {
  if (voices >= MOST_VOICES || !out) return;
  const src = c.createBufferSource();
  src.buffer = b;
  if (takes(name) > 1) src.playbackRate.value = 0.96 + Math.random() * 0.08;
  const g = c.createGain();
  g.gain.value = Math.min(1.5, p.gain ?? 1);
  let tail: AudioNode = src.connect(g);
  if (p.x !== undefined && c.createStereoPanner) {
    const pan = c.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, (p.x / Math.max(1, innerWidth)) * 2 - 1)) * 0.55;
    tail = tail.connect(pan);
  }
  tail.connect(out);
  voices++;
  src.onended = () => { voices--; tail.disconnect(); };
  src.start(c.currentTime + wait / 1000);
}

/** Plays whatever the settings say */
export function play(name: SoundName, p: Play = {}): void {
  if (typeof window === 'undefined') return;
  const s = useSettings.getState();
  if (!s.volume) return;
  const now = performance.now();
  const at = now + (p.wait ?? 0);
  if (Math.abs(at - (lastAt.get(name) ?? -1e9)) < (GAPS[name] ?? GAP_MS)) return;
  lastAt.set(name, at);
  const c = audio();
  if (!c) return;
  const set = p.set ?? s.soundSet;
  const take = ((lastTake.get(name) ?? -1) + 1) % takes(name);
  lastTake.set(name, take);
  window.dispatchEvent(new CustomEvent(HEARD, { detail: { name, set, wait: p.wait ?? 0 } }));
  const go = (b: AudioBuffer | null) => {
    const late = performance.now() - now;
    if (b && c.state === 'running' && late < (p.keep ? SLOW_WAKE_MS : LATE_MS) + (p.wait ?? 0)) start(c, b, name, p, p.keep ? p.wait ?? 0 : Math.max(0, (p.wait ?? 0) - late));
  };
  const ready = bank.get(`${set}/${name}/${take}`);
  const awake = c.state === 'running' ? null : c.resume().catch(() => undefined);
  if (ready && !awake) go(ready);
  else void Promise.all([load({ set, name, take }), awake]).then(([b]) => go(b));
}

export function sfx(name: SoundName, p: Play = {}): void {
  if (useSettings.getState().soundOn && !(typeof document !== 'undefined' && document.hidden)) play(name, p);
}

const wanted = () => { const s = useSettings.getState(); return s.soundOn || s.sound; };
let warmed = '';
function warm(): void {
  const s = useSettings.getState();
  if (!wanted() || !audio()) return;
  if (ctx!.state !== 'running') void ctx!.resume().catch(() => undefined);
  if (warmed === s.soundSet) return;
  warmed = s.soundSet;
  void prepare(s.soundSet, s.soundOn ? SOUND_NAMES : ['turn', 'nudge'], true);
}

if (typeof window !== 'undefined') {
  const wake = () => { touched = true; if (wanted() && ((ctx && ctx.state !== 'running') || (document.body.classList.contains('in-game') && warmed !== useSettings.getState().soundSet))) warm(); };
  for (const e of ['pointerup', 'touchend', 'click', 'keydown']) window.addEventListener(e, wake, { capture: true, passive: true });
  useSettings.subscribe((s, was) => {
    if (out && ctx && s.volume !== was.volume) out.gain.setTargetAtTime(loud(s.volume), ctx.currentTime, 0.02);
    if (s.soundSet !== was.soundSet || s.soundOn !== was.soundOn) { warmed = ''; if (touched) warm(); }
  });
}
/** A table opened */
export function warmSounds(): void { if (touched) warm(); }
