import type { CardDef, TokenDef, FormatId, PlayerId, GameView, Decision, DecisionResponse, ManualOp, GameResult, LogEntry, StopSettings } from '@commandery/shared';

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
}

export interface GameConfig {
  gameId: string;
  format: FormatId;
  seed: string;
  rated: boolean;
  seats: SeatConfig[];
  randomizeFirst?: boolean;
  variant?: { kind: 'planechase' | 'archenemy'; archenemy?: PlayerId; deck?: string[] };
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
