// Client-side pacing: optionally spaces out views that arrive while opponents act, so fast bot turns are watchable.
// Views are queued, never dropped; anything that needs the player (their decision, game over, reconnect) flushes the queue at once.
// Only a beat (creatures blocking, before the damage) holds everything back for a moment, so the blocks can be seen.
import type { ClockState, GameView } from '@commandery/shared';

export interface PacerDeps {
  apply(gameId: string, view: GameView, clock: ClockState | null): void;
  /** Current pause between opponent views in ms (0 = off). */
  delayMs(): number;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(h: unknown): void;
  /** A moment worth showing between two views (the blocks, before their damage). It stays for BEAT_MS, also when pacing is off. */
  between?(prev: GameView | null, next: GameView): GameView | null;
}

interface Item {
  view: GameView;
  clock: ClockState | null;
  beat?: boolean;
}
interface Slot {
  queue: Item[];
  appliedAt: number;
  hasApplied: boolean;
  timer: unknown;
  /** The newest view pushed, shown or not. */
  last: GameView | null;
  /** Nothing is shown before this time: a beat is on. */
  holdUntil: number;
}

/** Views that must never wait. */
export function bypassesPacing(view: GameView): boolean {
  return view.you === null || view.status !== 'playing' || !!view.result || !!view.pending?.mine;
}

export const MAX_QUEUED = 8;
export const BEAT_MS = 1500;

export class ViewPacer {
  private slots = new Map<string, Slot>();
  constructor(private deps: PacerDeps) {}

  private slot(id: string): Slot {
    let s = this.slots.get(id);
    if (!s) this.slots.set(id, (s = { queue: [], appliedAt: 0, hasApplied: false, timer: null, last: null, holdUntil: 0 }));
    return s;
  }

  push(gameId: string, view: GameView, clock: ClockState | null): void {
    const s = this.slot(gameId);
    const delay = this.deps.delayMs();
    const beat = s.hasApplied ? (this.deps.between?.(s.last, view) ?? null) : null;
    s.last = view;
    if (beat || s.holdUntil > this.deps.now() || s.queue.some((q) => q.beat)) {
      // a beat is on or waiting: everything after it queues up behind it, my own decision too
      if (beat) s.queue.push({ view: beat, clock: null, beat: true });
      s.queue.push({ view, clock });
      if (s.queue.length > MAX_QUEUED) this.flush(gameId);
      else this.run(gameId, s);
      return;
    }
    if (delay <= 0 || !s.hasApplied || bypassesPacing(view)) {
      this.flush(gameId);
      this.applyNow(gameId, s, { view, clock });
      return;
    }
    if (s.queue.length === 0 && this.deps.now() - s.appliedAt >= delay) {
      this.applyNow(gameId, s, { view, clock });
      return;
    }
    s.queue.push({ view, clock });
    if (s.queue.length > MAX_QUEUED) {
      this.flush(gameId);
      return;
    }
    this.schedule(gameId, s);
  }

  /** Apply everything queued for the game (or all games) in order, immediately. */
  flush(gameId?: string): void {
    for (const [id, s] of this.slots) {
      if (gameId && id !== gameId) continue;
      if (s.timer != null) this.deps.clearTimer(s.timer);
      s.timer = null;
      const q = s.queue;
      s.queue = [];
      for (const it of q) if (!it.beat) this.applyNow(id, s, it);
      s.holdUntil = 0;
    }
  }

  pending(gameId: string): number {
    return this.slots.get(gameId)?.queue.length ?? 0;
  }

  private applyNow(gameId: string, s: Slot, it: Item): void {
    s.appliedAt = this.deps.now();
    s.hasApplied = true;
    s.holdUntil = it.beat ? s.appliedAt + BEAT_MS : 0;
    this.deps.apply(gameId, it.view, it.clock);
  }

  /** How long the next queued view still has to wait. A decision of mine further back takes the pause off the views before it. */
  private wait(s: Slot): number {
    const now = this.deps.now();
    if (s.holdUntil > now) return s.holdUntil - now;
    if (s.queue[0]?.beat || s.queue.some((q) => bypassesPacing(q.view) && !q.beat)) return 0;
    return Math.max(0, s.appliedAt + this.deps.delayMs() - now);
  }

  /** Shows what may be shown now and sets the timer for the rest. */
  private run(gameId: string, s: Slot): void {
    while (s.queue.length && this.wait(s) <= 0) this.applyNow(gameId, s, s.queue.shift()!);
    this.schedule(gameId, s);
  }

  private schedule(gameId: string, s: Slot): void {
    if (s.timer != null || !s.queue.length) return;
    s.timer = this.deps.setTimer(() => {
      s.timer = null;
      const it = s.queue.shift();
      if (it) this.applyNow(gameId, s, it);
      this.run(gameId, s);
    }, this.wait(s));
  }

  /** Forget a game (left / dropped). Queued views are discarded with it. */
  forget(gameId: string): void {
    const s = this.slots.get(gameId);
    if (s?.timer != null) this.deps.clearTimer(s.timer);
    this.slots.delete(gameId);
  }
}
