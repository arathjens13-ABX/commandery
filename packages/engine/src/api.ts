// ============================================================================
// PUBLIC CONTRACT of @commandery/engine. The server depends ONLY on this file.
// ============================================================================
import type {
  CardDef, TokenDef, FormatId, PlayerId, GameView, Decision, DecisionResponse, ManualOp, GameResult, LogEntry, StopSettings, BotLevel,
} from '@commandery/shared';

/** One recorded input; replaying the same config + inputs reproduces the game exactly. */
export type RecordedInput =
  | { player: PlayerId; type: 'respond'; decisionId: number; response: DecisionResponse }
  | { player: PlayerId; type: 'manual'; op: ManualOp }
  | { player: PlayerId; type: 'setStops'; stops: StopSettings }
  | { player: PlayerId; type: 'concede' }
  | { player: PlayerId; type: 'timeout'; decisionId: number };

export interface CardDatabase {
  byId: Map<string, CardDef>;
  /** lowercase full name AND lowercase face names -> CardDef */
  byName: Map<string, CardDef>;
  tokens: Map<string, TokenDef>;
}

export interface SeatConfig {
  id: PlayerId;
  name: string;
  /** Resolved & already-validated deck. */
  commanders: CardDef[];
  library: CardDef[]; // the other 98/99 cards, with duplicates expanded
  /** Practice-bot seat: only changes how "not automated" effects are worded in the log. */
  bot?: boolean;
}

export interface GameConfig {
  gameId: string;
  format: FormatId;
  /** ≥128-bit hex string from crypto.randomBytes(16+). Never sent to clients. PRNG: sfc32/xoshiro128** seeded via a hash of this. */
  seed: string;
  rated: boolean; // affects manual-op permissions (see ManualOp rules in shared/game.ts)
  seats: SeatConfig[]; // seat order = turn order; seats[0] goes first unless randomizeFirst
  randomizeFirst?: boolean;
  /** Casual variants: Planechase or Archenemy (never in rated games). */
  variant?: { kind: 'planechase' | 'archenemy'; archenemy?: PlayerId; deck?: string[] };
  cards: CardDatabase;
}

export type InputResult = { ok: true } | { ok: false; error: string };

export interface Game {
  readonly id: string;
  readonly format: FormatId;
  /** Redacted view; `null` = spectator. */
  view(viewer: PlayerId | null): GameView;
  /** Decision currently awaited, or null when the game is over. Exactly one decision is pending at a time. */
  pending(): { player: PlayerId; decision: Decision } | null;
  /** Answer the pending decision. Rejects if `player` isn't the one awaited, `decisionId` is stale, or the response is illegal
   *  (the decision stays pending after a rejection). */
  respond(player: PlayerId, decisionId: number, response: DecisionResponse): InputResult;
  setStops(player: PlayerId, stops: StopSettings): InputResult;
  /** Cockatrice-style manual table tool. Allowed only for the player holding priority or a manualResolve decision. */
  manual(player: PlayerId, op: ManualOp): InputResult;
  /** Concede at any time (even when not pending). */
  concede(player: PlayerId): InputResult;
  /** Server-driven timeout: makes the default choice for the pending player (pass / keep / no attack / no block / first legal...). */
  timeoutDefault(): InputResult;
  isOver(): boolean;
  result(): GameResult | null;
  /** Full log as seen by `viewer` (null = public only). */
  log(viewer: PlayerId | null): LogEntry[];
  /** Every input applied so far, in order (bot moves and timeouts included). */
  inputLog(): RecordedInput[];
  /** Monotonic counter, bumps on every state change; server uses it to know when to push views. */
  version(): number;
  /** Fingerprint of the state (see digest.ts): equal after the same inputs, unless the engine changed how the game plays. `<list version>:<hash>`. */
  digest(): string;
}

export declare function createGame(config: GameConfig): Game;
/** Re-run a finished/ongoing game from its config + inputs (replays, crash recovery). */
export declare function replayGame(config: GameConfig, inputs: RecordedInput[]): Game;

/** Practice bot: picks a reasonable response for whatever is pending for `player`. Must always return a LEGAL response. */
export declare function botRespond(game: Game, player: PlayerId, level?: BotLevel): DecisionResponse;

/** How much of this card the interpreter automates; unsupported parts fall back to manualResolve. */
export interface SupportReport {
  level: 'full' | 'partial' | 'manual';
  unsupported: string[]; // e.g. ["api:RollDice", "trigger:ChaosEnsues", "keyword:Suspend"]
}
export declare function cardSupport(card: CardDef): SupportReport;

/** Load generated data/generated/cards.full.json + tokens.json into a CardDatabase. */
export declare function loadCardDatabase(dir: string): Promise<CardDatabase>;
