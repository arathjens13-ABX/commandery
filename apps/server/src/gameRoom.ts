import { ladderKind, turnOwners, type BotLevel, type BotPace, type BotStep, type ClockState, type DeckList, type FormatId, type GameInput, type GameResult, type GameSummary, type GameVariant, type PlayerId, type RatingChange, type ServerMsg } from '@commandery/shared';
import type { Config } from './config.js';
import type { Db, GameRow, StoredSeat } from './db.js';
import type { EngineAdapter } from './engine/adapter.js';
import type { CardStore } from './cards/store.js';
import type { Game, GameConfig, InputResult, RecordedInput } from './engine/types.js';
import { sharedPace, worthAPause } from './botPace.js';
import { applyRatings } from './ladder.js';
import { Journal, type BusyKind, type LiveState, type Rebuilt, type ResumePlan } from './journal.js';
import type { LiveReportState } from './reports.js';
import { errMsg, randHex, rint, type Logger } from './util.js';

export interface RoomSeat {
  id: PlayerId;
  name: string;
  bot: boolean;
  level?: BotLevel;
  userId?: string;
  deck: DeckList;
  preconId?: string;
}

export interface RoomDeps {
  cfg: Config;
  adapter: EngineAdapter;
  db: Db;
  store: CardStore;
  log: Logger;
  send(userId: string, msg: ServerMsg): void;
  isOnline(userId: string): boolean;
  paceOf(userId: string): BotPace;
  onChange(room: GameRoom): void;
  onFinished(room: GameRoom, aborted: boolean): void;
}

export interface RoomParams {
  format: FormatId;
  rated: boolean;
  bracket: 1 | 2 | 3 | 4 | 5 | null;
  seats: RoomSeat[];
  tableId?: string;
  source: 'table' | 'queue' | 'challenge' | 'sim';
  simulated?: boolean;
  variant?: { kind: GameVariant; archenemy?: string };
  randomDecks?: boolean;
  opening?: Record<PlayerId, string[]>;
}

export type InputOutcome = { ok: true } | { ok: false; code: 'stale' | 'not_your_turn' | 'illegal' | 'not_found' | 'internal' | 'rate_limited'; message: string };

const codeFor = (err: string): 'stale' | 'not_your_turn' | 'illegal' =>
  /stale/i.test(err) ? 'stale' : /not your|not the player|wrong player|not awaited|not pending/i.test(err) ? 'not_your_turn' : 'illegal';

/** One game's turn of a long loop, before the others go on */
const SLICE_MS = 40;
/** How often a long loop shows its progress */
const SLOW_UNDO_MS = 250;
const BUSY_PUSH_MS = 500;

interface ClockRun { player: PlayerId; decisionId: number; startedAt: number; allowance: number; bankAtStart: number; bot: boolean }

export class GameRoom {
  readonly id: string;
  readonly format: FormatId;
  readonly rated: boolean;
  private ratedPlayers: string[] = [];
  get variantKind(): GameVariant | undefined { return this.config?.variant?.kind; }
  readonly bracket: GameParamsBracket;
  readonly seats: RoomSeat[];
  readonly tableId?: string;
  readonly source: RoomParams['source'];
  readonly simulated: boolean;
  readonly randomDecks: boolean;
  /** Guided first game */
  readonly guided: boolean;
  readonly startedAt = Date.now();
  readonly spectators = new Set<string>();
  readonly eliminated = new Set<PlayerId>();
  readonly left = new Set<PlayerId>();
  private noHumansSince = 0;
  state: 'running' | 'finished' = 'running';
  /** Password-protected table game */
  isPrivate = false;
  turn = 1;
  finishedAt = 0;
  lastResult: GameResult | null = null;
  lastRatingChanges: Record<string, RatingChange> = {};

  private game: Game;
  private bank: Record<PlayerId, number> = {};
  private timeouts: Record<PlayerId, number> = {};
  private lastStops: Record<PlayerId, string> = {};
  private lastStopsAt: Record<PlayerId, number> = {};
  private connected: Record<PlayerId, boolean> = {};
  private disconnectedSince: Record<PlayerId, number> = {};
  private clock: ClockRun | null = null;
  private lastPushed = -1;
  private pushTimer: NodeJS.Timeout | null = null;
  private botTimer: NodeJS.Timeout | null = null;
  /** Step by step */
  private step: BotStep | null = null;
  private stepId = 0;
  private stepTimer: NodeJS.Timeout | null = null;
  private seenLog = 0;
  private playOutTurn = 0;
  private stepAway = false;
  private clockTimer: NodeJS.Timeout | null = null;
  private tick: NodeJS.Timeout | null = null;
  private journal: Journal;
  private pausedSince = 0;
  private slackUntil = 0;
  private resumeNote: { text: string; rewound: boolean; to: Set<PlayerId> } | null = null;
  private plainBotMove = false;
  private workTimer: NodeJS.Immediate | null = null;
  private busyPushAt = 0;
  /** Sent while a long loop was running */
  private later: (() => void)[] = [];
  private botFailStreak = 0;
  private started = false;
  private vOff = 0;
  private undone: { at: number; inputs: RecordedInput[] }[] = [];
  private abortReason?: string;
  private lastUndoAsk: Record<PlayerId, number> = {};
  /** Long games take a while to rewind */
  private undoRestUntil = 0;
  private undo: { by: PlayerId; back: boolean; at: number; cut: number; waiting: Set<PlayerId>; timer: NodeJS.Timeout } | null = null;

  private constructor(private deps: RoomDeps, id: string, params: RoomParams, game: Game, rated: boolean, private config?: GameConfig) {
    this.id = id;
    this.format = params.format;
    this.rated = rated;
    this.bracket = params.bracket;
    this.seats = params.seats;
    this.tableId = params.tableId;
    this.source = params.source;
    this.simulated = !!params.simulated;
    this.randomDecks = !!params.randomDecks;
    this.guided = !!config?.opening;
    this.game = game;
    if (!this.simulated) game.setSlice?.(SLICE_MS);
    for (const s of this.seats) {
      this.bank[s.id] = deps.cfg.clockBankMs;
      this.timeouts[s.id] = 0;
      this.connected[s.id] = s.bot ? true : deps.isOnline(s.userId!);
    }
    this.journal = new Journal(deps.db, deps.log, id, () => this.liveState());
  }

