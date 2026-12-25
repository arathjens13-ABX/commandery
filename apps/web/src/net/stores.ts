import { create } from 'zustand';
import type {
  ClockState,
  GameResult,
  GameSummary,
  GameView,
  RatingChange,
  LogEntry,
  ReplayNotes,
  ReplayStep,
  TableSummary,
  UserInfo,
  FormatId,
  ServerMsg,
} from '@commandery/shared';
import { mergeLog } from '../game/log';

// ------------------------------------------------------------- session ---
export interface SessionState {
  conn: 'connecting' | 'open' | 'closed';
  user: UserInfo | null;
  token: string | null;
  cardDbVersion: string | null;
  serverVersion: string | null;
  authError: string | null;
  /** The connection was closed because the server is restarting. */
  restarting: boolean;
  reconnectIn: number | null;
  /** Epoch ms of the next automatic reconnect attempt (drives the banner countdown). */
  reconnectAt: number | null;
  /** Set when the server refused us for rate-limit reasons; cleared on a successful welcome. */
  limitNotice: { message: string; at: number; retryAfterMs?: number } | null;
  /** From the welcome message: games to resume (the server re-sends their views right after). */
  resumeGames: { gameId: string; spectating: boolean }[];
  /** Registered players: whether the account has a recovery code. */
  hasRecoveryCode: boolean;
  /** A code the server just made: shown once, then forgotten. */
  recoveryCode: string | null;
  /** The server told us another tab / window took over this session: we stay offline until the user clicks "Use here". */
  takenOver: boolean;
}
export const useSession = create<SessionState>(() => ({
  conn: 'closed',
  user: null,
  token: null,
  cardDbVersion: null,
  serverVersion: null,
  authError: null,
  restarting: false,
  reconnectIn: null,
  reconnectAt: null,
  limitNotice: null,
  resumeGames: [],
  hasRecoveryCode: false,
  recoveryCode: null,
  takenOver: false,
}));

// --------------------------------------------------------------- toasts ---
export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'good';
  /** optional button (e.g. Undo) */
  action?: { label: string; run(): void };
}
let toastId = 1;
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
export const useToasts = create<{ items: Toast[]; push(text: string, kind?: Toast['kind'], action?: Toast['action']): void; dismiss(id: number): void }>((set, get) => ({
  items: [],
  push(text, kind = 'info', action) {
    // identical toasts never stack: refresh the existing one instead
    const dupe = get().items.find((t) => t.text === text && t.kind === kind && !action);
    if (dupe) {
      clearTimeout(toastTimers.get(dupe.id));
      toastTimers.set(dupe.id, setTimeout(() => get().dismiss(dupe.id), kind === 'error' ? 7000 : 4500));
      return;
    }
    const id = toastId++;
    set({ items: [...get().items.slice(-2), { id, text, kind, action }] });
    toastTimers.set(id, setTimeout(() => get().dismiss(id), action || text.length > 100 ? 15000 : kind === 'error' ? 7000 : 4500));
  },
  dismiss(id) {
    set({ items: get().items.filter((t) => t.id !== id) });
  },
}));

// --------------------------------------------------------------- lobby ---
export interface ChatLine {
  from: string;
  text: string;
  ts: number;
  system?: boolean;
}
export interface PMLine {
  from: string;
  to: string;
  text: string;
  ts: number;
}
export interface IncomingChallenge {
  challengeId: string;
  from: string;
  format: FormatId;
}
export interface LobbyState {
  online: number;
  users: Extract<ServerMsg, { t: 'lobby' }>['users'];
  tables: TableSummary[];
  games: GameSummary[];
  rooms: Record<string, ChatLine[]>;
  pms: Record<string, PMLine[]>; // keyed by the other party
  unreadPm: Record<string, number>;
  myTable: TableSummary | null;
  queue: { queued: boolean; format?: FormatId; podSize?: number; waiting?: number; since?: number; randomDecks?: boolean };
  challengesIn: IncomingChallenge[];
  challengesOut: { challengeId: string; to: string; status: string }[];
}
export const useLobby = create<LobbyState>(() => ({
  online: 0,
  users: [],
  tables: [],
  games: [],
  rooms: {},
  pms: {},
  unreadPm: {},
  myTable: null,
  queue: { queued: false },
  challengesIn: [],
  challengesOut: [],
}));

