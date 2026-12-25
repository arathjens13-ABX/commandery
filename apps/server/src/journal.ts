// Running games survive a restart. The engine is deterministic, so a game is its config plus its inputs: every input is saved the
// moment it has been played, and at start-up the game is rebuilt by playing them again (hub.ts, restoreGames).
//
// Two things could go wrong with that, and both are handled here:
// - What was being worked out when the process died may be what killed it (an endless loop, out of memory). So the kind of work is
//   noted before it starts (`busy`). If the note is still there at start-up, that input is left out, and a game that does this twice
//   is ended rather than allowed to take the server down over and over.
// - After an update the engine may play the same inputs differently. Every input is saved with a fingerprint of the state after it;
//   the game goes on from the last point where both agree.
import type { PlayerId } from '@commandery/shared';
import type { Db, LiveGameRow, LiveInputRow } from './db.js';
import { applyRecorded, type EngineAdapter } from './engine/adapter.js';
import type { Game, GameConfig, RecordedInput } from './engine/types.js';
import { errMsg, type Logger } from './util.js';

/** What the server knows about a running game beyond the engine's state. */
export interface LiveState {
  bank: Record<PlayerId, number>;
  left: PlayerId[];
  /** Version of the latest views; clients ignore older ones. */
  ver: number;
  turn: number;
  source: 'table' | 'queue' | 'challenge' | 'sim';
  tableId?: string;
  randomDecks?: boolean;
}

/** `input`: a player's move or a timeout. `bot`: a bot's thinking and its move. `view`: preparing what the players see. */
export type BusyKind = 'input' | 'bot' | 'view' | 'undo' | 'rebuild';
export interface Busy { kind: BusyKind; input?: unknown }

const digestOf = (game: Game): string | null => { try { return game.digest(); } catch { return null; } };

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

  /** Goes on with a rebuilt game, of which the first `kept` inputs are the saved ones. */
  resume(game: Game, kept: number): void {
    this.open = true;
    this.rewrite(game, kept);
  }

  /** Runs engine work with a note of what it is, and saves the inputs it added. `game` is read afterwards (an undo replaces it). */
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

  /** The game now has other inputs from number `from` on. */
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
  /** Set when the game must not be brought back: why. */
  end?: string;
  inputs: LiveInputRow[];
  strikes: number;
  /** The latest move is left out because the server stopped while working on it. */
  tookBack: boolean;
  /** That move, when it is known (a bot had perhaps not decided yet). */
  crashed?: RecordedInput;
  /** How many of `inputs`, from the first, are the saved ones. */
  kept: number;
}

export function planResume(row: LiveGameRow, saved: LiveInputRow[], now: number, maxAgeMs: number): ResumePlan {
  const busy = row.busy ? (JSON.parse(row.busy) as Busy) : null;
  const strikes = row.strikes + (busy ? 1 : 0);
  const plan: ResumePlan = { inputs: saved, strikes, tookBack: !!busy && (busy.kind === 'input' || busy.kind === 'bot' || busy.kind === 'view'), kept: saved.length };
  if (busy?.kind === 'input' && busy.input) plan.crashed = busy.input as RecordedInput;
  if (strikes >= MAX_STRIKES) return { ...plan, end: STOPPED_TWICE };
  if (row.resumes >= MAX_RESUMES || now - row.updated_at > maxAgeMs) return { ...plan, end: RESTARTED };
  if (busy?.kind === 'view') {
    // The latest move was played, but its result could not be shown: leave it out too. Settings changed after it stay.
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

/** False only when both are known, were made the same way and differ. */
function agree(a: string | null, b: string | null): boolean {
  return !a || !b || a.split(':')[0] !== b.split(':')[0] || a === b;
}

export interface Rebuilt {
  game: Game;
  /** The first input that this engine plays differently; the game stands just before it. Null: everything fits. */
  cut: number | null;
}

/** Plays the saved inputs again, letting other work through in between. Null when `stopped` says so. */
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
        fits = !!digest && digest === digestOf(game); // it failed the first time too, and the game went on from there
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
  // stop settings are not moves: everyone keeps their latest ones
  const stops = new Map<PlayerId, RecordedInput>();
  for (const x of inputs.slice(cut)) if (x.type === 'setStops') stops.set(x.player, x);
  for (const x of stops.values()) applyRecorded(upTo.game, x);
  return { game: upTo.game, cut };
}
