// ============================================================================
// WebSocket protocol between browser and server. JSON messages, one per frame.
// Every client message may carry `rid` (request id); the server echoes it on the
// direct reply (`ok` / `error` or the typed reply) so the client can await it.
// ============================================================================
import type { DeckList, FormatId, GameInput, GameView, GameResult, DeckValidation, PlayerId } from './game.js';
import type { RankId, Standing } from './ranks.js';
import type { ReplayStep } from './replayPack.js';

/** Two-player games and pods of 3 or more have a rating and a ladder of their own. */
export type LadderKind = 'pod' | 'duel';
export const LADDER_KINDS: readonly LadderKind[] = ['pod', 'duel'];
export const ladderKind = (players: number): LadderKind => (players > 2 ? 'pod' : 'duel');
/** A rating is provisional until its player has finished this many games that count for it. */
export const PROVISIONAL_GAMES = 10;
/** The first REPEAT_FREE rated games against the same player within REPEAT_WINDOW_DAYS count in full, each further one half as much as the one before. */
export const REPEAT_FREE = 2;
export const REPEAT_WINDOW_DAYS = 7;

/** The rating as it stands this season: `games` counts all seasons, `seasonGames` this one. */
export type PlayerRating = Standing;

/** A player's rating before and after a rated game. */
export interface RatingChange {
  before: number;
  after: number;
  /** Share of a normal game (0 to 1) this one counted for, when it counted less because of repeated opponents. */
  counted?: number;
  /** Rated games with this one, over all seasons. */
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

/** How well a practice bot plays. A bot never sees hidden cards at any level. */
export type BotLevel = 'easy' | 'normal' | 'hard';
export const BOT_LEVELS: readonly BotLevel[] = ['easy', 'normal', 'hard'];

export interface TableSummary {
  id: string;
  format: FormatId;
  host: string; // user name
  title: string;
  maxPlayers: number;
  bracket: 1 | 2 | 3 | 4 | 5 | null; // requested power bracket (null = any)
  rated: boolean;
  players: { id: string; name: string; ready: boolean; commanders: string[]; bot?: boolean; /** bots only */ level?: BotLevel; /** Not signed in to an account, so never rated. */ guest?: boolean; /** In duels or pods, whichever this table is. Missing without a rank. */ rank?: RankId }[];
  status: 'open' | 'playing';
  gameId?: string;
  hasPassword: boolean;
  /** Casual variant played at this table. */
  variant?: GameVariant;
  /** Bots-only practice table (never listed to other players). */
  practice?: boolean;
  /** Invite-only: kept out of Open Tables; reachable through its invite link. */
  unlisted?: boolean;
  /** Everyone, bots included, is dealt a random ready-made deck when the game starts; until then `commanders` is empty. */
  randomDecks?: boolean;
  /** Invite code for the table's link (/join/<id>/<invite>); only sent to players seated at the table. */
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

/** Clock + connection state, pushed with every gameView and whenever it changes. */
export interface ClockState {
  /** Player whose decision is pending (whose clock runs), or null. */
  running: PlayerId | null;
  /** Epoch ms when the running player's current per-decision allowance + bank runs out. */
  deadlineTs: number | null;
  bankMs: Record<PlayerId, number>;
  connected: Record<PlayerId, boolean>;
}

export interface LadderRow {
  rank: number;
  userId: string;
  name: string;
  rating: number;
  /** Rated games of the season, and how many of them were won. */
  games: number;
  wins: number;
  /** Rated games up to the end of the season, for the rank. */
  allGames: number;
}

/** One season of a player on one ladder. */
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
  /** 1 = first; players who went out together share a place. */
  placement: number;
  commanders: string[];
  /** Everyone else at the table. `account`: they have a profile too. */
  others: { name: string; commanders: string[]; bot?: boolean; account?: boolean }[];
  rating?: { before: number; after: number };
  variant?: GameVariant;
  replay: boolean;
}
/** Finished games of one sort (between people, or with bots). */
export interface ProfileGames {
  games: number;
  wins: number;
  /** Most played first. */
  commanders: { names: string[]; games: number; wins: number }[];
  /** Newest first. Games at tables with a password are listed only for those who played them, but always counted above. */
  recent: ProfileGame[];
}
/** Everything on a player's page, for one format. */
export interface PlayerProfile extends UserInfo {
  format: FormatId;
  /** ISO time of their first visit. */
  since: string;
  /** Newest first, only seasons with a rated game. */
  seasons: SeasonRecord[];
  people: ProfileGames;
  bots: ProfileGames;
}

export interface UsageRow {
  name: string; // card or commander (pairs joined with " + ")
  cardId?: string;
  games: number;
  usagePct: number; // % of decks in period
  wins: number;
  winPct: number;
  /** Expected win rate in a pod = 1/podSize; delta vs expected, percentage points */
  /** Win rate minus expected (1/podSize), in percentage points */
  winDeltaPts: number;
  tier?: string; // S, A, B, C, D (commanders only)
}

/** Which finished games the statistics cover: only people at the table, or at least one bot. */
export type MetaGames = 'people' | 'bots';

export interface MetaStats {
  format: FormatId;
  period: string; // "all" | "YYYY-MM"
  games: MetaGames;
  bracket: number | null;
  totalGames: number;
  totalDecks: number;
  commanders: UsageRow[];
  cards: UsageRow[];
  colorIdentities: { identity: string; usagePct: number; winPct: number }[];
  generatedAt: string;
  /** true when data came from simulated bot games (dev seed), shown with a banner */
  simulated: boolean;
}

/** The card a report is about, as the reporter's table shows it. */
export interface CardReportRef {
  name: string;
  cardId?: string;
  objectId?: string;
}
/** What was on the reporter's screen. `replay`: a frame of the replay viewer, whose versions ignore undo offsets. */
export interface ReportSeen {
  version: number;
  turn: number;
  step: string;
  replay?: boolean;
}
/** What the viewer should know about how a replay was rebuilt (first and last chunk). */
export interface ReplayNotes {
  /** The site was updated after this game was played, and replays are rebuilt with today's rules code, so details may differ. */
  updated?: boolean;
  /** The recorded moves stopped fitting before the end; the frames go up to there. */
  cut?: boolean;
}
/** A finished game you played in. */
export interface FinishedGame {
  gameId: string;
  format: FormatId;
  /** ISO time it ended. */
  at: string;
  turns: number;
  /** Null for a draw, or when nobody was left at the table. */
  winner: PlayerId | null;
  abandoned: boolean;
  /** `deck` is the name of your own deck; the bot fields say which practice bot sat there, so the game can be played again. */
  players: { id: PlayerId; name: string; commanders: string[]; you: boolean; deck?: string; bot?: boolean; level?: BotLevel; preconId?: string }[];
  variant?: GameVariant;
}
/** The deck somebody played in a finished game. */
export interface PlayedDeck {
  player: PlayerId;
  name: string;
  bot: boolean;
  deck: DeckList;
}
export const REPORT_NOTE_MAX = 500;

/** One saved thing of an account: a deck ("deck:<id>"), a setting ("set:<name>") or a lobby choice ("pins", "choice", "bots").
 *  `at` is when it was last edited (epoch ms); the newest edit wins. `data` null = deleted. */
export interface SaveItem {
  key: string;
  at: number;
  data: unknown;
}
export const SAVE_KEY_RE = /^(deck:[A-Za-z0-9_-]{1,40}|set:[A-Za-z]{1,40}|pins|choice|bots)$/;
/** Largest single item, in bytes of JSON. A full deck is about 5 KB; a message may be 64 KB. */
export const SAVE_ITEM_MAX = 48 * 1024;
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 200;

// ------------------------------------------------------- client -> server ---
export type ClientMsg = { rid?: number } & (
  | { t: 'hello'; token?: string; name?: string } // resume session by token, or start a guest session
  | { t: 'register'; name: string; password: string }
  | { t: 'login'; name: string; password: string }
  | { t: 'logout' }
  | { t: 'recover'; name: string; code: string; password: string } // forgotten password: set a new one with the recovery code, and sign in
  | { t: 'changePassword'; current: string; password: string } // signs out every other device
  | { t: 'newRecoveryCode'; password: string } // replaces the old code
  | { t: 'deleteAccount'; password: string } // cannot be undone; the connection goes on as a new guest
  /** Send edited items and get everything newer than `since` (the `rev` of the last reply; 0 = everything). Registered players only. */
  | { t: 'sync'; since: number; changes: SaveItem[] }
  | { t: 'ping' }
  | { t: 'chat'; room: string; text: string } // room: "lobby" | "table:<id>" | "game:<id>" (players only) | "spectate:<id>" (spectators + finished players)
  | { t: 'pm'; to: string; text: string }
  | { t: 'validateDeck'; deck: DeckList }
  | { t: 'createTable'; format: FormatId; title?: string; maxPlayers: number; bracket: 1 | 2 | 3 | 4 | 5 | null; rated: boolean; password?: string; deck?: DeckList /* required unless randomDecks */; randomDecks?: boolean /* casual only: the server deals every seat a random precon when the game starts */; practice?: boolean /* bots-only practice table: never listed in Open Tables, dissolved when its game ends */; unlisted?: boolean /* invite-only: not in Open Tables */; variant?: GameVariant /* casual only: planechase, or archenemy with the host as the archenemy */ }
  | { t: 'joinTable'; tableId: string; deck?: DeckList /* required unless the table deals random decks */; password?: string; invite?: string /* a valid invite code skips the password */ }
  | { t: 'peekTable'; tableId: string; invite?: string } // details for an invite link (open tables, or any table with its invite code)
  | { t: 'newInvite'; tableId: string } // host: replace the invite code, so old links stop working
  | { t: 'setDeck'; tableId: string; deck: DeckList }
  | { t: 'ready'; tableId: string; ready: boolean }
  | { t: 'leaveTable'; tableId: string; gameId?: string /* fallback: leave the table of this game when the client does not know the table id */ }
  | { t: 'kick'; tableId: string; userId: string }
  | { t: 'addBot'; tableId: string; preconId?: string; level?: BotLevel } // host fills a seat with the practice bot (table becomes unrated); random precon if omitted, normal level if omitted
  | { t: 'setBotLevel'; tableId: string; botId: string; level: BotLevel } // host: change a seated bot's difficulty before the game
  | { t: 'startTable'; tableId: string } // host; all seated players must be ready
  | { t: 'queue'; format: FormatId; podSize: number; bracket: 1 | 2 | 3 | 4 | 5 | null; deck?: DeckList /* required unless randomDecks */; randomDecks?: boolean /* casual pod of players who all asked for this: everyone is dealt a random precon */ }
  | { t: 'unqueue' }
  | { t: 'challenge'; to: string; format: FormatId; deck: DeckList }
  | { t: 'challengeReply'; challengeId: string; accept: boolean; deck?: DeckList }
  | { t: 'cancelChallenge'; challengeId: string }
  | { t: 'rematch'; gameId: string } // re-opens a table with the same seats (needs everyone's ready)
  /** `version` = GameView.version the client acted on; server rejects manual ops / respond on stale versions with code 'stale'. */
  | { t: 'game'; gameId: string; input: GameInput; version: number }
  | { t: 'spectate'; gameId: string }
  | { t: 'unspectate'; gameId: string }
  | { t: 'getReplay'; gameId: string; hideHands?: boolean /* a player of the game: leave out your own hand too, for a copy to share */ }
  | { t: 'myGames' } // your latest finished games that can be replayed, newest first
  | { t: 'getGameDecks'; gameId: string } // everyone's deck list; only for players of the game, and only once it is over
  /** Undo (unrated games): ask to take back your last action, answer someone else's request, or withdraw yours. */
  | { t: 'undo'; gameId: string; action: 'request' | 'allow' | 'deny' | 'cancel' }
  /** File a report about a card that misbehaved. The server adds the game itself (decks, seed, every input). */
  | { t: 'reportCard'; gameId: string; card: CardReportRef | null; note: string; seen: ReportSeen | null }
  | { t: 'getLadder'; format: FormatId; /** 'pod' when absent */ kind?: LadderKind; /** the running one when absent */ season?: number }
  | { t: 'getMeta'; format: FormatId; period?: string; bracket?: number | null; /** 'people' when absent */ games?: MetaGames }
  | { t: 'getUser'; name: string; /** 'commander' when absent */ format?: FormatId } // a player's profile; not_found for guests, whose names are not theirs alone
);

// ------------------------------------------------------- server -> client ---
export type ServerMsg = { rid?: number } & (
  | {
      t: 'welcome';
      user: UserInfo;
      token: string;
      serverVersion: string;
      cardDbVersion: string;
      /** Things to resume after reconnect; server re-sends gameView/table/queueStatus for each right after. */
      /** `restoring`: from before a server restart and not back yet; its gameView follows once it is. */
      activeGames: { gameId: string; spectating: boolean; restoring?: boolean }[];
      activeTableId?: string;
      queued?: boolean;
      /** Registered players: whether the account has a recovery code. */
      hasRecoveryCode?: boolean;
      /** A new recovery code (after register and recover). Shown once; the server keeps only its hash. */
      recoveryCode?: string;
    }
  | { t: 'recoveryCode'; code: string } // reply to newRecoveryCode
  /** Reply to sync. `items`: what the client does not have yet, and the server's version of any change that was older. `now`: server clock.
   *  `more`: ask again from `rev`. `rejected`: changes that were not saved. `reset`: the server has forgotten things (restored from a backup), send everything again. */
  | { t: 'synced'; rev: number; now: number; items: SaveItem[]; more?: boolean; rejected?: { key: string; message: string }[]; reset?: boolean }
  | { t: 'pong' }
  | { t: 'ok' }
  | { t: 'error'; message: string; /** 'replaced': another tab / window took over this session; the socket is closed with code 4001 right after */ code?: 'stale' | 'not_your_turn' | 'illegal' | 'auth' | 'replaced' | 'rate_limited' | 'not_found' | 'invalid' | 'internal'; /** only with code 'rate_limited' when known: how long until the limit lets this request through */ retryAfterMs?: number }
  | { t: 'lobby'; online: number; users: { id: string; name: string; status: 'idle' | 'playing' | 'queued'; /** Not signed in to an account, so no profile. */ guest?: boolean }[]; tables: TableSummary[]; games: GameSummary[] }
  | { t: 'chat'; room: string; from: string; text: string; ts: number; system?: boolean }
  | { t: 'pm'; from: string; to: string; text: string; ts: number }
  | { t: 'deckValidation'; result: DeckValidation }
  | { t: 'table'; table: TableSummary } // update for a table you're in
  | { t: 'tablePeek'; table: TableSummary; inviteOk: boolean } // reply to peekTable
  | { t: 'tableClosed'; tableId: string; reason: string; silent?: boolean /* routine clean-up (practice game ended): no toast */ }
  | { t: 'queueStatus'; queued: boolean; format?: FormatId; podSize?: number; waiting?: number; since?: number; randomDecks?: boolean }
  | { t: 'challengeIn'; challengeId: string; from: string; format: FormatId }
  | { t: 'challengeOut'; challengeId: string; to: string; status: 'pending' | 'declined' | 'accepted' | 'expired' }
  | { t: 'gameStart'; gameId: string; spectating: boolean }
  | { t: 'gameView'; gameId: string; view: GameView; clock: ClockState }
  | { t: 'clock'; gameId: string; clock: ClockState }
  /** Reply to `spectate` for a game that is no longer running: its stored result. `replay`: getReplay works for it. */
  | { t: 'gameEnded'; gameId: string; result: GameResult | null; aborted: boolean; rated: boolean; replay: boolean; players?: { id: string; name: string }[] }
  /** Reply to `spectate`: the server restarted and is still rebuilding this game. Ask again in a moment. */
  | { t: 'gameRestoring'; gameId: string }
  /** Your game goes on after a server restart; its gameView follows. `rewound`: some moves were lost, which `text` explains. */
  | { t: 'gameResumed'; gameId: string; text: string; rewound: boolean }
  | { t: 'gameOver'; gameId: string; result: GameResult; ratingChanges: Record<string, RatingChange> }
  /** An undo request opened, changed (someone allowed it) or ended. `state` null = no request waiting. */
  | {
      t: 'undo';
      gameId: string;
      state: { by: PlayerId; byName: string; waitingOn: PlayerId[]; waitingNames: string[]; expiresAt: number } | null;
      outcome?: 'done' | 'denied' | 'expired' | 'cancelled';
      /** Who denied it, or who undid their action. */
      who?: string;
    }
  /** Only for finished games. Frames are the views after each input: your own seat's if you played, a spectator's otherwise or with `hideHands` (echoed), packed (unpackSteps) and sent in chunks. */
  | { t: 'replay'; gameId: string; hideHands?: boolean; steps: ReplayStep[]; chunk: number; totalChunks: number; result?: GameResult; notes?: ReplayNotes }
  | { t: 'myGames'; games: FinishedGame[] }
  | { t: 'gameDecks'; gameId: string; decks: PlayedDeck[] } // reply to getGameDecks, in seat order
  | { t: 'cardReported'; number: number } // reply to reportCard
  | { t: 'ladder'; format: FormatId; kind: LadderKind; /** the season shown, and the one that is running */ season: number; current: number; rows: LadderRow[] }
  | { t: 'meta'; stats: MetaStats }
  | { t: 'userInfo'; user: PlayerProfile }
);

export const PROTOCOL_VERSION = 1;

/** Casual variants a table can play. */
export type GameVariant = 'planechase' | 'archenemy';
export const GAME_VARIANTS: GameVariant[] = ['planechase', 'archenemy'];