  private liveState(): LiveState {
    return { bank: this.bank, left: [...this.left], ver: this.ver(), turn: this.turn, source: this.source, ...(this.tableId ? { tableId: this.tableId } : {}), ...(this.randomDecks ? { randomDecks: true } : {}) };
  }

  private act<T>(kind: BusyKind, fn: () => T, input?: unknown): T {
    return this.journal.run(kind, () => this.game, fn, input);
  }

  static create(deps: RoomDeps, params: RoomParams): GameRoom {
    const { adapter, db, cfg, store } = deps;
    const id = `g${randHex(5)}`;
    const ratedPlayers = params.seats.filter((s) => !s.bot && db.userById(s.userId!)?.registered).map((s) => s.userId!);
    const rated = params.rated && !params.simulated && params.seats.every((s) => !s.bot) && ratedPlayers.length >= 2;
    const seed = randHex(16);
    const seatCfgs = params.seats.map((s) => {
      const { commanders, library } = adapter.resolveDeck(s.deck);
      return { id: s.id, name: s.name, commanders, library, bot: !!s.bot };
    });
    const variant = params.variant && !rated ? { kind: params.variant.kind, ...(params.variant.kind === 'archenemy' && params.variant.archenemy ? { archenemy: params.variant.archenemy } : {}) } : undefined;
    const order = params.opening && !rated ? { randomizeFirst: false, opening: params.opening } : { randomizeFirst: true };
    const config: GameConfig = { gameId: id, format: params.format, seed, rated, seats: seatCfgs, ...order, cards: adapter.cards, ...(variant ? { variant } : {}) };
    const game = adapter.createGame(config);
    const stored: StoredSeat[] = params.seats.map((s) => ({
      id: s.id, name: s.name, bot: s.bot, ...(s.level ? { level: s.level } : {}), userId: s.userId, preconId: s.preconId,
      deck: { name: s.deck.name, format: s.deck.format, commanders: store.commanderNames(s.deck), cards: s.deck.cards },
    }));
    db.insertGame({
      id, format: params.format, rated: rated ? 1 : 0, bracket: params.bracket, pod_size: params.seats.length, seed,
      engine: adapter.name, engine_version: adapter.version, card_db_version: store.version, seats: JSON.stringify(stored),
      config: JSON.stringify({ ...order, ...(variant ? { variant } : {}) }), started_at: Date.now(), simulated: params.simulated ? 1 : 0, build: cfg.buildSha,
      bots: params.seats.filter((s) => s.bot).length,
    });
    const room = new GameRoom(deps, id, params, game, rated, config);
    room.ratedPlayers = ratedPlayers;
    return room;
  }

  static resume(deps: RoomDeps, row: GameRow, config: GameConfig, live: LiveState, plan: ResumePlan, { game, cut }: Rebuilt): GameRoom {
    const { tookBack, crashed } = plan;
    const seats = (JSON.parse(row.seats) as StoredSeat[]).map((s): RoomSeat => ({
      id: s.id, name: s.name, bot: s.bot, level: s.level, preconId: s.preconId, deck: s.deck,
      ...(s.bot ? {} : { userId: s.userId ?? s.id }),
    }));
    const rated = !!row.rated && cut === null;
    const params: RoomParams = { format: row.format as FormatId, rated, bracket: row.bracket as RoomParams['bracket'], seats, tableId: live.tableId, source: live.source, randomDecks: live.randomDecks };
    const room = new GameRoom(deps, row.id, params, game, rated, config);
    room.ratedPlayers = seats.filter((s) => !s.bot && deps.db.userById(s.userId!)?.registered).map((s) => s.userId!);
    room.isPrivate = !!row.private;
    Object.assign(room.bank, live.bank);
    for (const id of live.left) room.left.add(id);
    room.vOff = live.ver + 1 - game.version();
    room.turn = Math.max(1, game.view(null).turn);
    room.pausedSince = Date.now();
    const next = game.pending()?.player;
    room.plainBotMove = tookBack && seats.some((s) => s.bot && s.id === next);
    let text = 'The server restarted. Your game goes on where you left it.';
    if (cut !== null) {
      const where = room.turn < live.turn ? `went back from turn ${live.turn} to turn ${room.turn}` : 'went back a few moves';
      text = `The server restarted with an update that changes how something in this game works, so the game ${where}.${row.rated ? ' It is no longer rated.' : ''}`;
    } else if (tookBack) text = 'The server stopped while working out the latest move, so that move was taken back. If this game stops the server again, it will be ended.';
    room.resumeNote = { text, rewound: cut !== null || tookBack, to: new Set(room.humans().map((s) => s.id)) };
    deps.db.resumedGame(row.id, deps.cfg.buildSha, rated);
    if (crashed) room.undone = [{ at: game.inputLog().length, inputs: [crashed] }]; // for card reports
    room.seenLog = room.lastLog();
    room.journal.resume(game, Math.min(plan.kept, cut ?? plan.kept));
    return room;
  }

