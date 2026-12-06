// Client-side pacing: optionally spaces out views that arrive while opponents act, so fast bot turns are watchable.
// Views are queued, never dropped; anything that needs the player (their decision, game over, reconnect) flushes the queue at once.
import type { ClockState, GameView } from '@commandery/shared';

export interface PacerDeps {
  apply(gameId: string, view: GameView, clock: ClockState | null): void;
  /** Current pause between opponent views in ms (0 = off). */
  delayMs(): number;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(h: unknown): void;
}

interface Item {
  view: GameView;
  clock: ClockState | null;
}
interface Slot {
  queue: Item[];
  appliedAt: number;
  hasApplied: boolean;
  timer: unknown;
}

/** Views that must never wait. */
export function bypassesPacing(view: GameView): boolean {
  return view.you === null || view.status !== 'playing' || !!view.result || !!view.pending?.mine;
}

export const MAX_QUEUED = 8;

export class ViewPacer {
  private slots = new Map<string, Slot>();
  constructor(private deps: PacerDeps) {}

  private slot(id: string): Slot {
    let s = this.slots.get(id);
    if (!s) this.slots.set(id, (s = { queue: [], appliedAt: 0, hasApplied: false, timer: null }));
    return s;
  }

  push(gameId: string, view: GameView, clock: ClockState | null): void {
    const s = this.slot(gameId);
    const delay = this.deps.delayMs();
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
      for (const it of q) this.applyNow(id, s, it);
    }
  }

  pending(gameId: string): number {
    return this.slots.get(gameId)?.queue.length ?? 0;
  }

  private applyNow(gameId: string, s: Slot, it: Item): void {
    s.appliedAt = this.deps.now();
    s.hasApplied = true;
    this.deps.apply(gameId, it.view, it.clock);
  }

  private schedule(gameId: string, s: Slot): void {
    if (s.timer != null) return;
    const wait = Math.max(0, s.appliedAt + this.deps.delayMs() - this.deps.now());
    s.timer = this.deps.setTimer(() => {
      s.timer = null;
      const it = s.queue.shift();
      if (it) this.applyNow(gameId, s, it);
      if (s.queue.length) this.schedule(gameId, s);
    }, wait);
  }

  /** Forget a game (left / dropped). Queued views are discarded with it. */
  forget(gameId: string): void {
    const s = this.slots.get(gameId);
    if (s?.timer != null) this.deps.clearTimer(s.timer);
    this.slots.delete(gameId);
  }
}
