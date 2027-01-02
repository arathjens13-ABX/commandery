import type {
  CardDef, TokenDef, FormatId, PlayerId, GameView, Decision, DecisionResponse, ManualOp, GameResult, LogEntry, StopSettings, BotLevel,
} from '@commandery/shared';

export type RecordedInput =
  | { player: PlayerId; type: 'respond'; decisionId: number; response: DecisionResponse }
  | { player: PlayerId; type: 'manual'; op: ManualOp }
  | { player: PlayerId; type: 'setStops'; stops: StopSettings }
  | { player: PlayerId; type: 'concede' }
  | { player: PlayerId; type: 'timeout'; decisionId: number };

export interface CardDatabase {
  byId: Map<string, CardDef>;
  byName: Map<string, CardDef>;
  tokens: Map<string, TokenDef>;
}

export interface SeatConfig {
  id: PlayerId;
  name: string;
  commanders: CardDef[];
  library: CardDef[];
  /** Practice-bot seat */
  bot?: boolean;
}

export interface GameConfig {
  gameId: string;
  format: FormatId;
  seed: string;
  rated: boolean;
  seats: SeatConfig[];
  randomizeFirst?: boolean;
  /** Casual variants */
  variant?: { kind: 'planechase' | 'archenemy'; archenemy?: PlayerId; deck?: string[] };
  /** Guided first game: card names on top of each library, first draw first */
  opening?: Record<PlayerId, string[]>;
  cards: CardDatabase;
}

export type InputResult = { ok: true } | { ok: false; error: string };

export interface Game {
  readonly id: string;
  readonly format: FormatId;
  view(viewer: PlayerId | null): GameView;
  pending(): { player: PlayerId; decision: Decision } | null;
  respond(player: PlayerId, decisionId: number, response: DecisionResponse): InputResult;
  setStops(player: PlayerId, stops: StopSettings): InputResult;
  manual(player: PlayerId, op: ManualOp): InputResult;
  concede(player: PlayerId): InputResult;
  /** Server-driven timeout */
  timeoutDefault(): InputResult;
  isOver(): boolean;
  /** Long loops are worked out in parts, so that other games can go on */
  setSlice?(ms: number): void;
  busy?(): boolean;
  work?(): void;
  result(): GameResult | null;
  log(viewer: PlayerId | null): LogEntry[];
  inputLog(): RecordedInput[];
  /** Where the active player left main phase 1, until attackers are declared */
  mainExit?(): { player: PlayerId; at: number; quiet: boolean } | null;
  version(): number;
  digest(): string;
}

export declare function createGame(config: GameConfig): Game;
export declare function replayGame(config: GameConfig, inputs: RecordedInput[]): Game;

/** Practice bot */
export declare function botRespond(game: Game, player: PlayerId, level?: BotLevel): DecisionResponse;

export interface SupportReport {
  level: 'full' | 'partial' | 'manual';
  unsupported: string[];
  /** Printed text of the parts played by hand */
  byHand?: string[];
}
export declare function cardSupport(card: CardDef): SupportReport;

export declare function loadCardDatabase(dir: string): Promise<CardDatabase>;
