import type { PlayerId } from '@commandery/shared';
import type { Db, LiveGameRow, LiveInputRow } from './db.js';
import { applyRecorded, type EngineAdapter } from './engine/adapter.js';
import type { Game, GameConfig, RecordedInput } from './engine/types.js';
import { errMsg, type Logger } from './util.js';

export interface LiveState {
  bank: Record<PlayerId, number>;
  left: PlayerId[];
  ver: number;
  turn: number;
  source: 'table' | 'queue' | 'challenge' | 'sim';
  tableId?: string;
  randomDecks?: boolean;
}

export type BusyKind = 'input' | 'bot' | 'work' | 'view' | 'undo' | 'rebuild';
export interface Busy { kind: BusyKind; input?: unknown }

const digestOf = (game: Game): string | null => { try { return game.busy?.() ? null : game.digest(); } catch { return null; } };

export class Journal {
  private open = false;
  private saved = 0;
  constructor(private db: Db, private log: Logger, private id: string, private state: () => LiveState) {}

  private write(fn: () => void): void {
    if (!this.open) return;
    try { fn(); } catch (e) { this.log.warn(`saving game ${this.id} failed: ${errMsg(e)}`); }
  }

  start(game: Game, table: unknown): void {
    this.open = true;
    this.write(() => { this.db.liveStart(this.id, JSON.stringify(this.state()), table ? JSON.stringify(table) : null); });
    this.record(game);
  }

  resume(game: Game, kept: number): void {
    this.open = true;
    this.rewrite(game, kept);
  }

  run<T>(kind: BusyKind, game: () => Game, fn: () => T, input?: unknown): T {
    this.write(() => { this.db.liveBusy(this.id, JSON.stringify({ kind, ...(input !== undefined ? { input } : {}) } satisfies Busy)); });
    try { return fn(); } finally { this.record(game()); }
  }

  private record(game: Game): void {
    this.write(() => {
      const log = game.inputLog();
      if (log.length === this.saved) return this.db.liveBusy(this.id, null);
      const rows = log.slice(this.saved).map((x, i, all) => ({ input: JSON.stringify(x), digest: i === all.length - 1 ? digestOf(game) : null }));
      this.db.liveSave(this.id, this.saved, rows, JSON.stringify(this.state()));
      this.saved = log.length;
    });
  }

  rewrite(game: Game, from: number): void {
    this.write(() => {
      const rows = game.inputLog().slice(from).map((x, i, all) => ({ input: JSON.stringify(x), digest: i === all.length - 1 ? digestOf(game) : null }));
      this.db.liveSave(this.id, from, rows, JSON.stringify(this.state()));
      this.saved = from + rows.length;
    });
  }

  /** Something besides the inputs changed. */
  touch(): void {
    this.write(() => { this.db.liveState(this.id, JSON.stringify(this.state())); });
  }

  close(): void { this.open = false; }
}

// --------------------------------------------------------------- start-up ----
export const RESTARTED = 'Server restarted';
export const STOPPED_TWICE = 'Server restarted: this game stopped the server twice';
const MAX_STRIKES = 2;
const MAX_RESUMES = 3;

export interface ResumePlan {
  end?: string;
  inputs: LiveInputRow[];
  strikes: number;
  tookBack: boolean;
  crashed?: RecordedInput;
  kept: number;
}

export function planResume(row: LiveGameRow, saved: LiveInputRow[], now: number, maxAgeMs: number): ResumePlan {
  const busy = row.busy ? (JSON.parse(row.busy) as Busy) : null;
  const strikes = row.strikes + (busy ? 1 : 0);
  const plan: ResumePlan = { inputs: saved, strikes, tookBack: !!busy && (busy.kind === 'input' || busy.kind === 'bot' || busy.kind === 'work' || busy.kind === 'view'), kept: saved.length };
  if (busy?.kind === 'input' && busy.input) plan.crashed = busy.input as RecordedInput;
  if (strikes >= MAX_STRIKES) return { ...plan, end: STOPPED_TWICE };
  if (row.resumes >= MAX_RESUMES || now - row.updated_at > maxAgeMs) return { ...plan, end: RESTARTED };
  if (busy?.kind === 'view' || busy?.kind === 'work') {
    let at = saved.length - 1;
    while (at >= 0 && (JSON.parse(saved[at]!.input) as RecordedInput).type === 'setStops') at--;
    if (at >= 0) {
      plan.crashed = JSON.parse(saved[at]!.input) as RecordedInput;
      plan.inputs = [...saved.slice(0, at), ...saved.slice(at + 1).map((r) => ({ ...r, digest: null }))];
      plan.kept = at;
    }
  }
  return plan;
}

function agree(a: string | null, b: string | null): boolean {
  return !a || !b || a.split(':')[0] !== b.split(':')[0] || a === b;
}

export interface Rebuilt {
  game: Game;
  cut: number | null;
}

export async function rebuild(adapter: EngineAdapter, config: GameConfig, rows: LiveInputRow[], stopped: () => boolean): Promise<Rebuilt | null> {
  const inputs = rows.map((r) => JSON.parse(r.input) as RecordedInput);
  const play = async (count: number): Promise<{ game: Game; at: number | null } | null> => {
    const game = adapter.createGame(config);
    let since = Date.now();
    for (let i = 0; i < count; i++) {
      const digest = rows[i]!.digest;
      let fits: boolean;
      try {
        fits = applyRecorded(game, inputs[i]!).ok && agree(digest, digestOf(game));
      } catch {
        fits = !!digest && digest === digestOf(game);
      }
      if (!fits) return { game, at: i };
      if (Date.now() - since > 25) {
        await new Promise((r) => setImmediate(r));
        if (stopped()) return null;
        since = Date.now();
      }
    }
    return { game, at: null };
  };
  const all = await play(rows.length);
  if (!all) return null;
  if (all.at === null) return { game: all.game, cut: null };
  const cut = all.at;
  const upTo = await play(cut);
  if (!upTo) return null;
  if (upTo.at !== null) throw new Error(`rebuilding is not repeatable at input ${upTo.at}`);
  const stops = new Map<PlayerId, RecordedInput>();
  for (const x of inputs.slice(cut)) if (x.type === 'setStops') stops.set(x.player, x);
  for (const x of stops.values()) applyRecorded(upTo.game, x);
  return { game: upTo.game, cut };
}
