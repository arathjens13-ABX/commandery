import type { DeckList, FormatId, GameInput, GameView, GameResult, DeckValidation, PlayerId } from './game.js';
import type { RankId, Standing } from './ranks.js';
import type { ReplayStep } from './replayPack.js';

export type LadderKind = 'pod' | 'duel';
export const LADDER_KINDS: readonly LadderKind[] = ['pod', 'duel'];
export const ladderKind = (players: number): LadderKind => (players > 2 ? 'pod' : 'duel');
export const PROVISIONAL_GAMES = 10;
export const REPEAT_FREE = 2;
export const REPEAT_WINDOW_DAYS = 7;

/** The rating as it stands this season */
export type PlayerRating = Standing;

export interface RatingChange {
  before: number;
  after: number;
  counted?: number;
  games: number;
  /** Those of this season. */
  seasonGames: number;
}

export interface UserInfo {
  id: string;
  name: string;
  registered: boolean;
  ratings: Partial<Record<FormatId, Partial<Record<LadderKind, PlayerRating>>>>;
}

export type BotLevel = 'easy' | 'normal' | 'hard';
export const BOT_LEVELS: readonly BotLevel[] = ['easy', 'normal', 'hard'];
/** How fast bots play, fastest first */
export type BotPace = 'fast' | 'normal' | 'relaxed' | 'step';
export const BOT_PACES: readonly BotPace[] = ['fast', 'normal', 'relaxed', 'step'];

export interface TableSummary {
  id: string;
  format: FormatId;
  host: string; // user name
  title: string;
  maxPlayers: number;
  bracket: 1 | 2 | 3 | 4 | 5 | null; // requested power bracket (null = any)
  rated: boolean;
  players: { id: string; name: string; ready: boolean; commanders: string[]; bot?: boolean; level?: BotLevel; guest?: boolean; rank?: RankId }[];
  status: 'open' | 'playing';
  gameId?: string;
  hasPassword: boolean;
  /** Casual variant played at this table. */
  variant?: GameVariant;
  practice?: boolean;
  unlisted?: boolean;
  randomDecks?: boolean;
  invite?: string;
}

export interface GameSummary {
  id: string;
  format: FormatId;
  players: { id: string; name: string; commanders: string[] }[];
  turn: number;
  spectators: number;
  rated: boolean;
  bracket: 1 | 2 | 3 | 4 | 5 | null;
}

export interface ClockState {
  running: PlayerId | null;
  deadlineTs: number | null;
  bankMs: Record<PlayerId, number>;
  connected: Record<PlayerId, boolean>;
  /** Games with bots */
  pace?: BotPace;
  /** Step by step: the bots wait for this player */
  step?: BotStep;
}

export interface BotStep {
  id: number;
  player: PlayerId;
  /** Log entries after this one are new */
  since: number;
  /** The turn it happened in */
  turn: number;
}

export interface LadderRow {
  rank: number;
  userId: string;
  name: string;
  rating: number;
  games: number;
  wins: number;
  allGames: number;
}

export interface SeasonRecord extends Omit<LadderRow, 'userId' | 'name'> {
  season: number;
  kind: LadderKind;
}
/** A finished game on a player's profile. */
export interface ProfileGame {
  gameId: string;
  /** ISO time it ended. */
  at: string;
  turns: number;
  outcome: 'won' | 'lost' | 'draw';
  placement: number;
  commanders: string[];
  others: { name: string; commanders: string[]; bot?: boolean; account?: boolean }[];
  rating?: { before: number; after: number };
  variant?: GameVariant;
  replay: boolean;
}
export interface ProfileGames {
  games: number;
  wins: number;
  /** Most played first. */
  commanders: { names: string[]; games: number; wins: number }[];
  recent: ProfileGame[];
}
export interface PlayerProfile extends UserInfo {
  format: FormatId;
  /** ISO time of their first visit. */
  since: string;
  seasons: SeasonRecord[];
  people: ProfileGames;
  bots: ProfileGames;
}

export interface UsageRow {
  name: string;
  cardId?: string;
  games: number;
  usagePct: number; // % of decks in period
  wins: number;
  winPct: number;
  winDeltaPts: number;
  tier?: string;
}

export type MetaGames = 'people' | 'bots';