  // ------------------------------------------------------------- lookups ----
  seatOf(userId: string): RoomSeat | undefined { return this.seats.find((s) => s.userId === userId); }
  humans(): RoomSeat[] { return this.seats.filter((s) => !s.bot); }
  isOut(pid: PlayerId): boolean {
    if (this.eliminated.has(pid)) return true;
    try {
      const st = this.game.view(null).players.find((p) => p.id === pid)?.status;
      if (st && st !== 'playing') { this.eliminated.add(pid); return true; }
    } catch { /* ignore */ }
    return false;
  }
  isPlaying(userId: string): boolean {
    const seat = this.seatOf(userId);
    return !!seat && this.state === 'running' && !this.left.has(seat.id) && !this.isOut(seat.id);
  }
  leave(userId: string): boolean {
    const seat = this.seatOf(userId);
    if (!seat) return false;
    if (this.state === 'running' && !this.isOut(seat.id)) return false;
    this.left.add(seat.id);
    this.journal.touch();
    this.removeSpectator(userId);
    this.checkAbandoned(true);
    return true;
  }
  checkAbandoned(now = false): void {
    if (this.state !== 'running' || this.simulated) return;
    const humans = this.humans();
    if (humans.length === 0) return;
    if (this.pausedSince && Date.now() - this.pausedSince < this.deps.cfg.resumeWaitMs) return;
    const active = humans.filter((s) => !this.left.has(s.id) && !this.isOut(s.id));
    if (active.length > 0) {
      if (active.some((s) => this.connected[s.id])) { this.noHumansSince = 0; return; }
      if (!this.noHumansSince) this.noHumansSince = Date.now();
      if (!this.pausedSince && Date.now() - this.noHumansSince < this.deps.cfg.abandonGameMs) return;
    } else if (!now && humans.some((s) => !this.left.has(s.id) && this.connected[s.id])) {
      if (!this.noHumansSince) this.noHumansSince = Date.now();
      if (Date.now() - this.noHumansSince < this.deps.cfg.abandonGameMs) return;
    }
    void now;
    this.deps.log.info(`game ${this.id}: no human players left, ending unrated`);
    this.finish(true, 'abandoned', true);
  }
  isAlive(pid: PlayerId): boolean { return this.state === 'running' && !this.eliminated.has(pid); }

  private turnVersion = -1;
  /** Turn number for the Live games list */
  private liveTurn(): number {
    if (this.state === 'running') {
      try {
        const v = this.ver();
        if (v !== this.turnVersion) { this.turnVersion = v; this.turn = Math.max(this.turn, this.game.view(null).turn); }
      } catch { /* keep the last known turn */ }
    }
    return Math.max(1, this.turn);
  }

  summary(): GameSummary {
    return {
      id: this.id, format: this.format, turn: this.liveTurn(), spectators: this.spectators.size, rated: this.rated, bracket: this.bracket,
      players: this.seats.map((s) => ({ id: s.id, name: s.name, commanders: this.deps.store.commanderNames(s.deck) })),
    };
  }

  gameChatAudience(): string[] {
    if (this.state !== 'running') return [];
    return this.humans().filter((s) => !this.eliminated.has(s.id)).map((s) => s.userId!);
  }
  spectateChatAudience(): string[] {
    const out = new Set<string>(this.spectators);
    for (const s of this.humans()) if (this.state === 'finished' || this.eliminated.has(s.id)) out.add(s.userId!);
    return [...out];
  }

  // --------------------------------------------------------------- start ----
  start(table?: unknown): void {
    if (this.started) return;
    this.started = true;
    if (this.pausedSince) {
      if (this.humans().some((s) => this.connected[s.id])) this.unpause();
    } else {
      this.journal.start(this.game, table);
      for (const s of this.humans()) this.deps.send(s.userId!, { t: 'gameStart', gameId: this.id, spectating: false });
    }
    this.tick = setInterval(() => this.onTick(), 1000);
    this.tick.unref?.();
    this.afterChange();
    this.flush(true);
  }

  private unpause(): void {
    this.pausedSince = 0;
    this.noHumansSince = 0;
    this.slackUntil = Date.now() + this.deps.cfg.resumeSlackMs;
    for (const s of this.humans()) if (!this.connected[s.id]) this.disconnectedSince[s.id] = Date.now();
  }

  private sendResumeNote(seat: RoomSeat): void {
    const n = this.resumeNote;
    if (!n || !this.connected[seat.id] || this.left.has(seat.id) || !n.to.delete(seat.id)) return;
    this.deps.send(seat.userId!, { t: 'gameResumed', gameId: this.id, text: n.text, rewound: n.rewound });
    const room = this.isOut(seat.id) ? 'spectate' : 'game';
    this.deps.send(seat.userId!, { t: 'chat', room: `${room}:${this.id}`, from: 'System', text: n.text, ts: Date.now(), system: true });
  }

  // --------------------------------------------------------------- input ----
  handleInput(userId: string, input: GameInput, version: number): InputOutcome {
    if (this.state !== 'running') return { ok: false, code: 'not_found', message: 'This game is over.' };
    const seat = this.seatOf(userId);
    if (!seat) return { ok: false, code: 'illegal', message: 'You are not a player in this game.' };
    const pid = seat.id;
    if (this.game.busy?.()) {
      if (input.type !== 'concede' && input.type !== 'setStops') return this.stale(userId);
      this.later.push(() => { if (this.state === 'running') this.handleInput(userId, input, version); });
      return { ok: true };
    }
    let r: InputResult;
    try {
      switch (input.type) {
        case 'respond': {
          if (version !== this.ver()) return this.stale(userId);
          const seen = this.step ? this.lastLog() : 0;
          r = this.act('input', () => this.game.respond(pid, input.decisionId, input.response), { ...input, player: pid });
          if (r.ok && seen) { this.endStep(); this.seenLog = seen; }
          if (r.ok) { this.timeouts[pid] = 0; this.stepAway = false; }
          break;
        }
        case 'manual':
          if (version !== this.ver()) return this.stale(userId);
          r = this.act('input', () => this.game.manual(pid, input.op), { ...input, player: pid });
          break;
        case 'setStops': {
          const key = JSON.stringify(input.stops);
          if (this.lastStops[pid] === key) return { ok: true };
          const t = Date.now();
          if (t - (this.lastStopsAt[pid] ?? 0) < this.deps.cfg.setStopsMinMs) return { ok: false, code: 'rate_limited', message: 'You are changing stops too fast.' };
          r = this.act('input', () => this.game.setStops(pid, input.stops), { ...input, player: pid });
          if (r.ok) { this.lastStops[pid] = key; this.lastStopsAt[pid] = t; }
          break;
        }
        case 'concede':
          r = this.act('input', () => this.game.concede(pid), { ...input, player: pid });
          break;
        default:
          return { ok: false, code: 'illegal', message: 'Unknown input.' };
      }
    } catch (e) {
      this.abort(`engine error: ${errMsg(e)}`);
      return { ok: false, code: 'internal', message: 'The game hit an internal error and was aborted (unrated).' };
    }
    if (!r.ok) return { ok: false, code: codeFor(r.error), message: r.error };
    this.afterChange();
    return { ok: true };
  }

