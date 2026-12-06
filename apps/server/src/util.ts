import { randomBytes, randomInt } from 'node:crypto';

export const randHex = (bytes: number): string => randomBytes(bytes).toString('hex');
export const now = (): number => Date.now();

export type Logger = { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void; error: (...a: unknown[]) => void };
export const consoleLogger: Logger = {
  info: (...a) => console.log(new Date().toISOString(), 'INFO', ...a),
  warn: (...a) => console.warn(new Date().toISOString(), 'WARN', ...a),
  error: (...a) => console.error(new Date().toISOString(), 'ERROR', ...a),
};
export const silentLogger: Logger = { info() {}, warn() {}, error() {} };

/** Token bucket: `burst` capacity, refilled at `perSec`. */
export class TokenBucket {
  private tokens: number;
  private last: number;
  constructor(private burst: number, private perSec: number) {
    this.tokens = burst;
    this.last = Date.now();
  }
  take(n = 1): boolean {
    const t = Date.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.last) / 1000) * this.perSec);
    this.last = t;
    if (this.tokens >= n) {
      this.tokens -= n;
      return true;
    }
    return false;
  }
}

/** Sliding window: at most `max` events per `windowMs`. */
export class SlidingWindow {
  private stamps: number[] = [];
  constructor(private max: number, private windowMs: number) {}
  hit(): boolean {
    const t = Date.now();
    this.stamps = this.stamps.filter((s) => t - s < this.windowMs);
    if (this.stamps.length >= this.max) return false;
    this.stamps.push(t);
    return true;
  }
}

/** Per-key sliding window (e.g. per IP). `hit` records an event only when allowed. Memory is bounded. */
export class KeyedLimiter {
  private m = new Map<string, number[]>();
  constructor(private max: number, private windowMs: number, private maxKeys = 10_000) {}
  hit(key: string): boolean {
    const t = Date.now();
    const arr = (this.m.get(key) ?? []).filter((s) => t - s < this.windowMs);
    if (arr.length >= this.max) { this.m.set(key, arr); return false; }
    arr.push(t);
    this.m.set(key, arr);
    if (this.m.size > this.maxKeys) this.sweep();
    return true;
  }
  /** Milliseconds until `key` may hit again (0 when it already can). */
  retryAfterMs(key: string): number {
    const t = Date.now();
    const arr = (this.m.get(key) ?? []).filter((s) => t - s < this.windowMs);
    if (arr.length < this.max) return 0;
    return Math.max(0, arr[arr.length - this.max]! + this.windowMs - t);
  }
  sweep(): void {
    const t = Date.now();
    for (const [k, v] of this.m) if (v.length === 0 || t - v[v.length - 1]! >= this.windowMs) this.m.delete(k);
    while (this.m.size > this.maxKeys) this.m.delete(this.m.keys().next().value as string);
  }
}

/** Leading+trailing throttle: fn runs at most once per `ms`, and always after the last call. */
export class Throttle {
  private timer: NodeJS.Timeout | null = null;
  private lastRun = 0;
  constructor(private fn: () => void, private ms: number) {}
  call(): void {
    if (this.timer) return;
    const wait = Math.max(0, this.lastRun + this.ms - Date.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      this.lastRun = Date.now();
      try {
        this.fn();
      } catch (e) {
        console.error('throttle fn failed', e);
      }
    }, wait);
    this.timer.unref?.();
  }
  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

export function rint(min: number, max: number): number {
  return min + randomInt(0, max - min + 1);
}

export function pick<T>(arr: T[]): T {
  return arr[randomInt(0, arr.length)]!;
}

export function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const CONTROL_RE = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2066-\\u2069]', 'g');

/** Strip control chars, collapse whitespace, trim. */
export function cleanText(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(CONTROL_RE, ' ').replace(/\s+/g, ' ').trim();
}