export interface MetaStats {
  format: FormatId;
  period: string;
  games: MetaGames;
  bracket: number | null;
  totalGames: number;
  totalDecks: number;
  commanders: UsageRow[];
  cards: UsageRow[];
  colorIdentities: { identity: string; usagePct: number; winPct: number }[];
  generatedAt: string;
  simulated: boolean;
}

export interface CardReportRef {
  name: string;
  cardId?: string;
  objectId?: string;
}
export interface ReportSeen {
  version: number;
  turn: number;
  step: string;
  replay?: boolean;
}
export interface ReplayNotes {
  updated?: boolean;
  cut?: boolean;
}
/** A finished game you played in. */
export interface FinishedGame {
  gameId: string;
  format: FormatId;
  /** ISO time it ended. */
  at: string;
  turns: number;
  winner: PlayerId | null;
  abandoned: boolean;
  players: { id: PlayerId; name: string; commanders: string[]; you: boolean; deck?: string; bot?: boolean; level?: BotLevel; preconId?: string }[];
  variant?: GameVariant;
  guided?: boolean;
}
export interface PlayedDeck {
  player: PlayerId;
  name: string;
  bot: boolean;
  deck: DeckList;
}
export const REPORT_NOTE_MAX = 500;

/** One saved thing of an account */
export interface SaveItem {
  key: string;
  at: number;
  data: unknown;
}
export const SAVE_KEY_RE = /^(deck:[A-Za-z0-9_-]{1,40}|set:[A-Za-z]{1,40}|pins|choice|bots)$/;
export const SAVE_ITEM_MAX = 48 * 1024;
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 200;

// ------------------------------------------------------- client -> server ---
export type ClientMsg = { rid?: number } & (
  | { t: 'hello'; token?: string; name?: string; botPace?: BotPace }
  | { t: 'botPace'; pace: BotPace }
  | { t: 'botStep'; gameId: string; id: number; go: 'next' | 'turn' }
  | { t: 'register'; name: string; password: string }
  | { t: 'login'; name: string; password: string }
  | { t: 'logout' }
  | { t: 'recover'; name: string; code: string; password: string }
  | { t: 'changePassword'; current: string; password: string } // signs out every other device
  | { t: 'newRecoveryCode'; password: string } // replaces the old code
  | { t: 'deleteAccount'; password: string }
  | { t: 'sync'; since: number; changes: SaveItem[] }
  | { t: 'ping' }
  | { t: 'chat'; room: string; text: string }
  | { t: 'pm'; to: string; text: string }
  | { t: 'validateDeck'; deck: DeckList }
  | { t: 'createTable'; format: FormatId; title?: string; maxPlayers: number; bracket: 1 | 2 | 3 | 4 | 5 | null; rated: boolean; password?: string; deck?: DeckList; randomDecks?: boolean; practice?: boolean; unlisted?: boolean; variant?: GameVariant }
  | { t: 'joinTable'; tableId: string; deck?: DeckList; password?: string; invite?: string /* a valid invite code skips the password */ }
  | { t: 'peekTable'; tableId: string; invite?: string }
  | { t: 'newInvite'; tableId: string }
  | { t: 'setDeck'; tableId: string; deck: DeckList }
  | { t: 'ready'; tableId: string; ready: boolean }
  | { t: 'leaveTable'; tableId: string; gameId?: string }
  | { t: 'kick'; tableId: string; userId: string }
  | { t: 'guidedGame' }
  | { t: 'addBot'; tableId: string; preconId?: string; level?: BotLevel }
  | { t: 'setBotLevel'; tableId: string; botId: string; level: BotLevel }
  | { t: 'startTable'; tableId: string }
  | { t: 'queue'; format: FormatId; podSize: number; bracket: 1 | 2 | 3 | 4 | 5 | null; deck?: DeckList; randomDecks?: boolean }
  | { t: 'unqueue' }
  | { t: 'challenge'; to: string; format: FormatId; deck: DeckList }
  | { t: 'challengeReply'; challengeId: string; accept: boolean; deck?: DeckList }
  | { t: 'cancelChallenge'; challengeId: string }
  | { t: 'rematch'; gameId: string }
  | { t: 'game'; gameId: string; input: GameInput; version: number }
  | { t: 'spectate'; gameId: string }
  | { t: 'unspectate'; gameId: string }
  | { t: 'getReplay'; gameId: string; hideHands?: boolean }
  | { t: 'myGames' }
  | { t: 'getGameDecks'; gameId: string }
  | { t: 'undo'; gameId: string; action: 'request' | 'back' | 'allow' | 'deny' | 'cancel' }
  | { t: 'reportCard'; gameId: string; card: CardReportRef | null; note: string; seen: ReportSeen | null }
  | { t: 'getLadder'; format: FormatId; kind?: LadderKind; season?: number }
  | { t: 'getMeta'; format: FormatId; period?: string; bracket?: number | null; games?: MetaGames }
  | { t: 'getUser'; name: string; format?: FormatId }
);