  private stale(userId: string): InputOutcome {
    this.sendView(userId);
    return { ok: false, code: 'stale', message: 'Your view was out of date; the latest state has been sent.' };
  }

  private ver(): number {
    return this.game.version() + this.vOff;
  }
  private viewFor(pid: PlayerId | null) {
    const v = this.game.view(pid);
    const back = pid ? this.backToMain(pid) : null;
    if (!this.vOff && !this.randomDecks && !this.guided && !back) return v;
    return { ...v, ...(back ? { backToMain: back.ask ? 'ask' as const : 'now' as const } : {}), version: v.version + this.vOff, ...(this.guided ? { guided: true } : {}), ...(this.randomDecks ? { dealt: Object.fromEntries(this.seats.map((s) => [s.id, s.deck.name])) } : {}) };
  }

  // ---------------------------------------------------------------- undo ----
  private others(pid: PlayerId): PlayerId[] {
    return this.humans().filter((h) => h.id !== pid && !this.isOut(h.id) && !this.left.has(h.id)).map((h) => h.id);
  }
  private backToMain(pid: PlayerId): { at: number; ask: boolean } | null {
    if (this.rated || this.state !== 'running' || !this.config || !this.deps.adapter.replayGame) return null;
    const e = this.game.mainExit?.();
    return e?.player === pid ? { at: e.at, ask: !e.quiet && this.others(pid).length > 0 } : null;
  }

  undoAction(userId: string, action: 'request' | 'back' | 'allow' | 'deny' | 'cancel'): InputOutcome {
    if (this.state !== 'running') return { ok: false, code: 'not_found', message: 'This game is over.' };
    const seat = this.seatOf(userId);
    if (!seat || this.isOut(seat.id)) return { ok: false, code: 'illegal', message: 'You are not playing in this game.' };
    if (action === 'request' || action === 'back') {
      if (this.rated) return { ok: false, code: 'illegal', message: 'Undo is not available in rated games.' };
      if (this.undo) return { ok: false, code: 'illegal', message: 'An undo request is already waiting for an answer.' };
      if (!this.deps.adapter.replayGame || !this.config) return { ok: false, code: 'illegal', message: 'This server cannot rewind games.' };
      const others = this.others(seat.id);
      const main = action === 'back' ? this.backToMain(seat.id) : null;
      if (action === 'back' && !main) return { ok: false, code: 'illegal', message: 'You can only go back to your main phase before you declare attackers.' };
      const key = `${seat.id}:${action}`;
      if (others.length && Date.now() - (this.lastUndoAsk[key] ?? 0) < 10_000) return { ok: false, code: 'rate_limited', message: 'Wait a few seconds before asking to undo again.' };
      if (Date.now() < this.undoRestUntil) return { ok: false, code: 'rate_limited', message: 'The game is still catching up. Try again in a moment.' };
      const log = this.game.inputLog();
      let cut = main ? main.at : -1;
      for (let i = log.length - 1; cut < 0 && i >= 0; i--) {
        const x = log[i]!;
        if (x.player === seat.id && (x.type === 'respond' || x.type === 'manual')) cut = i;
      }
      if (cut < 0) return { ok: false, code: 'illegal', message: 'You have not done anything that can be undone yet.' };
      this.lastUndoAsk[key] = Date.now();
      const waiting = new Set(main && !main.ask ? [] : others);
      const timer = setTimeout(() => this.endUndo('expired'), this.deps.cfg.undoTimeoutMs ?? 30_000);
      this.undo = { by: seat.id, back: !!main, at: Date.now(), cut, waiting, timer };
      if (!waiting.size) return this.applyUndo();
      this.broadcastUndo();
      return { ok: true };
    }
    const u = this.undo;
    if (!u) return { ok: false, code: 'illegal', message: 'There is no undo request.' };
    if (action === 'cancel') {
      if (u.by !== seat.id) return { ok: false, code: 'illegal', message: 'Only the player who asked can cancel it.' };
      this.endUndo('cancelled');
      return { ok: true };
    }
    if (!u.waiting.has(seat.id)) return { ok: false, code: 'illegal', message: 'You are not being asked about this undo.' };
    if (action === 'deny') {
      this.endUndo('denied', seat.name);
      return { ok: true };
    }
    u.waiting.delete(seat.id);
    if (u.waiting.size === 0) return this.applyUndo();
    this.broadcastUndo();
    return { ok: true };
  }

  private nameOf(pid: PlayerId): string {
    return this.seats.find((s) => s.id === pid)?.name ?? pid;
  }

  private broadcastUndo(outcome?: 'done' | 'denied' | 'expired' | 'cancelled', who?: string, back = !!this.undo?.back): void {
    const u = this.undo;
    const msg: ServerMsg = {
      t: 'undo', gameId: this.id,
      state: u ? { by: u.by, byName: this.nameOf(u.by), waitingOn: [...u.waiting], waitingNames: [...u.waiting].map((p) => this.nameOf(p)), expiresAt: u.at + this.deps.cfg.undoTimeoutMs, ...(u.back ? { back: true } : {}) } : null,
      outcome, who, ...(back ? { back: true } : {}),
    };
    for (const s of this.humans()) if (this.connected[s.id] && !this.left.has(s.id)) this.deps.send(s.userId!, msg);
  }

