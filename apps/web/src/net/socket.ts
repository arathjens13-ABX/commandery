// Reconnecting WebSocket client: hello/token resume, rid request/response, ping, dispatch into zustand stores.
import { ladderKind, unpackSteps, type ClientMsg, type GameInput, type RatingChange, type ServerMsg } from '@commandery/shared';
import { getItem, setItem } from '../lib/storage';
import { addChat, addPm, putReplay, replayKey, useGames, useLobby, useReplays, useSession, useToasts } from './stores';
import { useSettings } from '../lib/settings';
import { ViewPacer } from './pacing';
import { blockBeat } from '../game/combatBeat';

/** Client-side pacing of game views while opponents act (settings: Menu -> Pacing). */
export const pacer = new ViewPacer({
  apply: (id, view, clock) => useGames.getState().applyView(id, view, clock),
  delayMs: () => useSettings.getState().pacingMs,
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  between: blockBeat,
});

/** Close codes the server uses when another connection took over this session. */
export const TAKEOVER_CODES = [4001, 4409];

type Distribute<T> = T extends unknown ? Omit<T, 'rid'> : never;
export type OutMsg = Distribute<ClientMsg>;

const TOKEN_KEY = 'commandery.token';
const NAME_KEY = 'commandery.guestName';

/** Your own rating after a rated game, so the top bar is right without signing in again. */
function keepRating(gameId: string, changes: Record<string, RatingChange>): void {
  const user = useSession.getState().user;
  const mine = user && changes[user.id];
  const view = useGames.getState().games[gameId]?.view;
  if (!mine || !view) return;
  const { after: rating, games, seasonGames } = mine;
  useSession.setState({ user: { ...user, ratings: { ...user.ratings, [view.format]: { ...user.ratings[view.format], [ladderKind(view.players.length)]: { rating, games, seasonGames } } } } });
}