// ------------------------------------------------------- server -> client ---
export type ServerMsg = { rid?: number } & (
  | {
      t: 'welcome';
      user: UserInfo;
      token: string;
      serverVersion: string;
      cardDbVersion: string;
      activeGames: { gameId: string; spectating: boolean; restoring?: boolean }[];
      activeTableId?: string;
      queued?: boolean;
      /** Registered players */
      hasRecoveryCode?: boolean;
      recoveryCode?: string;
    }
  | { t: 'recoveryCode'; code: string } // reply to newRecoveryCode
  | { t: 'synced'; rev: number; now: number; items: SaveItem[]; more?: boolean; rejected?: { key: string; message: string }[]; reset?: boolean }
  | { t: 'pong' }
  | { t: 'ok' }
  | { t: 'error'; message: string; code?: 'stale' | 'not_your_turn' | 'illegal' | 'auth' | 'replaced' | 'rate_limited' | 'not_found' | 'invalid' | 'internal'; retryAfterMs?: number }
  | { t: 'lobby'; online: number; users: { id: string; name: string; status: 'idle' | 'playing' | 'queued'; guest?: boolean }[]; tables: TableSummary[]; games: GameSummary[] }
  | { t: 'chat'; room: string; from: string; text: string; ts: number; system?: boolean }
  | { t: 'pm'; from: string; to: string; text: string; ts: number }
  | { t: 'deckValidation'; result: DeckValidation }
  | { t: 'table'; table: TableSummary } // update for a table you're in
  | { t: 'tablePeek'; table: TableSummary; inviteOk: boolean } // reply to peekTable
  | { t: 'tableClosed'; tableId: string; reason: string; silent?: boolean }
  | { t: 'queueStatus'; queued: boolean; format?: FormatId; podSize?: number; waiting?: number; since?: number; randomDecks?: boolean }
  | { t: 'challengeIn'; challengeId: string; from: string; format: FormatId }
  | { t: 'challengeOut'; challengeId: string; to: string; status: 'pending' | 'declined' | 'accepted' | 'expired' }
  | { t: 'gameStart'; gameId: string; spectating: boolean }
  | { t: 'gameView'; gameId: string; view: GameView; clock: ClockState }
  | { t: 'clock'; gameId: string; clock: ClockState }
  | { t: 'gameEnded'; gameId: string; result: GameResult | null; aborted: boolean; rated: boolean; replay: boolean; players?: { id: string; name: string }[] }
  /** Reply to `spectate` */
  | { t: 'gameRestoring'; gameId: string }
  | { t: 'gameResumed'; gameId: string; text: string; rewound: boolean }
  | { t: 'gameOver'; gameId: string; result: GameResult; ratingChanges: Record<string, RatingChange> }
  | {
      t: 'undo';
      gameId: string;
      state: { by: PlayerId; byName: string; waitingOn: PlayerId[]; waitingNames: string[]; expiresAt: number; back?: boolean } | null;
      back?: boolean;
      outcome?: 'done' | 'denied' | 'expired' | 'cancelled';
      who?: string;
    }
  | { t: 'replay'; gameId: string; hideHands?: boolean; steps: ReplayStep[]; chunk: number; totalChunks: number; result?: GameResult; notes?: ReplayNotes }
  | { t: 'myGames'; games: FinishedGame[] }
  | { t: 'gameDecks'; gameId: string; decks: PlayedDeck[] } // reply to getGameDecks, in seat order
  | { t: 'cardReported'; number: number } // reply to reportCard
  | { t: 'ladder'; format: FormatId; kind: LadderKind; season: number; current: number; rows: LadderRow[] }
  | { t: 'meta'; stats: MetaStats }
  | { t: 'userInfo'; user: PlayerProfile }
);

export const PROTOCOL_VERSION = 1;

/** Casual variants a table can play. */
export type GameVariant = 'planechase' | 'archenemy';
export const GAME_VARIANTS: GameVariant[] = ['planechase', 'archenemy'];