  private endUndo(outcome: 'denied' | 'expired' | 'cancelled', who?: string): void {
    if (!this.undo) return;
    const { back } = this.undo;
    clearTimeout(this.undo.timer);
    this.undo = null;
    this.broadcastUndo(outcome, who, back);
  }

  private applyUndo(): InputOutcome {
    const u = this.undo!;
    clearTimeout(u.timer);
    this.undo = null;
    const log = this.game.inputLog();
    const keep = [...log.slice(0, u.cut), ...log.slice(u.cut + 1).filter((x) => x.type === 'setStops' || x.type === 'concede')];
    let next: Game;
    const t0 = Date.now();
    try {
      next = this.act('undo', () => this.deps.adapter.replayGame!(this.config!, keep));
    } catch (e) {
      this.deps.log.error(`undo replay failed in ${this.id}: ${errMsg(e)}`);
      this.broadcastUndo();
      return { ok: false, code: 'internal', message: 'The game could not be rewound; nothing changed.' };
    }
    const took = Date.now() - t0;
    if (took > SLOW_UNDO_MS) this.undoRestUntil = Date.now() + 2 * took;
    this.undone = [...this.undone, { at: u.cut, inputs: log.slice(u.cut) }].slice(-3);
    const before = this.ver();
    this.settle();
    this.game = next;
    next.setSlice?.(SLICE_MS);
    this.vOff = before + 1 - next.version();
    this.endStep();
    this.playOutTurn = 0;
    this.clock = null;
    this.clearClockTimer();
    this.lastPushed = -1;
    this.journal.rewrite(next, u.cut);
    this.broadcastUndo('done', this.nameOf(u.by), u.back);
    this.afterChange();
    this.flush(true);
    return { ok: true };
  }

  // ---------------------------------------------------------- state sync ----
  /** Call after ANY state change. */
  private afterChange(): void {
    if (this.state !== 'running') return;
    let over = false;
    try { over = this.game.isOver(); } catch (e) { this.abort(`engine error: ${errMsg(e)}`); return; }
    if (over) { this.finish(false); return; }
    if (this.undo?.back && !this.game.busy?.() && this.backToMain(this.undo.by)?.at !== this.undo.cut) this.endUndo('cancelled');
    if (this.game.busy?.()) this.scheduleWork();
    else if (this.later.length) for (const f of this.later.splice(0)) f();
    if (this.state !== 'running') return;
    try { this.syncClock(); } catch (e) { this.abort(`engine error: ${errMsg(e)}`); return; }
    this.scheduleBot();
    if (this.started) this.schedulePush();
    this.checkAbandoned();
    if (this.state !== 'running') return;
    this.deps.onChange(this);
  }

  private schedulePush(): void {
    if (this.pushTimer) return;
    const busy = !!this.game.busy?.();
    if (busy && Date.now() - this.busyPushAt < BUSY_PUSH_MS) return;
    if (busy) this.busyPushAt = Date.now();
    this.pushTimer = setTimeout(() => { this.pushTimer = null; this.flush(false); }, 16);
  }

  /** Long loops */
  private scheduleWork(): void {
    if (this.workTimer) return;
    this.workTimer = setImmediate(() => {
      this.workTimer = null;
      if (this.state !== 'running') return;
      try { this.act('work', () => this.game.work?.()); } catch (e) { this.abort(`engine error: ${errMsg(e)}`); return; }
      if (this.game.busy?.()) { this.schedulePush(); this.scheduleWork(); } else this.afterChange();
    });
  }

  private clockState(): ClockState {
    const bots = this.seats.some((s) => s.bot) ? { pace: this.pace(), ...(this.step ? { step: this.step } : {}) } : {};
    if (this.guided) return { running: null, deadlineTs: null, bankMs: {}, connected: { ...this.connected }, ...bots };
    const c = this.clock && !this.clock.bot ? this.clock : null;
    return {
      running: c ? c.player : null,
      deadlineTs: c ? c.startedAt + c.allowance + c.bankAtStart : null,
      bankMs: { ...this.bank },
      connected: { ...this.connected },
      ...bots,
    };
  }

  private flush(force: boolean): void {
    if (this.state === 'finished' && !force) return;
    try {
      const v = this.ver();
      if (v === this.lastPushed && !force) return;
      this.lastPushed = v;
      const clock = this.clockState();
      this.act('view', () => {
        const pub = this.viewFor(null);
        this.turn = Math.max(this.turn, pub.turn);
        for (const p of pub.players) if (p.status !== 'playing') this.eliminated.add(p.id);
        for (const s of this.humans()) {
          if (!this.connected[s.id] || this.left.has(s.id)) continue;
          this.sendResumeNote(s);
          this.deps.send(s.userId!, { t: 'gameView', gameId: this.id, view: this.viewFor(s.id), clock });
        }
        for (const u of this.spectators) this.deps.send(u, { t: 'gameView', gameId: this.id, view: pub, clock });
      });
    } catch (e) {
      if (this.state === 'running') this.abort(`engine error: ${errMsg(e)}`);
    }
  }

  sendView(userId: string): void {
    try {
      const seat = this.seatOf(userId);
      if (!seat && !this.spectators.has(userId)) return;
      if (seat) this.sendResumeNote(seat);
      this.deps.send(userId, { t: 'gameView', gameId: this.id, view: this.act('view', () => this.viewFor(seat ? seat.id : null)), clock: this.clockState() });
    } catch (e) {
      this.deps.log.error(`sendView failed: ${errMsg(e)}`);
    }
  }

  private broadcastClock(): void {
    const msg: ServerMsg = { t: 'clock', gameId: this.id, clock: this.clockState() };
    for (const s of this.humans()) if (this.connected[s.id]) this.deps.send(s.userId!, msg);
    for (const u of this.spectators) this.deps.send(u, msg);
  }