export function wsUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}/ws`;
}

/** A request the server answered with an error. */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

class Connection {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private nextRid = 1;
  private pending = new Map<number, { resolve: (m: ServerMsg) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private wantOpen = false;
  private stopsSent = new Set<string>();

  start(): void {
    if (this.wantOpen) return;
    this.wantOpen = true;
    this.connect();
  }

  stop(): void {
    this.wantOpen = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.ws?.close();
  }

  private connect(): void {
    if (typeof WebSocket === 'undefined') return;
    useSession.setState({ conn: 'connecting' });
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl());
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      useSession.setState({ conn: 'open', reconnectIn: null, reconnectAt: null, restarting: false });
      const token = getItem(TOKEN_KEY) ?? undefined;
      const name = getItem(NAME_KEY) ?? undefined;
      this.sendRaw({ t: 'hello', token, name });
      this.pingTimer = setInterval(() => this.sendRaw({ t: 'ping' }), 25_000);
    };
    ws.onmessage = (ev) => {
      let msg: ServerMsg;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMsg;
      } catch {
        return;
      }
      this.handle(msg);
    };
    ws.onclose = (ev) => {
      const takenOver = TAKEOVER_CODES.includes(ev.code) || /replaced/i.test(ev.reason ?? '');
      if (takenOver) useSession.setState({ takenOver: true });
      if (ev.code === 4429) useSession.setState({ limitNotice: { message: 'Too many new guest sessions from your address; try again later.', at: Date.now() } });
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = null;
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error('connection lost'));
      }
      this.pending.clear();
      useSession.setState({ conn: 'closed', ...(ev.code === 1001 ? { restarting: true } : {}) }); // 1001: the server is stopping
      if (this.wantOpen && !useSession.getState().takenOver) this.scheduleReconnect();
    };
    ws.onerror = () => {
      /* onclose follows */
    };
  }

  private scheduleReconnect(): void {
    let delay = Math.min(15_000, 500 * 2 ** this.attempt) * (0.7 + Math.random() * 0.6);
    const ln = useSession.getState().limitNotice;
    if (ln) delay = Math.max(delay, ln.retryAfterMs ? ln.retryAfterMs + 500 : 30_000); // be gentle once rate limited
    this.attempt++;
    useSession.setState({ reconnectIn: Math.round(delay), reconnectAt: Date.now() + delay });
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  /** Another tab took the session; the user chose "Use here": reconnect (which in turn parks the other tab). */
  takeOver(): void {
    useSession.setState({ takenOver: false });
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.attempt = 0;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    this.connect();
  }

  /** Skip the backoff wait and reconnect now (the banner's Retry button). */
  retryNow(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.attempt = 0;
    this.connect();
  }

  private sendRaw(msg: ClientMsg): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  /** Fire and forget. */
  send(msg: OutMsg): boolean {
    return this.sendRaw(msg as ClientMsg);
  }

  /** Send and await the direct reply (rid echo). Rejects on server `error`. */
  request<T extends ServerMsg = ServerMsg>(msg: OutMsg, timeoutMs = 15_000): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const rid = this.nextRid++;
      const timer = setTimeout(() => {
        this.pending.delete(rid);
        reject(new Error('request timed out'));
      }, timeoutMs);
      this.pending.set(rid, {
        resolve: (m) => (m.t === 'error' ? reject(new RequestError(m.message, m.code, m.retryAfterMs)) : resolve(m as T)),
        reject,
        timer,
      });
      if (!this.sendRaw({ ...(msg as object), rid } as ClientMsg)) {
        clearTimeout(timer);
        this.pending.delete(rid);
        reject(new Error('not connected'));
      }
    });
  }

  private handle(msg: ServerMsg): void {
    if (msg.rid != null) {
      const p = this.pending.get(msg.rid);
      if (p) {
        this.pending.delete(msg.rid);
        clearTimeout(p.timer);
        p.resolve(msg);
      }
    }
    const toast = useToasts.getState().push;
    switch (msg.t) {
      case 'welcome': {
        setItem(TOKEN_KEY, msg.token);
        if (!msg.user.registered) setItem(NAME_KEY, msg.user.name);
        useSession.setState({
          user: msg.user,
          token: msg.token,
          cardDbVersion: msg.cardDbVersion,
          serverVersion: msg.serverVersion,
          authError: null,
          limitNotice: null,
          takenOver: false,
          resumeGames: msg.activeGames ?? [],
          hasRecoveryCode: !!msg.hasRecoveryCode,
          ...(msg.recoveryCode ? { recoveryCode: msg.recoveryCode } : {}),
        });
        pacer.flush();
        useGames.getState().reconcile((msg.activeGames ?? []).map((g) => g.gameId), (msg.activeGames ?? []).filter((g) => g.restoring).map((g) => g.gameId));
        const lobby = useLobby.getState();
        useLobby.setState({ queue: { ...lobby.queue, queued: !!msg.queued } });
        break;
      }
      case 'error':
        if (msg.rid == null) {
          if (msg.code === 'stale') break; // a fresh view follows
          if ((msg.code as string) === 'replaced' || (msg.code === 'auth' && /another (location|tab|window)/i.test(msg.message))) {
            useSession.setState({ takenOver: true }); // the close (4001) follows; do not toast or auto-reconnect
            break;
          }
          if (msg.code === 'rate_limited' && /address|guest sessions/i.test(msg.message)) {
            // one non-stacking banner (with the reconnect countdown) instead of a toast per retry
            useSession.setState({ limitNotice: { message: msg.message, at: Date.now(), retryAfterMs: msg.retryAfterMs } });
            break;
          }
          toast(msg.message, 'error');
        }
        if (msg.code === 'auth') useSession.setState({ authError: msg.message });
        break;
      case 'lobby':
        useLobby.setState({ online: msg.online, users: msg.users, tables: msg.tables, games: msg.games });
        break;
      case 'chat':
        addChat(msg.room, { from: msg.from, text: msg.text, ts: msg.ts, system: msg.system });
        break;
      case 'pm': {
        const me = useSession.getState().user?.name ?? '';
        addPm({ from: msg.from, to: msg.to, text: msg.text, ts: msg.ts }, me);
        break;
      }
      case 'table':
        useLobby.setState({ myTable: msg.table });
        break;
      case 'recoveryCode':
        useSession.setState({ hasRecoveryCode: true, recoveryCode: msg.code });
        break;
      case 'tableClosed': {
        const my = useLobby.getState().myTable;
        if (my && my.id === msg.tableId) useLobby.setState({ myTable: null });
        if (!msg.silent) toast(`Table closed: ${msg.reason}`);
        break;
      }
      case 'queueStatus':
        useLobby.setState({ queue: { queued: msg.queued, format: msg.format, podSize: msg.podSize, waiting: msg.waiting, since: msg.since, randomDecks: msg.randomDecks } });
        break;
      case 'challengeIn':
        useLobby.setState({ challengesIn: [...useLobby.getState().challengesIn.filter((c) => c.challengeId !== msg.challengeId), { challengeId: msg.challengeId, from: msg.from, format: msg.format }] });
        break;
      case 'challengeOut': {
        const st = useLobby.getState();
        const rest = st.challengesOut.filter((c) => c.challengeId !== msg.challengeId);
        useLobby.setState({
          challengesOut: msg.status === 'pending' ? [...rest, { challengeId: msg.challengeId, to: msg.to, status: msg.status }] : rest,
          challengesIn: st.challengesIn.filter((c) => c.challengeId !== msg.challengeId),
        });
        if (msg.status === 'declined') toast(`${msg.to} declined your challenge`);
        if (msg.status === 'expired') toast(`Challenge to ${msg.to} expired`);
        break;
      }
      case 'gameStart':
        useGames.getState().markStart(msg.gameId, msg.spectating);
        useLobby.setState({ myTable: null });
        break;
      case 'gameRestoring':
        useGames.getState().markRestoring(msg.gameId);
        break;
      case 'gameResumed':
        // an undo request from before the restart is gone; after lost moves the log is taken from the server again
        useGames.getState().applyUndo(msg.gameId, null, msg.rewound);
        toast(msg.text, 'info');
        break;
      case 'gameView': {
        pacer.push(msg.gameId, msg.view, msg.clock);
        if (msg.view.you && !this.stopsSent.has(msg.gameId)) {
          this.stopsSent.add(msg.gameId);
          this.sendGame(msg.gameId, { type: 'setStops', stops: useSettings.getState().stops }, msg.view.version);
        }
        break;
      }
      case 'clock':
        useGames.getState().applyClock(msg.gameId, msg.clock);
        break;
      case 'undo': {
        useGames.getState().applyUndo(msg.gameId, msg.state, msg.outcome === 'done');
        const me = useSession.getState().user?.name;
        const text =
          msg.outcome === 'done' ? (msg.who === me ? 'Your last action was undone.' : `${msg.who} took back their last action.`)
          : msg.outcome === 'denied' ? `${msg.who === me ? 'You' : msg.who} declined the undo request.`
          : msg.outcome === 'expired' ? 'The undo request ran out of time.'
          : msg.outcome === 'cancelled' ? 'The undo request was withdrawn.'
          : null;
        if (text) useToasts.getState().push(text, 'info');
        break;
      }
      case 'gameOver':
        pacer.flush(msg.gameId);
        useGames.getState().applyOver(msg.gameId, msg.result, msg.ratingChanges);
        keepRating(msg.gameId, msg.ratingChanges);
        break;
      case 'replay': {
        const key = replayKey(msg.gameId, msg.hideHands);
        const cur = msg.chunk > 0 ? useReplays.getState().replays[key] : undefined;
        if (msg.chunk !== (cur?.chunks ?? 0)) break; // the rest of a replay that is no longer kept
        putReplay(key, {
          frames: [...(cur?.frames ?? []), ...unpackSteps(cur?.frames.at(-1) ?? null, msg.steps)],
          steps: [...(cur?.steps ?? []), ...msg.steps],
          chunks: msg.chunk + 1,
          total: msg.totalChunks,
          result: msg.result,
          notes: msg.notes,
        });
        break;
      }
      default:
        break;
    }
  }

  /** Send a GameInput for a game at the given view version. */
  sendGame(gameId: string, input: GameInput, version: number): boolean {
    return this.send({ t: 'game', gameId, input, version });
  }

  forgetStops(gameId: string): void {
    this.stopsSent.delete(gameId);
  }

}

export const conn = new Connection();

/** Send input for a game using its latest known view version. */
export function sendGameInput(gameId: string, input: GameInput): boolean {
  const g = useGames.getState().games[gameId];
  if (!g?.view) return false;
  return conn.sendGame(gameId, input, g.view.version);
}