export function addChat(room: string, line: ChatLine): void {
  const rooms = useLobby.getState().rooms;
  const cur = rooms[room] ?? [];
  useLobby.setState({ rooms: { ...rooms, [room]: [...cur.slice(-299), line] } });
}

export function addPm(line: PMLine, me: string): void {
  const peer = line.from === me ? line.to : line.from;
  const st = useLobby.getState();
  const cur = st.pms[peer] ?? [];
  useLobby.setState({
    pms: { ...st.pms, [peer]: [...cur.slice(-199), line] },
    unreadPm: line.from === me ? st.unreadPm : { ...st.unreadPm, [peer]: (st.unreadPm[peer] ?? 0) + 1 },
  });
}

// --------------------------------------------------------------- games ---
export interface GameEntry {
  gameId: string;
  view: GameView | null;
  clock: ClockState | null;
  log: LogEntry[];
  result: GameResult | null;
  ratingChanges: Record<string, RatingChange> | null;
  spectating: boolean;
  /** Epoch ms when the latest view arrived (clock interpolation base). */
  receivedAt: number;
  /** The server no longer knows this game (restart / abort): it is not resumable. */
  gone?: boolean;
  /** I left the table after being eliminated / conceding: it no longer counts as my active game. */
  left?: boolean;
  /** An undo request waiting for answers (null / missing = none). */
  undo?: Extract<ServerMsg, { t: 'undo' }>['state'];
  /** The game was just rewound: the next view replaces the log entries it no longer has. */
  rewound?: boolean;
}
export interface GamesState {
  games: Record<string, GameEntry>;
  /** Set when a gameStart arrives so the router can navigate. */
  startedGameId: string | null;
  applyView(gameId: string, view: GameView, clock: ClockState | null): void;
  applyClock(gameId: string, clock: ClockState): void;
  applyOver(gameId: string, result: GameResult, changes: GameEntry['ratingChanges']): void;
  markStart(gameId: string, spectating: boolean): void;
  drop(gameId: string): void;
  applyUndo(gameId: string, state: GameEntry['undo'], rewound: boolean): void;
  markLeft(gameId: string): void;
  /** After a (re)connect: running games the server does not list are gone. `restoring`: those it is still bringing back after a restart. */
  reconcile(activeIds: string[], restoring?: string[]): void;
  /** Games the server is bringing back after a restart. */
  restoring: string[];
  markRestoring(gameId: string): void;
}

function blank(gameId: string, spectating: boolean): GameEntry {
  return { gameId, view: null, clock: null, log: [], result: null, ratingChanges: null, spectating, receivedAt: Date.now() };
}