  addSpectator(userId: string): void {
    this.spectators.add(userId);
    this.deps.send(userId, { t: 'gameStart', gameId: this.id, spectating: true });
    try {
      this.deps.send(userId, { t: 'gameView', gameId: this.id, view: this.viewFor(null), clock: this.clockState() });
    } catch (e) {
      this.deps.log.error(`spectate view failed: ${errMsg(e)}`);
    }
    this.deps.onChange(this);
  }
  removeSpectator(userId: string): void {
    if (this.spectators.delete(userId)) this.deps.onChange(this);
  }

  setConnected(userId: string, on: boolean): void {
    const seat = this.seatOf(userId);
    if (!seat) return;
    this.connected[seat.id] = on;
    if (on) delete this.disconnectedSince[seat.id];
    else this.disconnectedSince[seat.id] = Date.now();
    if (on && this.pausedSince && this.state === 'running') {
      this.unpause();
      this.afterChange();
    }
    if (this.state === 'running') this.broadcastClock();
  }

  // ---------------------------------------------------------------- clock ----
  private settle(): void {
    const c = this.clock;
    if (!c || c.bot) return;
    const charge = Math.max(0, Date.now() - c.startedAt - c.allowance);
    this.bank[c.player] = Math.max(0, c.bankAtStart - charge);
  }

  private syncClock(): void {
    if (this.pausedSince) return;
    const p = this.game.pending();
    if (!p) {
      this.settle();
      this.clock = null;
      this.clearClockTimer();
      return;
    }
    if (this.clock && this.clock.decisionId === p.decision.id && this.clock.player === p.player) return;
    this.settle();
    this.clearClockTimer();
    const seat = this.seats.find((s) => s.id === p.player);
    const bot = !seat || seat.bot;
    const allowance = (this.guided ? this.deps.cfg.guidedDecisionMs : this.deps.cfg.clockDecisionMs) + Math.max(0, this.slackUntil - Date.now());
    this.clock = { player: p.player, decisionId: p.decision.id, startedAt: Date.now(), allowance, bankAtStart: this.bank[p.player] ?? 0, bot };
    if (!bot && !this.simulated) {
      const ms = allowance + this.clock.bankAtStart;
      const did = p.decision.id;
      this.clockTimer = setTimeout(() => this.onClockExpired(did), ms);
      this.clockTimer.unref?.();
    }
  }

  private clearClockTimer(): void {
    if (this.clockTimer) clearTimeout(this.clockTimer);
    this.clockTimer = null;
  }

  private onClockExpired(decisionId: number): void {
    this.clockTimer = null;
    if (this.state !== 'running') return;
    const c = this.clock;
    if (!c || c.decisionId !== decisionId || c.bot) return;
    this.bank[c.player] = 0;
    this.timeouts[c.player] = (this.timeouts[c.player] ?? 0) + 1;
    this.clock = null;
    const pid = c.player;
    try {
      const r = this.act('input', () => this.game.timeoutDefault(), { type: 'timeout', player: pid });
      if (!r.ok) throw new Error(`timeoutDefault rejected: ${r.error}`);
      if (this.timeouts[pid]! >= this.deps.cfg.maxConsecutiveTimeouts && !this.game.isOver()) {
        this.deps.log.info(`game ${this.id}: ${pid} auto-conceded after ${this.timeouts[pid]} timeouts`);
        this.act('input', () => this.game.concede(pid), { type: 'concede', player: pid });
      }
    } catch (e) {
      this.abort(`engine error: ${errMsg(e)}`);
      return;
    }
    this.afterChange();
  }

  private onTick(): void {
    if (this.state !== 'running') return;
    this.checkAbandoned();
    if (this.state !== 'running') return;
    if (this.step && (this.pace() !== 'step' || this.step.player !== this.watchers()[0]?.id)) this.paceChanged();
    const t = Date.now();
    for (const s of this.humans()) {
      const since = this.disconnectedSince[s.id];
      if (since !== undefined && !this.eliminated.has(s.id) && this.bank[s.id]! <= 0 && t - since >= this.deps.cfg.disconnectConcedeMs) {
        this.deps.log.info(`game ${this.id}: ${s.id} auto-conceded (disconnected, empty bank)`);
        delete this.disconnectedSince[s.id];
        try {
          this.act('input', () => this.game.concede(s.id), { type: 'concede', player: s.id });
        } catch (e) {
          this.abort(`engine error: ${errMsg(e)}`);
          return;
        }
        this.afterChange();
        if (this.state !== 'running') return;
      }
    }
  }

  // ----------------------------------------------------------------- bots ----
  private scheduleBot(): void {
    if (this.botTimer || this.simulated || this.pausedSince) return;
    const p = this.game.pending();
    if (!p) return;
    const pace = this.pace();
    if (!this.seats.find((s) => s.id === p.player)?.bot) {
      if (pace === 'step' && this.lastPlayBeforeYou()) return;
      this.endStep();
      if (pace === 'relaxed' || pace === 'step') this.seenLog = this.lastLog();
      return;
    }
    if (this.step && pace === 'step' && this.step.player === this.watchers()[0]?.id) return;
    this.endStep();
    const delay = this.botDelay(pace);
    if (delay === null) return;
    this.botTimer = setTimeout(() => { this.botTimer = null; this.botMove(); }, delay);
    this.botTimer.unref?.();
  }

  /** null: waits for Next */
  private botDelay(pace: BotPace): number | null {
    const { botMinMs, botMaxMs, botRelaxedMs } = this.deps.cfg;
    const base = botMaxMs <= 0 ? 0 : rint(botMinMs, Math.max(botMinMs, botMaxMs));
    const usual = base * (this.guided ? 2 : 1);
    if (pace === 'fast') return Math.round(base * 0.3);
    if (pace === 'normal') return usual;
    const news = this.newsTurn();
    if (pace === 'relaxed') {
      if (!news) return usual;
      this.seenLog = this.lastLog();
      return Math.max(usual, botMaxMs <= 0 ? 0 : botRelaxedMs);
    }
    if (this.stepAway || (this.playOutTurn && this.playOutTurn === this.liveTurn())) {
      this.seenLog = this.lastLog();
      return usual;
    }
    this.playOutTurn = 0;
    if (!news) return Math.round(base * 0.2);
    this.startStep(news);
    return null;
  }

