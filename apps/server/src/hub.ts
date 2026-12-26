// The hub owns every connection and all lobby state: sessions, chat, tables, queue, challenges, rooms.
import type { IncomingMessage } from 'node:http';
import type { WebSocket } from 'ws';
import {
  BOT_LEVELS, FORMATS, GAME_VARIANTS, preconToDeck, LADDER_KINDS, REPORT_NOTE_MAX, ladderKind, rankOf, type BotLevel, type GameVariant, type ClientMsg, type DeckList, type FormatId, type GameInput, type GameSummary,
  type ServerMsg, type TableSummary, type UserInfo, type FinishedGame, type GameView, type PreconDeck, type RankId, type ReplayNotes, type ReplayStep, packStep,
} from '@commandery/shared';
import type { Config } from './config.js';
import type { Db, LiveGameRow, StoredSeat } from './db.js';
import type { CardStore } from './cards/store.js';
import type { EngineAdapter } from './engine/adapter.js';
import { applyRecorded } from './engine/adapter.js';
import { GameRoom, replayConfigFor, replayable, type RoomDeps, type RoomSeat } from './gameRoom.js';
import { RESTARTED, planResume, rebuild, type LiveState, type ResumePlan } from './journal.js';
import { buildReport, gzip } from './reports.js';
import { currentSeason, getLadder, seasonsOf, standings } from './ladder.js';
import { MetaService, periodRange } from './meta.js';
import { profileGames } from './profile.js';
import { checkName, checkPassword, hashPassword, hashRecoveryCode, hashToken, isReservedName, newRecoveryCode, newToken, verifyPassword } from './auth.js';
import { syncSaves } from './saves.js';
import { clientIp } from './ip.js';
import { KeyedLimiter, SlidingWindow, Throttle, TokenBucket, cleanText, errMsg, pick, randHex, shuffle, type Logger } from './util.js';
import type { RecordedInput } from './engine/types.js';

type Bracket = 1 | 2 | 3 | 4 | 5 | null;
type LobbyUserStatus = 'idle' | 'playing' | 'queued';
type ErrCode = Extract<ServerMsg, { t: 'error' }>['code'];

interface QueueEntry { userId: string; format: FormatId; podSize: number; bracket: Bracket; deck: DeckList; since: number; /** Random battle: matched only with others who asked for it. */ randomDecks?: boolean }
interface TableSeat { id: string; name: string; ready: boolean; bot: boolean; /** bots only */ level?: BotLevel; deck: DeckList; preconId?: string }
interface Table {
  id: string; format: FormatId; title: string; host: string; maxPlayers: number; bracket: Bracket; rated: boolean;
  passwordHash: string | null; seats: TableSeat[]; status: 'open' | 'playing'; gameId?: string; lastGameId?: string;
  rematch: boolean; createdAt: number;
  /** Code in the table's invite link; joining with it skips the password. */
  invite: string;
  /** Invite-only: not listed in Open Tables. */
  unlisted?: boolean;
  /** Bots-only practice table: never listed to others, dissolved when its game ends. */
  practice?: boolean;
  /** Planechase / Archenemy (casual only; the host is the archenemy). */
  variant?: GameVariant;
  /** Random battle (casual only): nobody holds a deck until the game starts and every game deals new ready-made ones. */
  randomDecks?: boolean;
}
/** The deck of a seat at a random table before the deal. */
const undealt = (format: FormatId): DeckList => ({ name: 'Random deck', format, commanders: [], cards: [] });
interface Challenge { id: string; from: string; to: string; format: FormatId; deck: DeckList; timer: NodeJS.Timeout }

/** A game from before a restart that is not back yet. */
interface Restoring { row: LiveGameRow; plan: ResumePlan; live: LiveState; seats: StoredSeat[]; private: boolean; table?: Table }
const COMING_BACK = 'The server restarted and is bringing this game back. One moment.';

interface UserState {
  id: string; name: string; registered: boolean; client: Client | null;
  tableId?: string; queue?: QueueEntry; chat: SlidingWindow; grace?: NodeJS.Timeout;
}