export const useGames = create<GamesState>((set, get) => ({
  games: {},
  startedGameId: null,
  restoring: [],
  applyView(gameId, view, clock) {
    const prev = get().games[gameId] ?? blank(gameId, view.you === null);
    // never go backwards on a stale / reordered view
    if (prev.view && view.version < prev.view.version) return;
    set({
      restoring: get().restoring.filter((id) => id !== gameId),
      games: {
        ...get().games,
        [gameId]: {
          ...prev,
          gone: false,
          view,
          clock: clock ?? prev.clock,
          log: prev.rewound && view.log.length ? mergeLog(prev.log.filter((e) => e.seq < view.log[0]!.seq), view.log) : mergeLog(prev.log, view.log),
          rewound: false,
          result: view.result ?? prev.result,
          spectating: view.you === null,
          receivedAt: Date.now(),
        },
      },
    });
  },
  applyUndo(gameId, state, rewound) {
    const prev = get().games[gameId];
    if (!prev) return;
    set({ games: { ...get().games, [gameId]: { ...prev, undo: state, rewound: prev.rewound || rewound } } });
  },
  applyClock(gameId, clock) {
    const prev = get().games[gameId];
    if (!prev) return;
    set({ games: { ...get().games, [gameId]: { ...prev, clock, receivedAt: Date.now() } } });
  },
  applyOver(gameId, result, ratingChanges) {
    const prev = get().games[gameId] ?? blank(gameId, false);
    set({ restoring: get().restoring.filter((id) => id !== gameId), games: { ...get().games, [gameId]: { ...prev, result, ratingChanges } } });
  },
  markStart(gameId, spectating) {
    const g = get().games;
    set({ games: g[gameId] ? g : { ...g, [gameId]: blank(gameId, spectating) }, startedGameId: gameId });
  },
  markRestoring(gameId) {
    if (!get().restoring.includes(gameId)) set({ restoring: [...get().restoring, gameId] });
  },
  reconcile(activeIds, restoring = []) {
    set({ restoring });
    const games = get().games;
    let changed = false;
    const next: GamesState['games'] = {};
    for (const [id, e] of Object.entries(games)) {
      const live = !!e.view && e.view.status !== 'finished' && !e.view.result && !e.result;
      if (live && !activeIds.includes(id) && !e.gone) {
        next[id] = { ...e, gone: true };
        changed = true;
      } else if (e.gone && activeIds.includes(id)) {
        next[id] = { ...e, gone: false };
        changed = true;
      } else next[id] = e;
    }
    if (changed) set({ games: next });
  },
  markLeft(gameId) {
    const prev = get().games[gameId];
    if (prev) set({ games: { ...get().games, [gameId]: { ...prev, left: true } } });
  },
  drop(gameId) {
    const { [gameId]: _x, ...rest } = get().games;
    set({ games: rest });
  },
}));

// ------------------------------------------------------------- replays ---
export interface ReplayEntry {
  frames: GameView[];
  /** The same frames as they came in: what a downloaded replay file holds. */
  steps: ReplayStep[];
  chunks: number;
  total: number;
  result?: GameResult;
  notes?: ReplayNotes;
}
export const useReplays = create<{ replays: Record<string, ReplayEntry> }>(() => ({ replays: {} }));

/** The copy without your own hand is a replay of its own. */
export const replayKey = (gameId: string, hideHands = false): string => (hideHands ? `${gameId}/shared` : gameId);

/** Keeps a replay in memory, and only the last few: a long one is large. */
export function putReplay(id: string, entry: ReplayEntry): void {
  const { [id]: _old, ...rest } = useReplays.getState().replays;
  useReplays.setState({ replays: Object.fromEntries([...Object.entries(rest).slice(-2), [id, entry]]) });
}

// ----------------------------------------------------- active game (nav) ---
export interface ActiveGameInfo {
  gameId: string;
  /** The server is waiting on me (a decision is pending for my seat). */
  myDecision: boolean;
  turn: number;
}

/** The game I am seated in and that has not finished, if any (falls back to the welcome's resume list before the view arrives). */
export function pickActiveGame(games: GamesState['games'], resume: SessionState['resumeGames']): ActiveGameInfo | null {
  for (const e of Object.values(games)) {
    const v = e.view;
    if (!v || v.you === null || e.spectating) continue;
    if (v.status === 'finished' || v.result || e.result || e.gone || e.left) continue;
    // eliminated or conceded: I am only watching, not a running game I owe decisions to
    if (v.players?.some((p) => p.id === v.you && p.status !== 'playing')) continue;
    return { gameId: e.gameId, myDecision: !!v.pending?.mine, turn: v.turn };
  }
  for (const r of resume) {
    if (r.spectating) continue;
    const e = games[r.gameId];
    if (e?.result || e?.view?.status === 'finished' || e?.gone || e?.left) continue;
    return { gameId: r.gameId, myDecision: false, turn: e?.view?.turn ?? 0 };
  }
  return null;
}

export function useActiveGame(): ActiveGameInfo | null {
  const games = useGames((s) => s.games);
  const resume = useSession((s) => s.resumeGames);
  return pickActiveGame(games, resume);
}