  private startStep(turn: number): void {
    this.endStep();
    this.step = { id: ++this.stepId, player: this.watchers()[0]!.id, since: this.seenLog, turn };
    this.stepTimer = setTimeout(() => { this.stepAway = true; this.endStep(); this.afterChange(); this.broadcastClock(); }, this.deps.cfg.botStepMs);
    this.stepTimer.unref?.();
  }

  /** The bots ended their turn with a play, and now it is yours */
  private lastPlayBeforeYou(): boolean {
    if (this.stepAway) return false;
    const news = this.newsTurn();
    if (!news || news === this.liveTurn() || news === this.playOutTurn) return false;
    if (this.step?.turn !== news || this.step.since !== this.seenLog) this.startStep(news);
    return true;
  }

  /** The turn of the latest thing worth a pause, 0 if there is none */
  private newsTurn(): number {
    const people = new Set(this.humans().map((s) => s.id));
    const log = this.game.log(null);
    const fresh = log.filter((e) => e.seq > this.seenLog);
    if (!fresh.length || this.game.view(null).status !== 'playing') return 0;
    const whose = turnOwners(log);
    return fresh.filter((e) => worthAPause(e, people, whose.has(e.turn) && !people.has(whose.get(e.turn)!))).at(-1)?.turn ?? 0;
  }

  private lastLog(): number { return this.game.log(null).at(-1)?.seq ?? 0; }

  /** The people the bots keep pace with */
  private watchers(): RoomSeat[] {
    const here = this.humans().filter((s) => !this.left.has(s.id));
    const playing = here.filter((s) => !this.eliminated.has(s.id));
    return playing.length ? playing : here;
  }

  private pace(): BotPace { return sharedPace(this.watchers().map((s) => this.deps.paceOf(s.userId!))); }

  private endStep(): void {
    if (this.stepTimer) clearTimeout(this.stepTimer);
    this.stepTimer = null;
    this.step = null;
  }

  paceChanged(): void {
    if (this.state !== 'running') return;
    this.endStep();
    this.stepAway = false;
    this.playOutTurn = 0;
    if (this.botTimer) clearTimeout(this.botTimer);
    this.botTimer = null;
    this.seenLog = this.lastLog();
    this.scheduleBot();
    this.broadcastClock();
  }

  botStep(userId: string, id: number, go: 'next' | 'turn'): void {
    if (this.state !== 'running' || !this.step || this.step.id !== id || this.step.player !== this.seatOf(userId)?.id) return;
    if (go === 'turn') this.playOutTurn = this.step.turn;
    this.endStep();
    this.seenLog = this.lastLog();
    this.scheduleBot();
    this.broadcastClock();
  }

  private botMove(): boolean {
    if (this.state !== 'running') return false;
    const plain = this.plainBotMove;
    this.plainBotMove = false;
    try {
      const p = this.game.pending();
      if (!p || !this.seats.find((s) => s.id === p.player)?.bot) { this.afterChange(); return this.state === 'running'; }
      let ok = false;
      if (!plain) try {
        const t0 = performance.now();
        const r = this.act('bot', () => {
          const resp = this.deps.adapter.botRespond(this.game, p.player, this.seats.find((s) => s.id === p.player)?.level);
          const dt = performance.now() - t0;
          if (dt > 2000) this.deps.log.warn(`game ${this.id}: bot think time ${Math.round(dt)}ms exceeded the 2s cap`);
          return this.game.respond(p.player, p.decision.id, resp);
        });
        ok = r.ok;
        if (!r.ok) this.deps.log.warn(`game ${this.id}: bot response rejected: ${r.error}`);
      } catch (e) {
        this.deps.log.warn(`game ${this.id}: bot failed (${errMsg(e)}); using timeoutDefault`);
      }
      if (!ok) {
        const cur = this.game.pending();
        if (cur) {
          const r = this.act('bot', () => this.game.timeoutDefault());
          if (!r.ok) throw new Error(`timeoutDefault rejected: ${r.error}`);
        }
        if (!plain && ++this.botFailStreak > 25) throw new Error('bot keeps failing');
      } else this.botFailStreak = 0;
    } catch (e) {
      this.abort(`engine error: ${errMsg(e)}`);
      return false;
    }
    this.afterChange();
    return this.state === 'running';
  }

  runSync(maxInputs: number, concedeAtCap: boolean): 'finished' | 'discarded' {
    let n = 0;
    try {
      while (!this.isFinished() && !this.game.isOver()) {
        if (n++ >= maxInputs) {
          if (!concedeAtCap) { this.abort('input cap reached'); break; }
          const alive = this.seats.filter((s) => this.game.view(null).players.find((p) => p.id === s.id)?.status === 'playing');
          const keep = alive[rint(0, alive.length - 1)];
          for (const s of alive) if (s !== keep) this.game.concede(s.id);
          break;
        }
        if (!this.botMoveSync()) break;
      }
    } catch (e) {
      this.abort(`engine error: ${errMsg(e)}`);
    }
    if (!this.isFinished()) this.finish(false);
    return this.lastResult && !this.lastResult.reason.startsWith('Game aborted') ? 'finished' : 'discarded';
  }

  isFinished(): boolean { return this.state === 'finished'; }

  private botMoveSync(): boolean {
    const p = this.game.pending();
    if (!p) return false;
    let ok = false;
    try {
      const resp = this.deps.adapter.botRespond(this.game, p.player, this.seats.find((s) => s.id === p.player)?.level);
      ok = this.game.respond(p.player, p.decision.id, resp).ok;
    } catch { /* fall through to default */ }
    if (!ok) {
      const r = this.game.timeoutDefault();
      if (!r.ok) throw new Error(`timeoutDefault rejected: ${r.error}`);
      if (++this.botFailStreak > 25) throw new Error('bot keeps failing');
    } else this.botFailStreak = 0;
    return true;
  }