export class Client {
  user: UserState | null = null;
  token: string | null = null;
  alive = true;
  chain: Promise<void> = Promise.resolve();
  helloTimer?: NodeJS.Timeout;
  closed = false;
  bucket: TokenBucket;
  violations = 0;
  lastReplayAt = 0;
  constructor(readonly ws: WebSocket, readonly ip: string, cfg: Config) {
    this.bucket = new TokenBucket(cfg.wsBurst, cfg.wsPerSec);
  }
  send(msg: ServerMsg): void {
    if (this.closed || this.ws.readyState !== 1) return;
    if (this.ws.bufferedAmount > 8 * 1024 * 1024) { this.ws.terminate(); return; }
    this.ws.send(JSON.stringify(msg));
  }
  close(code: number, reason: string): void {
    this.closed = true;
    try { this.ws.close(code, reason); } catch { /* ignore */ }
    setTimeout(() => { try { this.ws.terminate(); } catch { /* ignore */ } }, 2000).unref?.();
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const idRe = /^[A-Za-z0-9_-]{1,40}$/;

export interface HubDeps { cfg: Config; db: Db; store: CardStore; adapter: EngineAdapter; log: Logger }

export class Hub {
  readonly cfg: Config;
  readonly db: Db;
  readonly store: CardStore;
  readonly adapter: EngineAdapter;
  readonly log: Logger;
  readonly meta: MetaService;
  private clients = new Set<Client>();
  private users = new Map<string, UserState>();
  private tables = new Map<string, Table>();
  private rooms = new Map<string, GameRoom>();
  /** Running games of the previous process, on their way back. */
  private restoring = new Map<string, Restoring>();
  /** Settles once they are all back. */
  readonly restored: Promise<void>;
  private queue: QueueEntry[] = [];
  private challenges = new Map<string, Challenge>();
  private loginFails = new Map<string, { n: number; until: number }>(); // key: name|ip
  private authBudget: KeyedLimiter;   // scrypt-costing operations per IP
  private guestBudget: KeyedLimiter;  // new guest sessions per IP
  private syncsPerUser = new KeyedLimiter(240, 60_000);
  private reportsPerUser: KeyedLimiter;
  private reportsPerIp: KeyedLimiter;
  private replaysRunning = 0;
  private cleanupTimer: NodeJS.Timeout;
  private lobbyChatLog: { room: 'lobby'; from: string; text: string; ts: number }[] = [];
  private lobbyThrottle: Throttle;
  private heartbeat: NodeJS.Timeout;
  private queueTimer: NodeJS.Timeout;
  private connsPerIp = new Map<string, number>();
  private shuttingDown = false;

  constructor(d: HubDeps) {
    this.cfg = d.cfg; this.db = d.db; this.store = d.store; this.adapter = d.adapter; this.log = d.log;
    this.meta = new MetaService(d.db, d.store, d.cfg.metaCacheMs);
    this.lobbyThrottle = new Throttle(() => this.broadcastLobby(), d.cfg.lobbyThrottleMs);
    this.heartbeat = setInterval(() => this.beat(), d.cfg.heartbeatMs);
    this.queueTimer = setInterval(() => this.queueTick(), d.cfg.queueTickMs);
    this.authBudget = new KeyedLimiter(d.cfg.authPerIpPerMin, 60_000);
    this.guestBudget = new KeyedLimiter(d.cfg.guestsPerIpPerHour, 3600_000);
    this.reportsPerUser = new KeyedLimiter(d.cfg.reportsPerUserPerHour, 3600_000);
    this.reportsPerIp = new KeyedLimiter(d.cfg.reportsPerIpPerHour, 3600_000);
    this.cleanupTimer = setInterval(() => this.runCleanup(), d.cfg.cleanupEveryMs);
    this.cleanupTimer.unref?.();
    this.heartbeat.unref?.();
    this.queueTimer.unref?.();
    const orphans = d.db.abortOrphans();
    if (orphans) d.log.warn(`marked ${orphans} unfinished game(s) from a previous run as aborted`);
    this.findRunningGames();
    this.runCleanup();
    this.restored = this.restoreGames();
  }

  // ==================================================== after a restart ======
  /** Before anybody can connect: which games come back, with their players and tables. */
  private findRunningGames(): void {
    for (const row of this.db.liveGames()) {
      try {
        const game = this.db.game(row.game_id)!;
        const live = JSON.parse(row.state) as LiveState;
        const plan = planResume(row, this.db.liveInputs(row.game_id), Date.now(), this.cfg.resumeMaxAgeMs);
        if (game.engine !== this.adapter.name) plan.end = RESTARTED;
        if (plan.end) { this.giveUp(row.game_id, plan, live, plan.end); continue; }
        const seats = JSON.parse(game.seats) as StoredSeat[];
        const r: Restoring = { row, plan, live, seats, private: !!game.private };
        const here = seats.filter((s) => !s.bot && !live.left.includes(s.id)).map((s) => s.id);
        for (const id of here) { const u = this.db.userById(id); if (u) this.stateFor(u); }
        if (row.tbl) {
          const t = JSON.parse(row.tbl) as Table;
          t.seats = t.seats.filter((s) => s.bot || (here.includes(s.id) && this.users.has(s.id)));
          const humans = t.seats.filter((s) => !s.bot);
          if (humans.length) {
            if (!humans.some((s) => s.id === t.host)) t.host = humans[0]!.id;
            for (const s of humans) this.users.get(s.id)!.tableId = t.id;
            this.tables.set(t.id, t);
            r.table = t;
          }
        }
        this.restoring.set(row.game_id, r);
      } catch (e) {
        this.log.error(`game ${row.game_id} cannot be brought back: ${errMsg(e)}`);
        this.db.abortLive(row.game_id, '[]', RESTARTED, 0);
      }
    }
  }

  private giveUp(id: string, plan: ResumePlan, live: LiveState, reason: string): void {
    this.log.warn(`game ${id} ends with the restart: ${reason}`);
    const inputs = [...plan.inputs.map((r) => r.input), ...(plan.crashed ? [JSON.stringify(plan.crashed)] : [])];
    this.db.abortLive(id, `[${inputs.join(',')}]`, reason, live.turn);
  }

  /** One after the other, short games first, while the server already answers. */
  private async restoreGames(): Promise<void> {
    await new Promise((r) => setImmediate(r));
    const byLength = [...this.restoring].sort((a, b) => a[1].plan.inputs.length - b[1].plan.inputs.length);
    for (const [id, r] of byLength) {
      if (this.shuttingDown) return;
      const t0 = Date.now();
      let room: GameRoom | null = null;
      try {
        this.db.liveResume(id, JSON.stringify({ kind: 'rebuild' }), r.plan.strikes, r.row.resumes + 1);
        const row = this.db.game(id)!;
        const config = replayConfigFor(this.adapter, row);
        const back = await rebuild(this.adapter, config, r.plan.inputs, () => this.shuttingDown);
        if (!back) return;
        if (back.cut === 0) throw new Error('this version plays it differently from the start');
        room = GameRoom.resume(this.roomDeps(), row, config, r.live, r.plan, back);
        this.log.info(`game ${id} is back after a restart: ${r.plan.inputs.length} inputs in ${Date.now() - t0} ms${r.plan.tookBack ? ', latest move taken back' : ''}${back.cut !== null ? `, cut at input ${back.cut}` : ''}`);
      } catch (e) {
        this.log.error(`game ${id} could not be brought back: ${errMsg(e)}`);
      }
      this.restoring.delete(id);
      if (room) {
        this.rooms.set(id, room);
        room.start();
      } else this.notRestored(id, r);
      this.lobbyDirty();
    }
  }

  private notRestored(id: string, r: Restoring): void {
    this.giveUp(id, r.plan, r.live, RESTARTED);
    const result = { winner: null, placements: [r.seats.map((s) => s.id)], turns: r.live.turn, abandoned: true, reason: RESTARTED };
    for (const s of r.seats) if (!s.bot && !r.live.left.includes(s.id)) this.sendUser(s.id, { t: 'gameOver', gameId: id, result, ratingChanges: {} });
    if (r.table) this.dissolveTable(r.table, 'The game could not be brought back after the restart.', true);
    for (const s of r.seats) { const u = this.users.get(s.id); if (u) this.maybePrune(u); }
  }

  /** Is this player in a game that is still being brought back? */
  private isComingBack(userId: string): boolean {
    for (const r of this.restoring.values()) if (!r.live.left.includes(userId) && r.seats.some((s) => s.id === userId)) return true;
    return false;
  }

  /** Drop expired sessions and stale guest users (no games, unseen for cfg.guestRetentionMs). */
  runCleanup(): { sessions: number; guests: number } {
    try {
      const r = this.db.cleanup(Date.now(), this.cfg.guestRetentionMs, this.users.keys());
      if (r.sessions || r.guests) this.log.info(`cleanup: removed ${r.sessions} expired session(s), ${r.guests} stale guest(s)`);
      this.authBudget.sweep(); this.guestBudget.sweep(); this.syncsPerUser.sweep(); this.reportsPerUser.sweep(); this.reportsPerIp.sweep();
      this.db.deleteCardReportsBefore(Date.now() - this.cfg.reportsRetentionMs);
      for (const [k, f] of this.loginFails) if (f.until <= Date.now()) this.loginFails.delete(k);
      return r;
    } catch (e) {
      this.log.error('cleanup failed', errMsg(e));
      return { sessions: 0, guests: 0 };
    }
  }

  // ====================================================== connections ======
  /** Returns false when the connection should be refused (too many per IP). */
  canAccept(ip: string): boolean {
    return (this.connsPerIp.get(ip) ?? 0) < this.cfg.maxConnsPerIp && !this.shuttingDown;
  }

  attach(ws: WebSocket, req: IncomingMessage): void {
    const ip = clientIp(req, this.cfg);
    const c = new Client(ws, ip, this.cfg);
    this.clients.add(c);
    this.connsPerIp.set(ip, (this.connsPerIp.get(ip) ?? 0) + 1);
    c.helloTimer = setTimeout(() => { if (!c.user) c.close(4008, 'hello timeout'); }, this.cfg.helloTimeoutMs);
    ws.on('pong', () => { c.alive = true; });
    ws.on('message', (data, isBinary) => this.onFrame(c, data, isBinary));
    ws.on('close', () => this.onClose(c));
    ws.on('error', () => { /* close follows */ });
  }

  private onFrame(c: Client, data: unknown, isBinary: boolean): void {
    c.alive = true;
    if (isBinary) { this.err(c, undefined, 'invalid', 'Binary frames are not supported.'); return; }
    if (!c.bucket.take()) {
      if (++c.violations > 200) { c.close(4429, 'rate limit'); return; }
      this.err(c, undefined, 'rate_limited', 'You are sending messages too fast.');
      return;
    }
    let msg: unknown;
    try { msg = JSON.parse(String(data)); } catch { this.err(c, undefined, 'invalid', 'Malformed JSON.'); return; }
    if (!isObj(msg) || typeof msg.t !== 'string') { this.err(c, undefined, 'invalid', 'Malformed message.'); return; }
    const m = msg as unknown as ClientMsg;
    if (m.rid !== undefined && !isInt(m.rid)) { this.err(c, undefined, 'invalid', 'rid must be an integer.'); return; }
    c.chain = c.chain.then(() => this.dispatch(c, m)).catch((e) => {
      this.log.error('handler error', errMsg(e));
      this.err(c, m, 'internal', 'Internal error.');
    });
  }

  private onClose(c: Client): void {
    c.closed = true;
    this.clients.delete(c);
    clearTimeout(c.helloTimer);
    const n = (this.connsPerIp.get(c.ip) ?? 1) - 1;
    if (n <= 0) this.connsPerIp.delete(c.ip); else this.connsPerIp.set(c.ip, n);
    const u = c.user;
    if (!u || u.client !== c) return;
    u.client = null;
    this.removeFromQueue(u.id);
    this.cancelChallengesOf(u.id);
    for (const r of this.rooms.values()) r.setConnected(u.id, false);
    u.grace = setTimeout(() => this.graceExpired(u), this.cfg.tableDisconnectMs);
    u.grace.unref?.();
    this.lobbyDirty();
  }

  private graceExpired(u: UserState): void {
    if (u.client) return;
    for (const r of this.rooms.values()) r.removeSpectator(u.id);
    const t = u.tableId ? this.tables.get(u.tableId) : undefined;
    if (t && t.status === 'open') this.removeFromTable(t, u.id, 'disconnected');
    this.maybePrune(u);
    this.lobbyDirty();
  }

  private maybePrune(u: UserState): void {
    if (u.client || u.tableId || u.queue || this.isComingBack(u.id)) return;
    for (const r of this.rooms.values()) if (r.state === 'running' && r.isPlaying(u.id)) return;
    this.users.delete(u.id);
  }

  private beat(): void {
    for (const c of this.clients) {
      if (!c.alive) { c.ws.terminate(); continue; }
      c.alive = false;
      try { c.ws.ping(); } catch { /* ignore */ }
    }
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    clearInterval(this.heartbeat);
    clearInterval(this.queueTimer);
    clearInterval(this.cleanupTimer);
    this.lobbyThrottle.stop();
    for (const r of this.rooms.values()) r.shutdown();
    for (const id of this.restoring.keys()) this.db.liveBusy(id, null);
    for (const ch of this.challenges.values()) clearTimeout(ch.timer);
    for (const u of this.users.values()) if (u.grace) clearTimeout(u.grace);
    for (const c of this.clients) c.close(1001, 'server shutting down');
    await new Promise((r) => setTimeout(r, 50));
    for (const c of this.clients) { try { c.ws.terminate(); } catch { /* ignore */ } }
  }

  /** `games` counts those still being brought back after a restart (`restoring`) too. */
  stats(): { online: number; games: number; restoring: number; tables: number; queued: number } {
    return {
      online: [...this.users.values()].filter((u) => u.client).length,
      games: [...this.rooms.values()].filter((r) => r.state === 'running').length + this.restoring.size,
      restoring: this.restoring.size,
      tables: this.tables.size, queued: this.queue.length,
    };
  }

  // ========================================================== replies ======
  private reply(c: Client, m: ClientMsg | undefined, msg: ServerMsg): void {
    c.send(m?.rid !== undefined ? ({ ...msg, rid: m.rid } as ServerMsg) : msg);
  }
  private ok(c: Client, m: ClientMsg): void { this.reply(c, m, { t: 'ok' }); }
  private err(c: Client, m: ClientMsg | undefined, code: ErrCode, message: string, retryAfterMs?: number): void {
    this.reply(c, m, retryAfterMs !== undefined && retryAfterMs > 0 ? { t: 'error', code, message, retryAfterMs: Math.ceil(retryAfterMs) } : { t: 'error', code, message });
  }
  /** "try again in 12 minutes" style wording for a wait. */
  private static waitText(ms: number): string {
    const s = Math.ceil(ms / 1000);
    if (s < 90) return `${s} second${s === 1 ? '' : 's'}`;
    const mi = Math.ceil(s / 60);
    return `${mi} minute${mi === 1 ? '' : 's'}`;
  }
  private guestLimited(c: Client, m: ClientMsg): void {
    const ms = this.guestBudget.retryAfterMs(c.ip);
    this.err(c, m, 'rate_limited', `Too many new guest sessions from your address (the limit is ${this.cfg.guestsPerIpPerHour} per hour). Try again in ${Hub.waitText(ms)}, or reuse your existing session.`, ms);
  }
  private sendUser(userId: string, msg: ServerMsg, rid?: { c: Client; m: ClientMsg }): void {
    const u = this.users.get(userId);
    const cl = u?.client;
    if (!cl) return;
    if (rid && rid.c === cl) this.reply(cl, rid.m, msg);
    else cl.send(msg);
  }

  // ======================================================== dispatch =======
  private async dispatch(c: Client, m: ClientMsg): Promise<void> {
    if (c.closed) return;
    if (m.t === 'hello') return this.onHello(c, m);
    if (m.t === 'ping') return this.reply(c, m, { t: 'pong' });
    const u = c.user;
    if (!u || u.client !== c) return this.err(c, m, 'auth', 'Send "hello" first.');
    switch (m.t) {
      case 'register': return this.onRegister(c, u, m);
      case 'login': return this.onLogin(c, u, m);
      case 'logout': return this.onLogout(c, u, m);
      case 'recover': return this.onRecover(c, u, m);
      case 'changePassword': return this.onChangePassword(c, u, m);
      case 'newRecoveryCode': return this.onNewRecoveryCode(c, u, m);
      case 'deleteAccount': return this.onDeleteAccount(c, u, m);
      case 'sync': return this.onSync(c, u, m);
      case 'chat': return this.onChat(c, u, m);
      case 'pm': return this.onPm(c, u, m);
      case 'validateDeck': {
        const d = this.sanitizeDeck(m.deck);
        if (typeof d === 'string') return this.err(c, m, 'invalid', d);
        return this.reply(c, m, { t: 'deckValidation', result: this.adapter.validateDeck(d) });
      }
      case 'createTable': return this.onCreateTable(c, u, m);
      case 'joinTable': return this.onJoinTable(c, u, m);
      case 'peekTable': return this.onPeekTable(c, u, m);
      case 'newInvite': return this.onNewInvite(c, u, m);
      case 'setDeck': return this.onSetDeck(c, u, m);
      case 'ready': return this.onReady(c, u, m);
      case 'leaveTable': return this.onLeaveTable(c, u, m);
      case 'kick': return this.onKick(c, u, m);
      case 'addBot': return this.onAddBot(c, u, m);
      case 'setBotLevel': return this.onSetBotLevel(c, u, m);
      case 'startTable': return this.onStartTable(c, u, m);
      case 'queue': return this.onQueue(c, u, m);
      case 'unqueue': this.removeFromQueue(u.id); this.reply(c, m, { t: 'queueStatus', queued: false }); return this.lobbyDirty();
      case 'challenge': return this.onChallenge(c, u, m);
      case 'challengeReply': return this.onChallengeReply(c, u, m);
      case 'cancelChallenge': return this.onCancelChallenge(c, u, m);
      case 'rematch': return this.onRematch(c, u, m);
      case 'game': return this.onGame(c, u, m);
      case 'undo': {
        if (typeof m.gameId !== 'string' || !['request', 'allow', 'deny', 'cancel'].includes(m.action as string)) return this.err(c, m, 'invalid', 'Malformed undo message.');
        const room = this.rooms.get(m.gameId);
        if (!room) return this.err(c, m, 'not_found', this.restoring.has(m.gameId) ? COMING_BACK : 'No such game.');
        const r = room.undoAction(u.id, m.action);
        return r.ok ? this.ok(c, m) : this.err(c, m, r.code, r.message);
      }
      case 'spectate': return this.onSpectate(c, u, m);
      case 'unspectate': {
        if (typeof m.gameId !== 'string') return this.err(c, m, 'invalid', 'gameId required.');
        this.rooms.get(m.gameId)?.removeSpectator(u.id);
        return this.ok(c, m);
      }
      case 'getReplay': return this.onGetReplay(c, u, m);
      case 'myGames': return this.onMyGames(c, u, m);
      case 'getGameDecks': return this.onGetGameDecks(c, u, m);
      case 'reportCard': return this.onReportCard(c, u, m);
      case 'getLadder': {
        if (!(m.format in FORMATS)) return this.err(c, m, 'invalid', 'Unknown format.');
        const kind = m.kind ?? 'pod';
        if (!LADDER_KINDS.includes(kind)) return this.err(c, m, 'invalid', 'kind must be "pod" or "duel".');
        const current = currentSeason();
        const season = m.season ?? current;
        if (!isInt(season) || season < 1 || season > current) return this.err(c, m, 'invalid', 'No such season.');
        return this.reply(c, m, { t: 'ladder', format: m.format, kind, season, current, rows: getLadder(this.db, m.format, kind, season) });
      }
      case 'getMeta': return this.onGetMeta(c, m);
      case 'getUser': return this.onGetUser(c, u, m);
      default: return this.err(c, m, 'invalid', `Unknown message type.`);
    }
  }

  // ========================================================= sessions ======
  private userInfo(u: Pick<UserState, 'id' | 'name' | 'registered'>): UserInfo {
    const ratings: UserInfo['ratings'] = {};
    for (const [format, kinds] of Object.entries(standings(this.db, u.id))) {
      if (format in FORMATS) ratings[format as FormatId] = Object.fromEntries(Object.entries(kinds).map(([k, s]) => [k, { ...s, rating: Math.round(s.rating) }]));
    }
    return { id: u.id, name: u.name, registered: u.registered, ratings };
  }

  private stateFor(row: { id: string; name: string; registered: number }): UserState {
    let u = this.users.get(row.id);
    if (!u) {
      u = { id: row.id, name: row.name, registered: !!row.registered, client: null, chat: new SlidingWindow(5, 5000) };
      this.users.set(row.id, u);
    }
    u.name = row.name;
    u.registered = !!row.registered;
    return u;
  }

  /** A name is taken if a registered user owns it, or someone else currently holds it. */
  private nameTaken(name: string, exceptId?: string): boolean {
    const lower = name.toLowerCase();
    const reg = this.db.registeredByName(name);
    if (reg && reg.id !== exceptId) return true;
    for (const u of this.users.values()) if (u.id !== exceptId && u.name.toLowerCase() === lower) return true;
    return false;
  }

  private releaseIdleGuestName(name: string): void {
    const lower = name.toLowerCase();
    for (const u of this.users.values()) {
      if (u.registered || u.client || u.tableId || u.queue || u.name.toLowerCase() !== lower) continue;
      let busy = this.isComingBack(u.id);
      for (const r of this.rooms.values()) if (r.state === 'running' && (r.isPlaying(u.id) || r.spectators.has(u.id))) busy = true;
      if (!busy) { clearTimeout(u.grace); this.users.delete(u.id); }
    }
  }

  private guestName(): string {
    for (let i = 0; i < 50; i++) {
      const n = `Guest${1000 + Math.floor(Math.random() * 9000)}`;
      if (!this.nameTaken(n)) return n;
    }
    return `Guest${randHex(4)}`.slice(0, 18);
  }

  private async onHello(c: Client, m: Extract<ClientMsg, { t: 'hello' }>): Promise<void> {
    if (c.user) return this.sendWelcome(c, m, c.token!);
    let user: UserState | null = null;
    let token = '';
    if (typeof m.token === 'string' && m.token.length > 0 && m.token.length <= 200) {
      const h = hashToken(m.token);
      const s = this.db.sessionUser(h);
      if (s && s.expires_at > Date.now()) {
        const row = this.db.userById(s.user_id);
        if (row) {
          user = this.stateFor(row);
          token = m.token;
          if (s.expires_at - Date.now() < this.cfg.sessionTtlMs / 2) this.db.extendSession(h, Date.now() + this.cfg.sessionTtlMs);
        }
      }
    }
    if (!user) {
      if (!this.guestBudget.hit(c.ip)) {
        this.guestLimited(c, m);
        c.close(4429, 'rate limit');
        return;
      }
      let name = this.guestName();
      if (typeof m.name === 'string') {
        const want = m.name.trim();
        if (!checkName(want) && !isReservedName(want)) {
          // A returning guest whose session is gone (expired / cleaned up) asks for their old name back: if it is only held by
          // their own idle, offline guest state, release it instead of handing out "Guest1234" again.
          this.releaseIdleGuestName(want);
          if (!this.nameTaken(want)) name = want;
        }
      }
      const id = `u_${randHex(8)}`;
      this.db.insertUser({ id, name, registered: false });
      token = newToken();
      this.db.insertSession(hashToken(token), id, Date.now() + this.cfg.sessionTtlMs);
      user = this.stateFor({ id, name, registered: 0 });
    }
    this.bind(c, user, token);
    this.db.touchUser(user.id);
    this.sendWelcome(c, m, token);
  }

  private bind(c: Client, u: UserState, token: string): void {
    const old = u.client;
    if (old && old !== c) {
      old.send({ t: 'error', code: 'replaced', message: 'This session was opened in another tab or window. Use that one, or reload this page to take the session back.' });
      old.user = null;
      old.close(4001, 'replaced');
    }
    clearTimeout(u.grace);
    u.client = c;
    c.user = u;
    c.token = token;
    clearTimeout(c.helloTimer);
    for (const r of this.rooms.values()) r.setConnected(u.id, true);
  }

  private activeGamesOf(u: UserState): { gameId: string; spectating: boolean; restoring?: boolean }[] {
    const out: { gameId: string; spectating: boolean; restoring?: boolean }[] = [];
    for (const [id, r] of this.restoring) if (!r.live.left.includes(u.id) && r.seats.some((s) => s.id === u.id)) out.push({ gameId: id, spectating: false, restoring: true });
    for (const r of this.rooms.values()) {
      if (r.state !== 'running') continue;
      const seat = r.seatOf(u.id);
      if (seat) { if (r.isPlaying(u.id)) out.push({ gameId: r.id, spectating: false }); else if (!r.left.has(seat.id)) out.push({ gameId: r.id, spectating: true }); }
      else if (r.spectators.has(u.id)) out.push({ gameId: r.id, spectating: true });
    }
    return out;
  }

  private sendWelcome(c: Client, m: ClientMsg, token: string, recoveryCode?: string): void {
    const u = c.user!;
    const activeGames = this.activeGamesOf(u);
    this.reply(c, m, {
      t: 'welcome', user: this.userInfo(u), token, serverVersion: this.cfg.serverVersion, cardDbVersion: this.store.version,
      activeGames, activeTableId: u.tableId, queued: u.queue ? true : undefined,
      ...(u.registered ? { hasRecoveryCode: !!this.db.userById(u.id)?.recovery } : {}), recoveryCode,
    });
    // Resume state.
    const t = u.tableId ? this.tables.get(u.tableId) : undefined;
    if (t) c.send({ t: 'table', table: this.tableSummary(t, true) });
    if (u.queue) c.send(this.queueStatusMsg(u.queue));
    for (const g of activeGames) this.rooms.get(g.gameId)?.sendView(u.id);
    c.send(this.lobbyMsg());
    for (const l of this.lobbyChatLog.slice(-30)) c.send({ t: 'chat', room: 'lobby', from: l.from, text: l.text, ts: l.ts });
    this.lobbyDirty();
  }

  /** A player who conceded / was eliminated no longer blocks creating or joining tables: they are taken off their (running) table first. */
  private freeIfOut(u: UserState): void {
    if (!u.tableId) return;
    const t = this.tables.get(u.tableId);
    if (!t || t.status === 'open' || !t.gameId) return;
    const room = this.rooms.get(t.gameId);
    if (room && room.seatOf(u.id) && !room.isPlaying(u.id)) {
      room.leave(u.id);
      this.removeFromTable(t, u.id, 'left');
    }
  }

  private busyReason(u: UserState): string | null {
    this.freeIfOut(u);
    if (u.tableId) return 'Leave your current table first.';
    if (u.queue) return 'Leave the queue first.';
    if (this.isComingBack(u.id)) return COMING_BACK;
    for (const r of this.rooms.values()) if (r.state === 'running' && r.isPlaying(u.id)) return 'You are in a game.';
    return null;
  }

  private async onRegister(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'register' }>): Promise<void> {
    if (typeof m.name !== 'string' || typeof m.password !== 'string') return this.err(c, m, 'invalid', 'name and password required.');
    if (u.registered) return this.err(c, m, 'invalid', 'You are already registered.');
    const name = m.name.trim();
    const bad = checkName(name);
    if (bad) return this.err(c, m, 'invalid', bad);
    if (isReservedName(name)) return this.err(c, m, 'invalid', 'That name is reserved.');
    const badPw = checkPassword(m.password);
    if (badPw) return this.err(c, m, 'invalid', badPw);
    if (this.nameTaken(name, u.id)) return this.err(c, m, 'invalid', 'That name is taken.');
    const busy = this.busyReason(u);
    if (busy) return this.err(c, m, 'invalid', busy);
    if (!this.authBudget.hit(c.ip)) return this.err(c, m, 'rate_limited', 'Too many attempts from your address; try again in a minute.', this.authBudget.retryAfterMs(c.ip));
    const hash = await hashPassword(m.password);
    if (this.nameTaken(name, u.id)) return this.err(c, m, 'invalid', 'That name is taken.');
    const code = newRecoveryCode();
    this.db.registerUser(u.id, name, hash, hashRecoveryCode(code));
    u.name = name;
    u.registered = true;
    this.sendWelcome(c, m, c.token!, code);
  }

  /**
   * Every check of an account secret goes through here. Throttled per (name, client IP), so a victim's name can never be locked for
   * other IPs, plus a per-IP budget. Returns false after answering with an error.
   */
  private async checkSecret(c: Client, m: ClientMsg, name: string, verify: () => Promise<boolean> | boolean, wrong: string): Promise<boolean> {
    const key = `${name.toLowerCase()}|${c.ip}`;
    const f = this.loginFails.get(key);
    if (f && f.n >= this.cfg.loginMaxFails && f.until > Date.now()) { this.err(c, m, 'rate_limited', `Too many failed attempts. Try again in ${Hub.waitText(f.until - Date.now())}.`, f.until - Date.now()); return false; }
    if (!this.authBudget.hit(c.ip)) { this.err(c, m, 'rate_limited', 'Too many attempts from your address; try again in a minute.', this.authBudget.retryAfterMs(c.ip)); return false; }
    if (await verify()) {
      this.loginFails.delete(key);
      return true;
    }
    const cur = this.loginFails.get(key);
    this.loginFails.set(key, { n: (cur && cur.until > Date.now() ? cur.n : 0) + 1, until: Date.now() + 5 * 60_000 });
    if (this.loginFails.size > 5000) this.loginFails.clear();
    this.err(c, m, 'auth', wrong);
    return false;
  }

  private async onLogin(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'login' }>): Promise<void> {
    if (typeof m.name !== 'string' || typeof m.password !== 'string' || m.password.length > 200) return this.err(c, m, 'invalid', 'name and password required.');
    const name = m.name.trim();
    const row = this.db.registeredByName(name);
    // the account must still be there, with this password, once the slow check is done
    const verify = async () => (await verifyPassword(m.password, row?.pass ?? null)) && this.db.userById(row!.id)?.pass === row!.pass;
    if (!(await this.checkSecret(c, m, name, verify, 'Wrong name or password.')) || !row) return;
    if (row.id === u.id) return this.sendWelcome(c, m, c.token!);
    const busy = this.busyReason(u);
    if (busy) return this.err(c, m, 'invalid', busy);
    this.signIn(c, u, m, row);
  }

  /** Abandon the guest identity of this connection and go on as `row`. */
  private signIn(c: Client, u: UserState, m: ClientMsg, row: { id: string; name: string; registered: number }, recoveryCode?: string): void {
    this.dropIdentity(c, u);
    const target = this.stateFor(row);
    const token = newToken();
    this.db.insertSession(hashToken(token), target.id, Date.now() + this.cfg.sessionTtlMs);
    this.bind(c, target, token);
    this.db.touchUser(target.id);
    this.sendWelcome(c, m, token, recoveryCode);
  }

  // ======================================================== accounts =======
  private async onRecover(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'recover' }>): Promise<void> {
    if (typeof m.name !== 'string' || typeof m.code !== 'string' || m.code.length > 100) return this.err(c, m, 'invalid', 'name and code required.');
    if (u.registered) return this.err(c, m, 'invalid', 'Log out first.');
    const bad = checkPassword(m.password);
    if (bad) return this.err(c, m, 'invalid', bad);
    const busy = this.busyReason(u);
    if (busy) return this.err(c, m, 'invalid', busy);
    const name = m.name.trim();
    const row = this.db.registeredByName(name);
    const used = hashRecoveryCode(m.code);
    // Same answer whether the name, the code or both are wrong.
    const wrong = 'Wrong name or recovery code.';
    if (!(await this.checkSecret(c, m, name, () => !!row?.recovery && row.recovery === used, wrong)) || !row) return;
    const hash = await hashPassword(m.password);
    const code = newRecoveryCode();
    if (!this.db.recoverUser(row.id, used, hash, hashRecoveryCode(code))) return this.err(c, m, 'auth', wrong);
    this.db.deleteSessionsOf(row.id);
    this.signIn(c, u, m, row, code);
  }

  /** Checks the password of the signed-in player again. Returns the stored hash it matched, or null after answering with an error. */
  private async confirmPassword(c: Client, u: UserState, m: ClientMsg, password: unknown): Promise<string | null> {
    const pass = u.registered ? this.db.userById(u.id)?.pass : null;
    if (!pass) { this.err(c, m, 'invalid', 'Sign in first.'); return null; }
    if (typeof password !== 'string' || password.length > 200) { this.err(c, m, 'invalid', 'Password required.'); return null; }
    if (!(await this.checkSecret(c, m, u.name, () => verifyPassword(password, pass), 'Wrong password.'))) return null;
    if (c.user !== u || this.db.userById(u.id)?.pass !== pass) { this.err(c, m, 'auth', 'You were signed out.'); return null; }
    return pass;
  }

  private async onChangePassword(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'changePassword' }>): Promise<void> {
    const bad = checkPassword(m.password);
    if (bad) return this.err(c, m, 'invalid', bad);
    const old = await this.confirmPassword(c, u, m, m.current);
    if (!old) return;
    const hash = await hashPassword(m.password);
    if (c.user !== u || !this.db.setPassword(u.id, old, hash)) return this.err(c, m, 'auth', 'You were signed out.');
    this.db.deleteSessionsOf(u.id, hashToken(c.token!)); // other devices; an account has one live connection, this one
    this.ok(c, m);
  }

  private async onNewRecoveryCode(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'newRecoveryCode' }>): Promise<void> {
    if (!(await this.confirmPassword(c, u, m, m.password))) return;
    const code = newRecoveryCode();
    this.db.setRecovery(u.id, hashRecoveryCode(code));
    this.reply(c, m, { t: 'recoveryCode', code });
  }

  private async onDeleteAccount(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'deleteAccount' }>): Promise<void> {
    if (!(await this.confirmPassword(c, u, m, m.password))) return;
    if (!this.canLeave(c, u, m)) return;
    this.db.deleteUser(u.id, 'Deleted player');
    this.becomeGuest(c, u, m, 'account deleted');
  }

  private onSync(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'sync' }>): void {
    if (!u.registered) return this.err(c, m, 'auth', 'Sign in to save decks to an account.');
    if (!isInt(m.since) || m.since < 0 || !Array.isArray(m.changes) || m.changes.length > 200) return this.err(c, m, 'invalid', 'Malformed sync.');
    if (!this.syncsPerUser.hit(u.id)) return this.err(c, m, 'rate_limited', 'Saving too often; try again in a moment.', this.syncsPerUser.retryAfterMs(u.id));
    const now = Date.now();
    const r = syncSaves(this.db, u.id, m.since, m.changes, now);
    this.reply(c, m, { t: 'synced', rev: r.rev, now, items: r.items, ...(r.more ? { more: true } : {}), ...(r.rejected.length ? { rejected: r.rejected } : {}), ...(r.reset ? { reset: true } : {}) });
  }

  /** Detach connection from its current user (guest or logout), cleaning transient state. */
  private dropIdentity(c: Client, u: UserState): void {
    this.removeFromQueue(u.id);
    this.cancelChallengesOf(u.id);
    for (const r of this.rooms.values()) r.removeSpectator(u.id);
    u.client = null;
    c.user = null;
    c.token = null;
    this.maybePrune(u);
  }

  private async onLogout(c: Client, u: UserState, m: ClientMsg): Promise<void> {
    if (!this.canLeave(c, u, m)) return;
    if (c.token) this.db.deleteSession(hashToken(c.token));
    this.becomeGuest(c, u, m, 'logged out');
  }

  /** May this connection go back to being a new guest? Answers with an error when not. */
  private canLeave(c: Client, u: UserState, m: ClientMsg): boolean {
    this.freeIfOut(u); // conceded or knocked out: the others play on without them
    if (this.isComingBack(u.id)) { this.err(c, m, 'invalid', COMING_BACK); return false; }
    for (const r of this.rooms.values()) if (r.isPlaying(u.id)) { this.err(c, m, 'invalid', 'Finish or concede your game first.'); return false; }
    if (!this.guestBudget.hit(c.ip)) { this.guestLimited(c, m); return false; }
    return true;
  }

  private becomeGuest(c: Client, u: UserState, m: ClientMsg, reason: string): void {
    const t = u.tableId ? this.tables.get(u.tableId) : undefined;
    if (t) this.removeFromTable(t, u.id, reason);
    this.dropIdentity(c, u);
    const id = `u_${randHex(8)}`;
    const name = this.guestName();
    this.db.insertUser({ id, name, registered: false });
    const token = newToken();
    this.db.insertSession(hashToken(token), id, Date.now() + this.cfg.sessionTtlMs);
    const g = this.stateFor({ id, name, registered: 0 });
    this.bind(c, g, token);
    this.sendWelcome(c, m, token);
    this.lobbyDirty();
  }

  // ============================================================ decks ======
  /** Shape + size checks (200 lines, 120 chars). Returns the cleaned deck or an error string. */
  sanitizeDeck(raw: unknown, expectFormat?: FormatId): DeckList | string {
    if (!isObj(raw)) return 'Deck is required.';
    const format = raw.format;
    if (typeof format !== 'string' || !(format in FORMATS)) return 'Unknown deck format.';
    if (expectFormat && format !== expectFormat) return `This needs a ${FORMATS[expectFormat].name} deck.`;
    if (!Array.isArray(raw.commanders) || !Array.isArray(raw.cards)) return 'Malformed deck.';
    if (raw.commanders.length + raw.cards.length > 200) return 'Deck has too many lines (max 200).';
    if (raw.commanders.length > 4) return 'Too many commanders.';
    const commanders: string[] = [];
    for (const n of raw.commanders) {
      if (typeof n !== 'string' || n.length === 0 || n.length > 120) return 'Invalid commander name.';
      commanders.push(n.trim());
    }
    const cards: { name: string; count: number }[] = [];
    for (const e of raw.cards) {
      if (!isObj(e) || typeof e.name !== 'string' || e.name.length === 0 || e.name.length > 120) return 'Invalid card entry.';
      if (!isInt(e.count) || e.count < 1 || e.count > 999) return 'Invalid card count.';
      cards.push({ name: e.name.trim(), count: e.count });
    }
    const name = typeof raw.name === 'string' ? cleanText(raw.name).slice(0, 60) : 'Deck';
    return { name: name || 'Deck', format: format as FormatId, commanders, cards };
  }

  /** Sanitize + validate; returns the deck or sends an error and returns null. */
  private checkDeck(c: Client, m: ClientMsg, raw: unknown, format?: FormatId): DeckList | null {
    const d = this.sanitizeDeck(raw, format);
    if (typeof d === 'string') { this.err(c, m, 'invalid', d); return null; }
    const v = this.adapter.validateDeck(d);
    if (!v.ok) { this.err(c, m, 'invalid', `Deck is not valid: ${v.errors.slice(0, 3).join(' ')}${v.errors.length > 3 ? ` (+${v.errors.length - 3} more)` : ''}`); return null; }
    return d;
  }

  // ============================================================= chat ======
  private audience(u: UserState, room: string): string[] | string {
    if (room === 'lobby') return [...this.users.values()].filter((x) => x.client).map((x) => x.id);
    const [kind, id] = room.split(':', 2);
    if (!id || !idRe.test(id)) return 'Unknown room.';
    if (kind === 'table') {
      const t = this.tables.get(id);
      if (!t || !t.seats.some((s) => s.id === u.id)) return 'You are not at that table.';
      return t.seats.filter((s) => !s.bot).map((s) => s.id);
    }
    if (kind === 'game' || kind === 'spectate') {
      const r = this.rooms.get(id);
      if (!r) return 'No such game.';
      const aud = kind === 'game' ? r.gameChatAudience() : r.spectateChatAudience();
      if (!aud.includes(u.id)) return kind === 'game' ? 'Only players still in the game can use this chat.' : 'You are not in the spectator chat.';
      return aud;
    }
    return 'Unknown room.';
  }

  private chatText(c: Client, u: UserState, m: ClientMsg, raw: unknown): string | null {
    if (typeof raw !== 'string') { this.err(c, m, 'invalid', 'text required.'); return null; }
    let text = cleanText(raw).slice(0, 300);
    if (!text) { this.err(c, m, 'invalid', 'Empty message.'); return null; }
    if (!u.chat.hit()) { this.err(c, m, 'rate_limited', 'Slow down: max 5 messages per 5 seconds.'); return null; }
    if (text.startsWith('/')) {
      const [cmd, ...rest] = text.split(' ');
      if (cmd!.toLowerCase() !== '/me' || rest.join(' ').trim() === '') { this.err(c, m, 'invalid', 'Unknown command (only "/me <action>" is supported).'); return null; }
      text = `/me ${rest.join(' ').trim()}`;
    }
    return text;
  }

  private onChat(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'chat' }>): void {
    if (typeof m.room !== 'string' || m.room.length > 60) return this.err(c, m, 'invalid', 'room required.');
    const aud = this.audience(u, m.room);
    if (typeof aud === 'string') return this.err(c, m, 'illegal', aud);
    const text = this.chatText(c, u, m, m.text);
    if (text === null) return;
    const ts = Date.now();
    const out: ServerMsg = { t: 'chat', room: m.room, from: u.name, text, ts };
    for (const id of aud) this.sendUser(id, out);
    if (m.room === 'lobby') {
      this.lobbyChatLog.push({ room: 'lobby', from: u.name, text, ts });
      if (this.lobbyChatLog.length > 100) this.lobbyChatLog.shift();
    }
    this.ok(c, m);
  }

  private findOnline(name: string): UserState | undefined {
    const lower = name.trim().toLowerCase();
    for (const u of this.users.values()) if (u.client && u.name.toLowerCase() === lower) return u;
    return undefined;
  }

  private onPm(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'pm' }>): void {
    if (typeof m.to !== 'string') return this.err(c, m, 'invalid', 'to required.');
    const target = this.findOnline(m.to);
    if (!target) return this.err(c, m, 'not_found', 'That user is not online.');
    if (target.id === u.id) return this.err(c, m, 'invalid', "You can't message yourself.");
    const text = this.chatText(c, u, m, m.text);
    if (text === null) return;
    const msg: ServerMsg = { t: 'pm', from: u.name, to: target.name, text, ts: Date.now() };
    this.sendUser(target.id, msg);
    this.sendUser(u.id, msg);
    this.ok(c, m);
  }

  private systemChat(room: string, audience: string[], text: string): void {
    const msg: ServerMsg = { t: 'chat', room, from: 'System', text, ts: Date.now(), system: true };
    for (const id of audience) this.sendUser(id, msg);
  }

  // ============================================================ lobby ======
  private userStatus(u: UserState): LobbyUserStatus {
    if (u.queue) return 'queued';
    for (const r of this.rooms.values()) if (r.state === 'running' && r.seatOf(u.id)) return 'playing';
    return 'idle';
  }

  private lobbyMsg(): ServerMsg {
    const online = [...this.users.values()].filter((u) => u.client);
    const games: GameSummary[] = [];
    for (const r of this.rooms.values()) if (r.state === 'running' && !r.isPrivate) games.push(r.summary());
    return {
      t: 'lobby', online: online.length,
      users: online.slice(0, 500).map((u) => ({ id: u.id, name: u.name, status: this.userStatus(u), guest: !u.registered || undefined })),
      tables: [...this.tables.values()].filter((t) => this.listed(t)).slice(0, 200).map((t) => this.tableSummary(t)),
      games: games.slice(0, 200),
    };
  }

  /** Open Tables shows only tables a stranger could actually use: no practice tables, no tables nobody is sitting at. */
  private listed(t: Table): boolean {
    if (t.practice || t.unlisted) return false;
    return t.seats.some((s) => !s.bot && !!this.users.get(s.id)?.client);
  }

  lobbyDirty(): void { this.lobbyThrottle.call(); }

  private broadcastLobby(): void {
    if (this.shuttingDown) return;
    const payload = JSON.stringify(this.lobbyMsg());
    for (const c of this.clients) if (c.user && !c.closed && c.ws.readyState === 1) c.ws.send(payload);
  }

  // =========================================================== tables ======
  tableSummary(t: Table, member = false): TableSummary {
    return {
      unlisted: t.unlisted || undefined, invite: member ? t.invite : undefined,
      id: t.id, format: t.format, host: t.seats.find((s) => s.id === t.host)?.name ?? '', title: t.title, maxPlayers: t.maxPlayers,
      bracket: t.bracket, rated: t.rated, status: t.status, gameId: t.gameId, hasPassword: !!t.passwordHash, practice: t.practice || undefined, variant: t.variant, randomDecks: t.randomDecks,
      players: t.seats.map((s) => ({ id: s.id, name: s.name, ready: s.ready, commanders: this.store.commanderNames(s.deck), bot: s.bot || undefined, level: s.bot ? s.level ?? 'normal' : undefined, guest: (!s.bot && !this.users.get(s.id)?.registered) || undefined, rank: s.bot ? undefined : this.rankAt(t, s.id) })),
    };
  }

  /** The rank a seated player has in games of this table's size. */
  private rankAt(t: Table, userId: string): RankId | undefined {
    if (!this.users.get(userId)?.registered) return undefined;
    const s = standings(this.db, userId)[t.format]?.[ladderKind(t.maxPlayers)];
    return (s && rankOf(s)?.id) ?? undefined;
  }

  private pushTable(t: Table, reply?: { c: Client; m: ClientMsg }): void {
    const msg: ServerMsg = { t: 'table', table: this.tableSummary(t, true) };
    for (const s of t.seats) if (!s.bot) this.sendUser(s.id, msg, reply);
    this.lobbyDirty();
  }

  private memberTable(c: Client, u: UserState, m: ClientMsg, tableId: unknown): Table | null {
    if (typeof tableId !== 'string' || !idRe.test(tableId)) { this.err(c, m, 'invalid', 'tableId required.'); return null; }
    const t = this.tables.get(tableId);
    if (!t) { this.err(c, m, 'not_found', 'No such table.'); return null; }
    if (!t.seats.some((s) => s.id === u.id)) { this.err(c, m, 'illegal', 'You are not at that table.'); return null; }
    return t;
  }

  private async onCreateTable(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'createTable' }>): Promise<void> {
    const busy = this.busyReason(u);
    if (busy) return this.err(c, m, 'illegal', busy);
    const fmt = FORMATS[m.format as FormatId];
    if (!fmt || !fmt.enabled) return this.err(c, m, 'invalid', 'That format is not available.');
    if (!isInt(m.maxPlayers) || m.maxPlayers < fmt.minPlayers || m.maxPlayers > fmt.maxPlayers) return this.err(c, m, 'invalid', `Players must be ${fmt.minPlayers}-${fmt.maxPlayers}.`);
    if (m.bracket !== null && ![1, 2, 3, 4, 5].includes(m.bracket as number)) return this.err(c, m, 'invalid', 'Bracket must be 1-5 or null.');
    if (typeof m.rated !== 'boolean') return this.err(c, m, 'invalid', 'rated must be a boolean.');
    if (m.password !== undefined && (typeof m.password !== 'string' || m.password.length > 64)) return this.err(c, m, 'invalid', 'Invalid password.');
    if (m.variant !== undefined && !GAME_VARIANTS.includes(m.variant)) return this.err(c, m, 'invalid', 'Unknown variant.');
    if (m.variant && !fmt.variants) return this.err(c, m, 'invalid', `${fmt.name} is played without Planechase or Archenemy.`);
    if (m.variant && m.rated) return this.err(c, m, 'invalid', 'Planechase and Archenemy tables are casual (unrated).');
    // People who can choose exactly whom they play could trade wins, so only tables open to anyone are rated.
    if (m.rated && (m.password || m.unlisted || m.practice)) return this.err(c, m, 'invalid', 'Private tables are casual (unrated). Only tables that anyone can join are rated.');
    const random = m.randomDecks === true;
    if (random && m.rated) return this.err(c, m, 'invalid', 'Random battles are casual (unrated).');
    const deck = random ? undealt(m.format) : this.checkDeck(c, m, m.deck, m.format);
    if (!deck) return;
    const title = typeof m.title === 'string' ? cleanText(m.title).slice(0, 40) : '';
    if (m.password && !this.authBudget.hit(c.ip)) return this.err(c, m, 'rate_limited', 'Too many attempts from your address; try again in a minute.', this.authBudget.retryAfterMs(c.ip));
    const passwordHash = m.password ? await hashPassword(m.password) : null;
    if (this.busyReason(u)) return this.err(c, m, 'illegal', 'You are busy.');
    const t: Table = {
      id: `t${randHex(4)}`, format: m.format, title: title || `${u.name}'s table`, host: u.id, maxPlayers: m.maxPlayers,
      bracket: random || !fmt.brackets ? null : (m.bracket as Bracket), rated: m.rated, passwordHash, status: 'open', rematch: false, createdAt: Date.now(), invite: randHex(5), unlisted: m.unlisted === true && !m.practice ? true : undefined, practice: m.practice === true && !passwordHash ? true : undefined, variant: m.variant, randomDecks: random || undefined,
      seats: [{ id: u.id, name: u.name, ready: false, bot: false, deck }],
    };
    this.tables.set(t.id, t);
    u.tableId = t.id;
    this.pushTable(t, { c, m });
  }

  private async onJoinTable(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'joinTable' }>): Promise<void> {
    if (typeof m.tableId !== 'string' || !idRe.test(m.tableId)) return this.err(c, m, 'invalid', 'tableId required.');
    const busy = this.busyReason(u);
    if (busy) return this.err(c, m, 'illegal', busy);
    let t = this.tables.get(m.tableId);
    if (!t) return this.err(c, m, 'not_found', 'No such table.');
    if (t.practice) return this.err(c, m, 'illegal', 'That is a private practice table.');
    if (t.status !== 'open') return this.err(c, m, 'illegal', 'That table is already playing.');
    if (t.seats.length >= t.maxPlayers) return this.err(c, m, 'illegal', 'That table is full.');
    const invited = typeof m.invite === 'string' && m.invite.length <= 32 && m.invite === t.invite;
    if (t.passwordHash && !invited) {
      if (!this.authBudget.hit(c.ip)) return this.err(c, m, 'rate_limited', 'Too many attempts from your address; try again in a minute.', this.authBudget.retryAfterMs(c.ip));
      if (typeof m.password !== 'string' || m.password.length > 64 || !(await verifyPassword(m.password, t.passwordHash))) return this.err(c, m, 'auth', 'Wrong table password.');
    }
    const deck = t.randomDecks ? undealt(t.format) : this.checkDeck(c, m, m.deck, t.format);
    if (!deck) return;
    t = this.tables.get(m.tableId);
    if (!t || t.status !== 'open' || t.seats.length >= t.maxPlayers || this.busyReason(u)) return this.err(c, m, 'illegal', 'Cannot join that table right now.');
    t.seats.push({ id: u.id, name: u.name, ready: false, bot: false, deck });
    u.tableId = t.id;
    this.systemChat(`table:${t.id}`, t.seats.filter((s) => !s.bot).map((s) => s.id), `${u.name} joined the table.`);
    this.pushTable(t, { c, m });
  }

  /** Table details for an invite link. Unlisted tables are only shown with their invite code, so they cannot be found by guessing ids. */
  private onPeekTable(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'peekTable' }>): void {
    if (typeof m.tableId !== 'string' || !idRe.test(m.tableId)) return this.err(c, m, 'invalid', 'tableId required.');
    const t = this.tables.get(m.tableId);
    const inviteOk = !!t && typeof m.invite === 'string' && m.invite.length <= 32 && m.invite === t.invite;
    if (!t || t.practice || (!inviteOk && (t.unlisted || !this.listed(t)))) return this.err(c, m, 'not_found', 'That table is gone, or the invite link is out of date.');
    const member = t.seats.some((s) => s.id === u.id);
    this.reply(c, m, { t: 'tablePeek', table: this.tableSummary(t, member), inviteOk });
  }

  private onNewInvite(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'newInvite' }>): void {
    const t = this.memberTable(c, u, m, m.tableId);
    if (!t) return;
    if (t.host !== u.id) return this.err(c, m, 'illegal', 'Only the host can change the invite link.');
    t.invite = randHex(5);
    this.pushTable(t, { c, m });
  }

  private onSetDeck(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'setDeck' }>): void {
    const t = this.memberTable(c, u, m, m.tableId);
    if (!t) return;
    if (t.status !== 'open') return this.err(c, m, 'illegal', 'The game is already running.');
    if (t.randomDecks) return this.err(c, m, 'illegal', 'This table deals random decks when the game starts.');
    const deck = this.checkDeck(c, m, m.deck, t.format);
    if (!deck) return;
    const s = t.seats.find((x) => x.id === u.id)!;
    s.deck = deck;
    s.ready = false;
    this.pushTable(t, { c, m });
  }

  private onReady(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'ready' }>): void {
    const t = this.memberTable(c, u, m, m.tableId);
    if (!t) return;
    if (t.status !== 'open') return this.err(c, m, 'illegal', 'The game is already running.');
    if (typeof m.ready !== 'boolean') return this.err(c, m, 'invalid', 'ready must be a boolean.');
    t.seats.find((x) => x.id === u.id)!.ready = m.ready;
    this.pushTable(t, { c, m });
    if (t.rematch && m.ready && t.seats.length >= 2 && t.seats.every((s) => s.ready)) this.startTable(t, (msg) => this.err(c, undefined, 'internal', msg));
  }

  private onLeaveTable(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'leaveTable' }>): void {
    let t: Table | null;
    if (this.isComingBack(u.id)) return this.err(c, m, 'illegal', COMING_BACK);
    if (typeof m.gameId === 'string' && (!m.tableId || (u.tableId && this.tables.get(u.tableId)?.gameId === m.gameId))) {
      // "leave the table of this game" (the client may not know the table id: practice tables are unlisted)
      const room = this.rooms.get(m.gameId);
      if (room && room.state === 'running' && room.seatOf(u.id) && !room.leave(u.id)) return this.err(c, m, 'illegal', 'Your game is still running: concede first, then you can leave.');
      t = u.tableId ? this.tables.get(u.tableId) ?? null : null;
      if (!t || t.gameId !== m.gameId) return this.ok(c, m);
      this.removeFromTable(t, u.id, 'left');
      return this.ok(c, m);
    } else t = this.memberTable(c, u, m, m.tableId);
    if (!t) return;
    if (t.status !== 'open') {
      // a game is running: only a player who is already out of it (conceded, eliminated) may leave, and they leave the game too
      const room = t.gameId ? this.rooms.get(t.gameId) : undefined;
      if (room && room.seatOf(u.id) && !room.leave(u.id)) return this.err(c, m, 'illegal', 'Your game is still running: concede first, then you can leave.');
    }
    this.removeFromTable(t, u.id, 'left');
    this.ok(c, m);
  }

  private onKick(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'kick' }>): void {
    const t = this.memberTable(c, u, m, m.tableId);
    if (!t) return;
    if (t.host !== u.id) return this.err(c, m, 'illegal', 'Only the host can kick.');
    if (t.status !== 'open') return this.err(c, m, 'illegal', 'The game is already running.');
    if (typeof m.userId !== 'string' || m.userId === u.id) return this.err(c, m, 'invalid', 'Invalid target.');
    const seat = t.seats.find((s) => s.id === m.userId);
    if (!seat) return this.err(c, m, 'not_found', 'That player is not at the table.');
    this.removeFromTable(t, seat.id, 'Kicked by the host.');
    this.ok(c, m);
  }

  private onAddBot(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'addBot' }>): void {
    const t = this.memberTable(c, u, m, m.tableId);
    if (!t) return;
    if (t.host !== u.id) return this.err(c, m, 'illegal', 'Only the host can add bots.');
    if (t.status !== 'open') return this.err(c, m, 'illegal', 'The game is already running.');
    if (t.seats.length >= t.maxPlayers) return this.err(c, m, 'illegal', 'The table is full.');
    if (m.level !== undefined && !BOT_LEVELS.includes(m.level)) return this.err(c, m, 'invalid', 'Bot level must be easy, normal or hard.');
    let precon = typeof m.preconId === 'string' ? this.store.precon(m.preconId) : undefined;
    if (m.preconId !== undefined && !precon) return this.err(c, m, 'not_found', 'Unknown precon.');
    if (precon && t.randomDecks) return this.err(c, m, 'illegal', 'This table deals random decks when the game starts.');
    if (!precon && !t.randomDecks) {
      const pool = this.store.botPrecons(t.format);
      if (pool.length === 0) return this.err(c, m, 'internal', 'No bot decks available.');
      precon = pick(pool);
    }
    const deck = precon ? preconToDeck(precon, t.format) : undealt(t.format);
    if (!deck) return this.err(c, m, 'illegal', `${precon!.name} cannot be played in ${FORMATS[t.format].name}: ${t.format === 'duel-commander' ? 'its commander is banned there' : 'there is no version of it for that format'}.`);
    const n = t.seats.filter((s) => s.bot).length + 1;
    t.seats.push({ id: `b_${randHex(4)}`, name: `Bot ${n}`, ready: true, bot: true, level: m.level ?? 'normal', deck, preconId: precon?.id });
    t.rated = false;
    this.pushTable(t, { c, m });
  }

  private onSetBotLevel(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'setBotLevel' }>): void {
    const t = this.memberTable(c, u, m, m.tableId);
    if (!t) return;
    if (t.host !== u.id) return this.err(c, m, 'illegal', 'Only the host can change a bot.');
    if (t.status !== 'open') return this.err(c, m, 'illegal', 'The game is already running.');
    if (!BOT_LEVELS.includes(m.level)) return this.err(c, m, 'invalid', 'Bot level must be easy, normal or hard.');
    const seat = t.seats.find((s) => s.bot && s.id === m.botId);
    if (!seat) return this.err(c, m, 'not_found', 'That bot is not at the table.');
    seat.level = m.level;
    this.pushTable(t, { c, m });
  }

  private onStartTable(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'startTable' }>): void {
    const t = this.memberTable(c, u, m, m.tableId);
    if (!t) return;
    if (t.host !== u.id) return this.err(c, m, 'illegal', 'Only the host can start the game.');
    if (t.status !== 'open') return this.err(c, m, 'illegal', 'The game is already running.');
    const min = FORMATS[t.format].minPlayers;
    if (t.seats.length < min) return this.err(c, m, 'illegal', `Need at least ${min} players.`);
    if (!t.seats.every((s) => s.ready)) return this.err(c, m, 'illegal', 'Everyone must be ready.');
    let failed: string | null = null;
    this.startTable(t, (msg) => { failed = msg; });
    if (failed) return this.err(c, m, 'internal', failed);
    this.ok(c, m);
  }

  /** Gives every seat of a random battle a different ready-made deck, no two with the same commanders. */
  private deal(seats: { deck: DeckList; preconId?: string }[], format: FormatId): void {
    const taken = new Set<string>();
    const decks: { id: string; deck: DeckList }[] = [];
    const pool = shuffle(this.store.botPrecons(format));
    for (const p of pool) {
      const deck = preconToDeck(p, format);
      const key = deck && this.store.commanderNames(deck).sort().join('|');
      if (!key || taken.has(key)) continue;
      taken.add(key);
      if (decks.push({ id: p.id, deck }) === seats.length) break;
    }
    if (!decks.length) throw new Error('no ready-made decks to deal');
    seats.forEach((s, i) => {
      const p = decks[i % decks.length]!; // repeats only if the site has fewer decks than seats
      s.deck = p.deck;
      s.preconId = p.id;
    });
  }

  /** Before the next deal nobody holds a deck. */
  private undeal(t: Table): void {
    if (!t.randomDecks) return;
    for (const s of t.seats) { s.deck = undealt(t.format); s.preconId = undefined; }
  }

  private startTable(t: Table, fail: (msg: string) => void): void {
    try {
      if (t.randomDecks) this.deal(t.seats, t.format);
    } catch (e) {
      this.log.error('dealing decks failed', errMsg(e));
      return fail('No ready-made decks available.');
    }
    const seats: RoomSeat[] = t.seats.map((s) => ({ id: s.id, name: s.name, bot: s.bot, level: s.level, userId: s.bot ? undefined : s.id, deck: s.deck, preconId: s.preconId }));
    const rated = t.rated && !seats.some((s) => s.bot);
    try {
      const room = this.createRoom({ format: t.format, rated, bracket: t.bracket, seats, tableId: t.id, source: 'table', variant: t.variant ? { kind: t.variant, archenemy: t.host } : undefined, randomDecks: t.randomDecks });
      room.isPrivate = !!t.passwordHash;
      if (room.isPrivate) this.db.setGamePrivate(room.id);
      t.status = 'playing';
      t.gameId = room.id;
      t.rated = rated;
      this.pushTable(t);
      room.start(t);
    } catch (e) {
      this.log.error('startTable failed', errMsg(e));
      this.undeal(t);
      fail('Could not start the game due to an internal error.');
    }
  }

  private removeFromTable(t: Table, userId: string, reason: string): void {
    const idx = t.seats.findIndex((s) => s.id === userId);
    if (idx < 0) return;
    const [seat] = t.seats.splice(idx, 1);
    const u = this.users.get(userId);
    if (u) u.tableId = undefined;
    if (seat && !seat.bot) this.sendUser(userId, { t: 'tableClosed', tableId: t.id, reason, silent: reason === 'left' || undefined });
    const humans = t.seats.filter((s) => !s.bot);
    if (humans.length === 0) {
      this.tables.delete(t.id);
      this.lobbyDirty();
      return;
    }
    if (t.host === userId) t.host = humans[0]!.id;
    if (seat && !seat.bot) this.systemChat(`table:${t.id}`, humans.map((s) => s.id), `${seat.name} left the table.`);
    for (const s of t.seats) if (!s.bot) s.ready = false;
    this.pushTable(t);
    if (u) this.maybePrune(u);
  }

  // ============================================================ rooms ======
  private roomDeps(): RoomDeps {
    return {
      cfg: this.cfg, adapter: this.adapter, db: this.db, store: this.store, log: this.log,
      send: (userId, msg) => this.sendUser(userId, msg),
      isOnline: (userId) => !!this.users.get(userId)?.client,
      onChange: () => this.lobbyDirty(),
      onFinished: (r, aborted) => this.onRoomFinished(r, aborted),
    };
  }

  private createRoom(params: Parameters<typeof GameRoom.create>[1]): GameRoom {
    const room = GameRoom.create(this.roomDeps(), params);
    this.rooms.set(room.id, room);
    for (const s of room.humans()) this.removeFromQueue(s.userId!);
    this.lobbyDirty();
    return room;
  }

  private onRoomFinished(room: GameRoom, aborted: boolean): void {
    void aborted;
    const t = room.tableId ? this.tables.get(room.tableId) : undefined;
    if (t && t.gameId === room.id) {
      t.lastGameId = room.id;
      t.gameId = undefined;
      if (t.practice) {
        // Practice table: nothing to come back to. Dissolve it so nobody is left in a half-configured room (Rematch makes a new one).
        this.dissolveTable(t, 'The practice game ended.', true);
      } else {
        t.status = 'open';
        t.rematch = true;
        this.undeal(t);
        for (const s of [...t.seats]) {
          // players who are gone (offline, or already left the game) do not hold a rematch seat
          if (!s.bot && !this.users.get(s.id)?.client) this.removeFromTable(t, s.id, 'disconnected');
        }
        const still = this.tables.get(t.id);
        if (still) {
          for (const s of still.seats) s.ready = s.bot;
          this.pushTable(still);
        }
      }
    }
    for (const s of room.humans()) { const u = this.users.get(s.userId!); if (u) this.maybePrune(u); }
    const timer = setTimeout(() => { this.rooms.delete(room.id); this.lobbyDirty(); }, this.cfg.finishedRoomTtlMs);
    timer.unref?.();
    this.lobbyDirty();
  }

  /** Remove a table and un-seat everybody (no per-player system chat). */
  private dissolveTable(t: Table, reason: string, silent = false): void {
    this.tables.delete(t.id);
    for (const s of t.seats) {
      if (s.bot) continue;
      const u = this.users.get(s.id);
      if (u && u.tableId === t.id) u.tableId = undefined;
      this.sendUser(s.id, { t: 'tableClosed', tableId: t.id, reason, silent: silent || undefined });
      if (u) this.maybePrune(u);
    }
    t.seats = [];
    this.lobbyDirty();
  }

  private onGame(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'game' }>): void {
    if (typeof m.gameId !== 'string' || !isInt(m.version) || !isObj(m.input) || typeof m.input.type !== 'string') return this.err(c, m, 'invalid', 'Malformed game message.');
    const input = m.input as GameInput;
    if (input.type === 'respond' && (!isInt(input.decisionId) || !isObj(input.response))) return this.err(c, m, 'invalid', 'respond needs decisionId and response.');
    if (input.type === 'manual' && !isObj(input.op)) return this.err(c, m, 'invalid', 'manual needs op.');
    if (input.type === 'setStops' && !isObj(input.stops)) return this.err(c, m, 'invalid', 'setStops needs stops.');
    const room = this.rooms.get(m.gameId);
    if (!room) return this.err(c, m, 'not_found', this.restoring.has(m.gameId) ? COMING_BACK : 'No such game.');
    const r = room.handleInput(u.id, input, m.version);
    if (r.ok) this.ok(c, m);
    else this.err(c, m, r.code, r.message);
  }

  private onSpectate(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'spectate' }>): void {
    if (typeof m.gameId !== 'string') return this.err(c, m, 'invalid', 'gameId required.');
    const back = this.restoring.get(m.gameId);
    if (back && (!back.private || back.seats.some((s) => s.id === u.id))) return this.reply(c, m, { t: 'gameRestoring', gameId: m.gameId });
    const room = this.rooms.get(m.gameId);
    if (!room || room.state !== 'running') {
      const row = idRe.test(m.gameId) ? this.db.game(m.gameId) : undefined;
      if (row && row.ended_at !== null && row.result) {
        const seats = JSON.parse(row.seats) as { id: string; name: string; userId?: string }[];
        const seated = seats.some((s) => s.userId === u.id);
        if (!row.private || seated) {
          let result: import('@commandery/shared').GameResult | null = null;
          try { result = JSON.parse(row.result); } catch { /* none */ }
          return this.reply(c, m, { t: 'gameEnded', gameId: row.id, result, aborted: !!row.aborted, rated: !!row.rated, replay: replayable(row), players: seats.map((s) => ({ id: s.id, name: s.name })) });
        }
      }
      return this.err(c, m, 'not_found', 'No such running game.');
    }
    if (room.seatOf(u.id)) return this.err(c, m, 'illegal', 'You are playing in that game.');
    if (room.isPrivate) return this.err(c, m, 'illegal', 'That game is private.');
    this.ok(c, m);
    room.addSpectator(u.id);
  }

  // ============================================================ queue ======
  private queueStatusMsg(q: QueueEntry): ServerMsg {
    const waiting = this.queue.filter((e) => e.format === q.format && e.podSize === q.podSize && !e.randomDecks === !q.randomDecks).length;
    return { t: 'queueStatus', queued: true, format: q.format, podSize: q.podSize, waiting, since: q.since, randomDecks: q.randomDecks };
  }

  private onQueue(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'queue' }>): void {
    const busy = this.busyReason(u);
    if (busy) return this.err(c, m, 'illegal', busy);
    const fmt = FORMATS[m.format as FormatId];
    if (!fmt || !fmt.enabled) return this.err(c, m, 'invalid', 'That format is not available.');
    if (!isInt(m.podSize) || m.podSize < fmt.minPlayers || m.podSize > fmt.maxPlayers) return this.err(c, m, 'invalid', 'Invalid pod size.');
    if (m.bracket !== null && ![1, 2, 3, 4, 5].includes(m.bracket as number)) return this.err(c, m, 'invalid', 'Bracket must be 1-5 or null.');
    const random = m.randomDecks === true;
    const deck = random ? undealt(m.format) : this.checkDeck(c, m, m.deck, m.format);
    if (!deck) return;
    const q: QueueEntry = { userId: u.id, format: m.format, podSize: m.podSize, bracket: random || !fmt.brackets ? null : (m.bracket as Bracket), deck, since: Date.now(), randomDecks: random || undefined };
    u.queue = q;
    this.queue.push(q);
    this.reply(c, m, this.queueStatusMsg(q));
    this.matchQueue();
    this.lobbyDirty();
  }

  private removeFromQueue(userId: string): void {
    const i = this.queue.findIndex((e) => e.userId === userId);
    if (i >= 0) this.queue.splice(i, 1);
    const u = this.users.get(userId);
    if (u) u.queue = undefined;
  }

  private compatible(a: QueueEntry, b: QueueEntry, t: number): boolean {
    if (a.format !== b.format || a.podSize !== b.podSize || !a.randomDecks !== !b.randomDecks) return false;
    if (a.bracket === null || b.bracket === null) return true;
    const diff = Math.abs(a.bracket - b.bracket);
    if (diff === 0) return true;
    const widen = this.cfg.queueWidenMs;
    return diff === 1 && (t - a.since >= widen || t - b.since >= widen);
  }

  private matchQueue(): void {
    const t = Date.now();
    const used = new Set<QueueEntry>();
    for (const anchor of [...this.queue]) {
      if (used.has(anchor)) continue;
      const pod = [anchor];
      for (const e of this.queue) {
        if (pod.length >= anchor.podSize) break;
        if (e === anchor || used.has(e)) continue;
        if (pod.every((p) => this.compatible(p, e, t))) pod.push(e);
      }
      if (pod.length < anchor.podSize) continue;
      pod.forEach((p) => used.add(p));
      const seats: RoomSeat[] = pod.map((p) => ({ id: p.userId, name: this.users.get(p.userId)?.name ?? 'Player', bot: false, userId: p.userId, deck: p.deck }));
      try {
        if (anchor.randomDecks) this.deal(seats, anchor.format);
        const room = this.createRoom({ format: anchor.format, rated: !anchor.randomDecks, bracket: anchor.bracket ?? pod.find((p) => p.bracket !== null)?.bracket ?? null, seats, source: 'queue', randomDecks: anchor.randomDecks });
        for (const p of pod) this.sendUser(p.userId, { t: 'queueStatus', queued: false });
        room.start();
      } catch (e) {
        this.log.error('queue pod failed to start', errMsg(e));
        for (const p of pod) {
          this.removeFromQueue(p.userId);
          this.sendUser(p.userId, { t: 'error', code: 'internal', message: 'Could not start the game due to an internal error.' });
          this.sendUser(p.userId, { t: 'queueStatus', queued: false });
        }
      }
    }
  }

  private queueTick(): void {
    this.matchQueue();
    for (const q of this.queue) this.sendUser(q.userId, this.queueStatusMsg(q));
    this.db.purgeExpiredSessions();
  }

  // ======================================================= challenges ======
  private onChallenge(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'challenge' }>): void {
    const busy = this.busyReason(u);
    if (busy) return this.err(c, m, 'illegal', busy);
    if (typeof m.to !== 'string') return this.err(c, m, 'invalid', 'to required.');
    const fmt = FORMATS[m.format as FormatId];
    if (!fmt || !fmt.enabled || fmt.minPlayers > 2) return this.err(c, m, 'invalid', 'That format is not available.');
    const target = this.findOnline(m.to);
    if (!target) return this.err(c, m, 'not_found', 'That user is not online.');
    if (target.id === u.id) return this.err(c, m, 'invalid', "You can't challenge yourself.");
    const deck = this.checkDeck(c, m, m.deck, m.format);
    if (!deck) return;
    for (const ch of [...this.challenges.values()]) if (ch.from === u.id) this.endChallenge(ch, 'expired');
    const id = `c${randHex(4)}`;
    const ch: Challenge = {
      id, from: u.id, to: target.id, format: m.format, deck,
      timer: setTimeout(() => { const cur = this.challenges.get(id); if (cur) this.endChallenge(cur, 'expired'); }, this.cfg.challengeTtlMs),
    };
    ch.timer.unref?.();
    this.challenges.set(id, ch);
    this.sendUser(target.id, { t: 'challengeIn', challengeId: id, from: u.name, format: m.format });
    this.reply(c, m, { t: 'challengeOut', challengeId: id, to: target.name, status: 'pending' });
  }

  /** Finishes a challenge and tells both sides (target gets a challengeOut-shaped message so it can clear the prompt). */
  private endChallenge(ch: Challenge, status: 'declined' | 'accepted' | 'expired'): void {
    clearTimeout(ch.timer);
    this.challenges.delete(ch.id);
    const to = this.users.get(ch.to)?.name ?? '';
    this.sendUser(ch.from, { t: 'challengeOut', challengeId: ch.id, to, status });
    if (status === 'expired') this.sendUser(ch.to, { t: 'challengeOut', challengeId: ch.id, to, status });
  }

  private cancelChallengesOf(userId: string): void {
    for (const ch of [...this.challenges.values()]) if (ch.from === userId || ch.to === userId) this.endChallenge(ch, 'expired');
  }

  private onChallengeReply(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'challengeReply' }>): void {
    const ch = typeof m.challengeId === 'string' ? this.challenges.get(m.challengeId) : undefined;
    if (!ch || ch.to !== u.id) return this.err(c, m, 'not_found', 'No such challenge.');
    if (!m.accept) { this.endChallenge(ch, 'declined'); return this.ok(c, m); }
    const busy = this.busyReason(u);
    if (busy) return this.err(c, m, 'illegal', busy);
    const from = this.users.get(ch.from);
    if (!from?.client || this.busyReason(from)) { this.endChallenge(ch, 'expired'); return this.err(c, m, 'illegal', 'The challenger is no longer available.'); }
    const deck = this.checkDeck(c, m, m.deck, ch.format);
    if (!deck) return;
    const seats: RoomSeat[] = [
      { id: from.id, name: from.name, bot: false, userId: from.id, deck: ch.deck },
      { id: u.id, name: u.name, bot: false, userId: u.id, deck },
    ];
    try {
      const room = this.createRoom({ format: ch.format, rated: false, bracket: null, seats, source: 'challenge' });
      this.endChallenge(ch, 'accepted');
      this.ok(c, m);
      room.start();
    } catch (e) {
      this.endChallenge(ch, 'expired');
      this.log.error('challenge game failed to start', errMsg(e));
      this.err(c, m, 'internal', 'Could not start the game due to an internal error.');
    }
  }

  private onCancelChallenge(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'cancelChallenge' }>): void {
    const ch = typeof m.challengeId === 'string' ? this.challenges.get(m.challengeId) : undefined;
    if (!ch || ch.from !== u.id) return this.err(c, m, 'not_found', 'No such challenge.');
    this.endChallenge(ch, 'expired');
    this.ok(c, m);
  }

  // ========================================================= rematch =======
  private onRematch(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'rematch' }>): void {
    const room = typeof m.gameId === 'string' ? this.rooms.get(m.gameId) : undefined;
    if (!room || room.state !== 'finished') return this.err(c, m, 'not_found', 'No finished game with that id.');
    if (!room.seatOf(u.id)) return this.err(c, m, 'illegal', 'You did not play in that game.');
    // Table games: the table already re-opened with the same seats; rematch == ready.
    const t = room.tableId ? this.tables.get(room.tableId) : undefined;
    if (t && t.lastGameId === room.id && t.seats.some((s) => s.id === u.id)) {
      if (t.status !== 'open') return this.err(c, m, 'illegal', 'A game is already running at that table.');
      t.seats.find((s) => s.id === u.id)!.ready = true;
      this.pushTable(t, { c, m });
      if (t.seats.length >= 2 && t.seats.every((s) => s.ready)) this.startTable(t, (msg) => this.err(c, undefined, 'internal', msg));
      return;
    }
    const busy = this.busyReason(u);
    if (busy) return this.err(c, m, 'illegal', busy);
    // Otherwise open a fresh table with ONLY the requester (plus the same bots). Other players are never seated without
    // their consent: they get an invitation and join the table themselves. Unrated, since the line-up is not fixed.
    const seats: TableSeat[] = [{ id: u.id, name: u.name, ready: true, bot: false, deck: room.seatOf(u.id)!.deck }];
    for (const s of room.seats) if (s.bot) seats.push({ id: `b_${randHex(4)}`, name: s.name, ready: true, bot: true, level: s.level, deck: s.deck, preconId: s.preconId });
    const tbl: Table = {
      id: `t${randHex(4)}`, format: room.format, title: 'Rematch', host: u.id, maxPlayers: room.seats.length, bracket: room.bracket,
      rated: false, passwordHash: null, seats, status: 'open', rematch: true, createdAt: Date.now(), invite: randHex(5), variant: room.variantKind, randomDecks: room.randomDecks || undefined,
    };
    this.undeal(tbl);
    seats[0]!.ready = false;
    const solo = room.humans().length === 1; // you vs. bots: a practice table, so Rematch just deals again
    if (solo) { tbl.practice = true; tbl.title = 'Practice game'; }
    this.tables.set(tbl.id, tbl);
    u.tableId = tbl.id;
    if (solo) {
      seats[0]!.ready = true;
      this.pushTable(tbl, { c, m });
      this.startTable(tbl, (msg) => this.err(c, undefined, 'internal', msg));
      return;
    }
    this.pushTable(tbl, { c, m });
    const others = room.seats.filter((s) => !s.bot && s.userId !== u.id).map((s) => s.userId!);
    this.systemChat(`spectate:${room.id}`, others, `${u.name} wants a rematch. Join table ${tbl.id} (“Rematch”) to play again.`);
  }

  // ====================================================== stats & meta =====
  private onGetMeta(c: Client, m: Extract<ClientMsg, { t: 'getMeta' }>): void {
    if (!(m.format in FORMATS)) return this.err(c, m, 'invalid', 'Unknown format.');
    const period = m.period ?? 'all';
    if (typeof period !== 'string' || !periodRange(period)) return this.err(c, m, 'invalid', 'period must be "all" or "YYYY-MM".');
    const bracket = m.bracket ?? null;
    if (bracket !== null && ![1, 2, 3, 4, 5].includes(bracket as number)) return this.err(c, m, 'invalid', 'bracket must be 1-5 or null.');
    const games = m.games ?? 'people';
    if (games !== 'people' && games !== 'bots') return this.err(c, m, 'invalid', 'games must be "people" or "bots".');
    this.reply(c, m, { t: 'meta', stats: this.meta.get(m.format, period, bracket, games) });
  }

  private onGetUser(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'getUser' }>): void {
    if (typeof m.name !== 'string' || m.name.length > 40) return this.err(c, m, 'invalid', 'name required.');
    const format = m.format ?? 'commander';
    if (typeof format !== 'string' || !Object.hasOwn(FORMATS, format)) return this.err(c, m, 'invalid', 'Unknown format.');
    const row = this.db.registeredByName(m.name.trim());
    if (!row) return this.err(c, m, 'not_found', 'There is no account with that name.');
    this.reply(c, m, {
      t: 'userInfo',
      user: {
        ...this.userInfo({ id: row.id, name: row.name, registered: true }), format, since: new Date(row.created_at).toISOString(),
        seasons: seasonsOf(this.db, row.id, format),
        people: profileGames(this.db, row.id, u.id, format, false), bots: profileGames(this.db, row.id, u.id, format, true),
      },
    });
  }

  private async onGetReplay(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'getReplay' }>): Promise<void> {
    if (typeof m.gameId !== 'string' || !idRe.test(m.gameId)) return this.err(c, m, 'invalid', 'gameId required.');
    const row = this.db.game(m.gameId);
    if (!row || !replayable(row)) return this.err(c, m, 'not_found', 'No finished game with that id.');
    const seat = (JSON.parse(row.seats) as StoredSeat[]).find((s) => s.userId === u.id);
    // Password-table games are private: only players who were seated may replay them.
    if (row.private && !seat) return this.err(c, m, 'not_found', 'No finished game with that id.');
    // Players see what they saw in the game, their own hand included; everybody else gets the spectator view.
    const hideHands = m.hideHands === true;
    const viewer = seat && !hideHands ? seat.id : null;
    const wait = c.lastReplayAt + this.cfg.replayCooldownMs - Date.now();
    if (wait > 0) return this.err(c, m, 'rate_limited', 'Please wait before requesting another replay.', wait);
    if (this.replaysRunning >= this.cfg.replayMaxConcurrent) return this.err(c, m, 'rate_limited', 'The server is busy rebuilding other replays; try again shortly.', 3000);
    c.lastReplayAt = Date.now();
    const result = JSON.parse(row.result!) as import('@commandery/shared').GameResult;
    const inputs = JSON.parse(row.inputs) as RecordedInput[];
    const steps: ReplayStep[] = [];
    const notes: ReplayNotes = row.build !== this.cfg.buildSha ? { updated: true } : {};
    this.replaysRunning++;
    try {
      const game = this.adapter.createGame(replayConfigFor(this.adapter, row));
      let prev: GameView | null = null;
      const frame = () => {
        const v = game.view(viewer);
        steps.push(packStep(prev, v));
        prev = v;
      };
      frame();
      const MAX_FRAMES = 3000;
      const stride = Math.max(1, Math.ceil(inputs.length / MAX_FRAMES));
      let busySince = Date.now();
      for (let i = 0; i < inputs.length; i++) {
        try {
          const r = applyRecorded(game, inputs[i]!);
          if (!r.ok) throw new Error(r.error);
          if ((i + 1) % stride === 0 || i === inputs.length - 1) frame();
        } catch (e) {
          // The engine no longer accepts what was played (usually it changed since): show the game up to here.
          this.log.warn(`replay of ${row.id} stops at input ${i + 1} of ${inputs.length}: ${errMsg(e)}`);
          notes.cut = true;
          break;
        }
        // rebuilding a long game takes seconds; let the running games have their turn in between
        if (Date.now() - busySince > 25) {
          await new Promise((res) => setImmediate(res));
          if (c.closed) return;
          busySince = Date.now();
        }
      }
    } catch (e) {
      this.log.error('replay failed', errMsg(e));
      return this.err(c, m, 'internal', 'Could not rebuild this replay.');
    } finally {
      this.replaysRunning--;
    }
    const CHUNK = 200;
    const total = Math.ceil(steps.length / CHUNK);
    for (let i = 0; i < total; i++) {
      if (c.closed) return;
      this.reply(c, m, { t: 'replay', gameId: row.id, ...(hideHands ? { hideHands } : {}), steps: steps.slice(i * CHUNK, (i + 1) * CHUNK), chunk: i, totalChunks: total, ...(i === total - 1 ? { result } : {}), notes });
      if (i % 4 === 3) await new Promise((res) => setImmediate(res));
    }
  }

  /** Your latest finished games, for finding a replay again after leaving the table. */
  private onMyGames(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'myGames' }>): void {
    const DAY = 86_400_000;
    const games = this.db.endedGamesOf(u.id, Date.now() - 30 * DAY, 20).filter(replayable).map((row): FinishedGame => {
      const result = JSON.parse(row.result!) as import('@commandery/shared').GameResult;
      const seats = JSON.parse(row.seats) as StoredSeat[];
      const variant = (JSON.parse(row.config) as { variant?: { kind: GameVariant } }).variant?.kind;
      return {
        gameId: row.id, format: row.format as FormatId, at: new Date(row.ended_at!).toISOString(), turns: result.turns,
        winner: result.winner, abandoned: !!result.abandoned,
        players: seats.map((s) => ({
          id: s.id, name: s.name, commanders: s.deck.commanders, you: s.userId === u.id,
          ...(s.userId === u.id ? { deck: s.deck.name } : {}),
          ...(s.bot ? { bot: true, ...(s.level ? { level: s.level } : {}), ...(s.preconId ? { preconId: s.preconId } : {}) } : {}),
        })),
        ...(variant ? { variant } : {}),
      };
    });
    this.reply(c, m, { t: 'myGames', games });
  }

  /** The decks of a finished game, for the people who played it. Being knocked out is not enough: the whole game must be over. */
  private onGetGameDecks(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'getGameDecks' }>): void {
    if (typeof m.gameId !== 'string' || !idRe.test(m.gameId)) return this.err(c, m, 'invalid', 'gameId required.');
    const row = this.db.game(m.gameId);
    const seats = row ? (JSON.parse(row.seats) as StoredSeat[]) : [];
    if (!row || !seats.some((s) => s.userId === u.id)) return this.err(c, m, 'not_found', 'Only the players of a game can see its decks.');
    if (row.ended_at === null || this.rooms.get(row.id)?.state === 'running') return this.err(c, m, 'illegal', 'This game is still going. The decks can be seen once it is over.');
    this.reply(c, m, {
      t: 'gameDecks', gameId: row.id,
      decks: seats.map(({ id, name, bot, deck }) => ({ player: id, name, bot, deck: { name: deck.name, format: deck.format, commanders: deck.commanders, cards: deck.cards } })),
    });
  }

  /** File a card report (see reports.ts). Players of the game may; so may anyone who can watch or replay it. */
  private async onReportCard(c: Client, u: UserState, m: Extract<ClientMsg, { t: 'reportCard' }>): Promise<void> {
    if (typeof m.gameId !== 'string' || !idRe.test(m.gameId)) return this.err(c, m, 'invalid', 'gameId required.');
    const short = (v: unknown, max: number) => v === undefined || (typeof v === 'string' && v.length <= max);
    const card = m.card ?? null;
    if (card !== null && (!isObj(card) || typeof card.name !== 'string' || !card.name || !short(card.name, 200) || !short(card.cardId, 200) || !short(card.objectId, 60))) return this.err(c, m, 'invalid', 'Malformed card.');
    if (typeof m.note !== 'string' || m.note.length > REPORT_NOTE_MAX) return this.err(c, m, 'invalid', `The note can be up to ${REPORT_NOTE_MAX} characters.`);
    const seen = m.seen ?? null;
    if (seen !== null && (!isObj(seen) || !isInt(seen.version) || !isInt(seen.turn) || typeof seen.step !== 'string' || seen.step.length > 40)) return this.err(c, m, 'invalid', 'Malformed report.');
    const row = this.db.game(m.gameId);
    const seat = row ? (JSON.parse(row.seats) as { id: string; userId?: string }[]).find((s) => s.userId === u.id) : undefined;
    const room = this.rooms.get(m.gameId);
    if (row && this.restoring.has(row.id)) row.inputs = `[${this.db.liveInputs(row.id).map((r) => r.input).join(',')}]`;
    if (!row || ((row.private || room?.isPrivate) && !seat)) return this.err(c, m, 'not_found', 'No such game.');
    for (const [lim, key] of [[this.reportsPerUser, u.id], [this.reportsPerIp, c.ip]] as const) {
      const wait = lim.retryAfterMs(key);
      if (wait > 0) return this.err(c, m, 'rate_limited', `That is a lot of reports. Try again in ${Hub.waitText(wait)}.`, wait);
    }
    this.reportsPerUser.hit(u.id);
    this.reportsPerIp.hit(c.ip);
    const report = buildReport({
      row, live: room ? room.reportState(u.id) : null, reporter: seat?.id ?? null, note: m.note.trim(), build: this.cfg.buildSha,
      card: card && { name: card.name, ...(card.cardId ? { cardId: card.cardId } : {}), ...(card.objectId ? { objectId: card.objectId } : {}) },
      seen: seen && { version: seen.version, turn: seen.turn, step: seen.step, ...(seen.replay === true ? { replay: true } : {}) },
    });
    const number = this.db.insertCardReport(await gzip(JSON.stringify(report)), this.cfg.reportsKeep);
    this.log.info(`card report ${number} filed`);
    this.reply(c, m, { t: 'cardReported', number });
  }

  /** Test helper. */
  roomById(id: string): GameRoom | undefined { return this.rooms.get(id); }
}