  // --------------------------------------------------------------- finish ----
  private stopTimers(): void {
    for (const t of [this.pushTimer, this.botTimer, this.clockTimer]) if (t) clearTimeout(t);
    this.pushTimer = this.botTimer = this.clockTimer = null;
    this.endStep();
    if (this.workTimer) clearImmediate(this.workTimer);
    this.workTimer = null;
    if (this.tick) clearInterval(this.tick);
    this.tick = null;
  }

  /** Engine error / unrecoverable problem */
  abort(reason: string): void {
    if (this.state === 'finished') return;
    this.deps.log.error(`game ${this.id} aborted: ${reason}`);
    this.abortReason = reason;
    this.finish(true, reason);
  }

  private finish(aborted: boolean, reason?: string, quiet = false): void {
    if (this.state === 'finished') return;
    if (this.undo) { clearTimeout(this.undo.timer); this.undo = null; }
    this.stopTimers();
    this.settle();
    this.flush(true);
    this.state = 'finished';
    this.finishedAt = Date.now();
    let result: GameResult | null = null;
    if (!aborted) {
      try { result = this.game.result(); } catch (e) { aborted = true; reason = `engine error: ${errMsg(e)}`; }
    }
    if (!result) {
      result = { winner: null, placements: [this.seats.map((s) => s.id)], turns: this.turn, abandoned: true, reason: quiet ? 'Game ended: no players left; unrated' : 'Game aborted due to an internal error; unrated' };
      if (!quiet) this.deps.log.error(`game ${this.id} abort details: ${reason ?? 'unknown'}`);
      aborted = true;
    }
    this.lastResult = result;
    let inputs = '[]';
    try { inputs = JSON.stringify(this.game.inputLog()); } catch { /* keep [] */ }
    // Anti-farming
    const n = this.seats.length;
    const minTurns = n * this.deps.cfg.ratedMinTurnsEach;
    const fullRating = result.turns >= minTurns;
    const lossOnly = !fullRating && result.turns >= n && !!result.winner;
    const ratedEffective = this.rated && !aborted && !this.simulated && (fullRating || lossOnly);
    let changes: Record<string, RatingChange> = {};
    try {
      this.deps.db.tx(() => {
        this.deps.db.finishGame(this.id, inputs, aborted ? { ...result!, aborted: true } : result!, aborted, ratedEffective);
        this.deps.db.liveEnd(this.id);
        if (!aborted) {
          const pod = this.seats.length;
          for (const s of this.humans()) {
            let place = result!.placements.findIndex((g) => g.includes(s.id)) + 1;
            if (place === 0) place = result!.placements.length + 1;
            this.deps.db.insertGamePlayer(this.id, s.userId!, place, pod, this.deps.store.commanderNames(s.deck), this.format, { won: result!.winner === s.id, bots: pod - this.humans().length, private: this.isPrivate });
          }
          if (ratedEffective) changes = applyRatings(this.deps.db, { id: this.id, format: this.format, kind: ladderKind(pod), podSize: pod, players: this.ratedPlayers, result: result!, lossOnly });
        }
      });
    } catch (e) {
      this.deps.log.error(`persisting game ${this.id} failed: ${errMsg(e)}`);
    }
    this.journal.close();
    this.lastRatingChanges = changes;
    if (aborted && !quiet) {
      for (const s of this.humans()) this.deps.send(s.userId!, { t: 'error', code: 'internal', message: result.reason });
      for (const u of this.spectators) this.deps.send(u, { t: 'error', code: 'internal', message: result.reason });
    }
    const over: ServerMsg = { t: 'gameOver', gameId: this.id, result, ratingChanges: changes };
    for (const s of this.humans()) this.deps.send(s.userId!, over);
    for (const u of this.spectators) this.deps.send(u, over);
    this.deps.onFinished(this, aborted);
    this.deps.onChange(this);
  }

  /** Server shutdown */
  shutdown(): void {
    if (this.state === 'running') {
      this.settle();
      this.journal.touch();
      this.journal.close();
    }
    this.stopTimers();
  }

  reportState(userId: string): LiveReportState {
    const seat = this.seatOf(userId);
    const get = <T>(fn: () => T, fallback: T): T => { try { return fn(); } catch { return fallback; } };
    return {
      inputs: get(() => [...this.game.inputLog()], []),
      engineVersion: get(() => this.game.version(), 0),
      versionOffset: this.vOff,
      view: get(() => this.viewFor(seat?.id ?? null), null),
      undone: this.undone,
      ...(this.abortReason ? { abortReason: this.abortReason } : {}),
    };
  }

  get engineGame(): Game { return this.game; }
}

type GameParamsBracket = RoomParams['bracket'];

export function replayable(row: Pick<GameRow, 'ended_at' | 'aborted' | 'result'>): boolean {
  return row.ended_at !== null && !!row.result && (!row.aborted || /no players left/i.test(row.result));
}

export function replayConfigFor(adapter: EngineAdapter, row: GameRow): GameConfig {
  const seats = JSON.parse(row.seats) as StoredSeat[];
  const extra = JSON.parse(row.config) as Pick<GameConfig, 'randomizeFirst' | 'variant' | 'opening'>;
  return {
    gameId: row.id, format: row.format as FormatId, seed: row.seed, rated: !!row.rated, randomizeFirst: extra.randomizeFirst, ...(extra.variant ? { variant: extra.variant } : {}), ...(extra.opening ? { opening: extra.opening } : {}),
    cards: adapter.cards,
    seats: seats.map((s) => {
      const { commanders, library } = adapter.resolveDeck({ name: s.deck.name, format: s.deck.format, commanders: s.deck.commanders, cards: s.deck.cards });
      return { id: s.id, name: s.name, commanders, library, bot: !!s.bot };
    }),
  };
}
