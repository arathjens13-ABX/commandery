// The public `Game` implementation
import type { PlayerId, Decision, DecisionResponse, GameView, GameResult, LogEntry, ManualOp, StopSettings } from '@commandery/shared';
import type { Game, GameConfig, InputResult, RecordedInput } from './api.js';
import type { G } from './core.js';
import { BREATHE, type Gen, type DecisionReq } from './util.js';
import { LOOP_NOTE, isBot } from './loopWatch.js';
import { buildGame, gameLoop } from './turn.js';
import { validateResponse } from './validate.js';
import { defaultResponse } from './defaults.js';
import { eliminate } from './sba.js';
import { actorFor } from './ops.js';
import { buildView, visibleLog } from './view.js';
import { legalActions, type ActionAux } from './cast.js';
import { checkManualPermission, execManual } from './manual.js';
import { checkpoint } from './priority.js';
import { during } from './why.js';
import { stateDigest } from './digest.js';
import { checkManualShape, checkResponseShape, checkStopsShape } from './shape.js';
import './index-registrations.js';

interface Pending {
  player: PlayerId;
  decision: Decision;
  aux: unknown;
}

export class GameImpl implements Game {
  readonly id: string;
  readonly format: GameConfig['format'];
  readonly g: G;
  private cfg: GameConfig;
  private root: Gen<void>;
  private sub: Gen<void> | null = null;
  private pend: Pending | null = null;
  private suspended: Pending | null = null;
  private inputs: RecordedInput[] = [];
  private ended = false;
  private sliceMs = 0;
  private sliceEnd = 0;
  private waiting = false;
  private left: { player: PlayerId; at: number; turn: number; seq: number; rng: string; quiet: boolean } | null = null;
  private readonly conceded = new Set<PlayerId>();

  constructor(cfg: GameConfig) {
    this.cfg = cfg;
    this.id = cfg.gameId;
    this.format = cfg.format;
    this.g = buildGame(cfg);
    this.root = gameLoop(this.g);
    this.drive(this.root, undefined, true);
  }

  // ------------------------------------------------------------------------------------------- pump
  private autoAnswer(req: DecisionReq): DecisionResponse | null {
    const pl = this.g.s.players.find((x) => x.id === req.player);
    const autoPick = pl?.stops.autoPick !== false;
    const say = (what: string): void => { this.g.log(`Auto: ${req.prompt} -> ${what}`, { kind: 'private', player: req.player, visibleTo: [req.player] }); };
    if (req.kind === 'chooseCards' && req.min === req.max && req.from.length === req.min && !req.cancellable) {
      if (autoPick && req.min > 0) say(req.from.map((id) => this.g.r(id)).join(', '));
      return { kind: 'cards', cards: [...req.from] };
    }
    if (req.kind === 'chooseCards' && req.from.length === 0) return { kind: 'cards', cards: [] };
    if (autoPick && req.kind === 'chooseCards' && !req.cancellable && req.min > 0 && req.from.length === req.min) {
      say(req.from.map((id) => this.g.r(id)).join(', '));
      return { kind: 'cards', cards: [...req.from] };
    }
    if (req.kind === 'chooseOption' && req.options.length === 1 && req.min === 1 && !req.options[0].disabled && !req.cancellable && req.purpose !== 'commanderZone' && req.purpose !== 'turnDraw') return { kind: 'options', ids: [req.options[0].id] };
    if (autoPick && req.kind === 'chooseOption' && !req.cancellable && req.min > 0 && !['commanderZone', 'optional', 'optionalTrigger', 'replacement', 'manualRequest', 'kicker', 'altCost', 'additionalCost', 'turnDraw', 'storeCounter'].includes(req.purpose)) {
      const enabled = req.options.filter((o) => !o.disabled);
      if (enabled.length === req.min && enabled.length > 0) {
        say(enabled.map((o) => o.label).join(', '));
        return { kind: 'options', ids: enabled.map((o) => o.id) };
      }
    }
    if (req.kind === 'arrange' && req.cards.length === 0) return { kind: 'arrange', piles: {} };
    if (req.kind === 'chooseNumber' && req.min === req.max) return { kind: 'number', value: req.min };
    if (req.kind === 'chooseMana' && (req.colors.length === 1 || req.amount <= 0)) return { kind: 'mana', mana: Array(Math.max(0, req.amount)).fill(req.colors[0]) };
    return null;
  }

  private drive(gen: Gen<void>, resp: DecisionResponse | undefined, isRoot: boolean): void {
    const g = this.g;
    let r = resp === undefined ? gen.next() : gen.next(resp);
    for (;;) {
      if (r.done) {
        if (isRoot) {
          this.pend = null;
          this.ended = true;
          if (!g.finished()) { g.s.status = 'finished'; }
        } else {
          this.sub = null;
          this.pend = this.suspended;
          this.suspended = null;
          this.refreshPending();
        }
        g.touch();
        return;
      }
      const req = r.value;
      if (req === BREATHE) {
        if (isRoot && this.sliceEnd && performance.now() > this.sliceEnd) { this.waiting = true; return; }
        r = gen.next(undefined as never);
        continue;
      }
      const rq = req as { min?: number; max?: number };
      if (typeof rq.min === 'number' && typeof rq.max === 'number' && rq.min > rq.max) rq.min = rq.max;
      if (req.kind === 'chooseCards' && req.from.length > 1 && req.from.some((id) => g.obj(id)?.zone === 'library')) {
        const nm = (id: string): string => { const o = g.obj(id); try { return o ? g.nameOf(o).toLowerCase() : ''; } catch { return ''; } };
        req.from = [...req.from].sort((a, b) => { const x = nm(a), y = nm(b); return x < y ? -1 : x > y ? 1 : parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10); });
      }
      const auto = this.autoAnswer(req);
      if (auto) { r = gen.next(auto); continue; }
      const repeating = !!g.combo.run;
      if (repeating) {
        const same = g.combo.answer(g, req, (a) => validateResponse(g, req as Decision, req.aux, a) === null);
        if (same) {
          if (g.loop.answered(g, req as Decision, same) !== 'none') g.loop.reset();
          r = gen.next(same);
          continue;
        }
      }
      const id = ++g.s.nextDecision;
      const { aux, ...rest } = req as DecisionReq & { aux?: unknown };
      const decision = { ...rest, id } as unknown as Decision;
      if (g.loop.warned && decision.kind !== 'priority' && !isBot(g, decision.player)) decision.prompt += ` (${LOOP_NOTE})`;
      this.pend = { player: actorFor(g, decision.player), decision, aux };
      if (repeating && !g.combo.run) this.refreshPending();
      g.touch();
      return;
    }
  }

  refreshPending(): void {
    if (this.pend && this.pend.decision.kind === 'priority') {
      this.g.combo.mark(this.g, this.pend.decision.player);
      const acts = legalActions(this.g, this.pend.decision.player);
      (this.pend.decision as Extract<Decision, { kind: 'priority' }>).actions = acts.map((a) => a.action);
      const aux = this.pend.aux as ActionAux[] | undefined;
      if (Array.isArray(aux)) aux.splice(0, aux.length, ...acts);
      else this.pend.aux = acts;
    }
  }

  private step(resp: DecisionResponse): void {
    this.sliceEnd = this.sliceMs ? performance.now() + this.sliceMs : 0;
    if (this.sub) this.drive(this.sub, resp, false);
    else this.drive(this.root, resp, true);
  }

  /** Work at most this long at a time, then wait for `work()` */
  setSlice(ms: number): void { this.sliceMs = ms; }
  busy(): boolean { return this.waiting; }
  work(): void {
    if (!this.waiting) return;
    this.waiting = false;
    this.step(undefined as never);
    if (!this.waiting) this.applyConcessions();
  }
  private finishWork(): void {
    const ms = this.sliceMs;
    this.sliceMs = 0;
    while (this.waiting) this.work();
    this.sliceMs = ms;
  }

  // ------------------------------------------------------------------------------------------- Game API
  view(viewer: PlayerId | null): GameView {
    return buildView(this.g, viewer, this.pend);
  }
  pending(): { player: PlayerId; decision: Decision } | null {
    return this.pend ? { player: this.pend.player, decision: this.pend.decision } : null;
  }
  /** Internal */
  pendingAux(): unknown {
    return this.pend?.aux;
  }

  /** Main phase 1 left for combat */
  private noteMain(player: PlayerId, d: Decision, r: DecisionResponse): void {
    const s = this.g.s;
    const pass = d.kind === 'priority' && r.kind === 'action' && d.actions.find((a) => a.id === r.actionId)?.type === 'pass';
    if (d.kind === 'declareAttackers') this.left = null;
    else if (s.step === 'main1' && d.player === s.activePlayer) {
      if (!pass) this.left = null;
      else if (!s.stack.length) this.left = { player, at: this.inputs.length - 1, turn: s.turn, seq: s.nextSeq, rng: JSON.stringify(s.rng), quiet: true };
    } else if (!pass && this.left) this.left.quiet = false;
  }
  mainExit(): { player: PlayerId; at: number; quiet: boolean } | null {
    const e = this.left;
    const s = this.g.s;
    if (!e || this.waiting || this.isOver() || e.turn !== s.turn || !['beginCombat', 'declareAttackers'].includes(s.step) || (s.turnInfo.tally?.combats ?? 0) !== 1) return null;
    return { player: e.player, at: e.at, quiet: e.quiet && !s.stack.length && !s.pending.length && s.nextSeq === e.seq && JSON.stringify(s.rng) === e.rng };
  }

  respond(player: PlayerId, decisionId: number, response: DecisionResponse): InputResult {
    if (this.ended || this.g.finished()) return { ok: false, error: 'game is over' };
    const p = this.pend;
    if (!p) return { ok: false, error: 'no decision pending' };
    if (p.decision.id !== decisionId) return { ok: false, error: 'stale decision id' };
    if (p.player !== player) return { ok: false, error: 'not your decision' };
    const shape = checkResponseShape(response);
    if (shape) return { ok: false, error: shape };
    const err = validateResponse(this.g, p.decision, p.aux, response);
    if (err) return { ok: false, error: err };
    this.inputs.push({ player, type: 'respond', decisionId, response });
    this.noteMain(player, p.decision, response);
    this.g.loop.answered(this.g, p.decision, response);
    this.g.combo.saw(this.g, p.decision, response);
    this.pend = null;
    this.step(response);
    this.applyConcessions();
    return { ok: true };
  }

  setStops(player: PlayerId, stops: StopSettings): InputResult {
    this.finishWork();
    const pl = this.g.s.players.find((x) => x.id === player);
    if (!pl) return { ok: false, error: 'unknown player' };
    const shape = checkStopsShape(stops);
    if (shape) return { ok: false, error: shape };
    const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);
    const next = {
      myTurn: [...stops.myTurn], opponentsTurn: [...stops.opponentsTurn],
      autoPassNoActions: stops.autoPassNoActions ?? true, autoPay: stops.autoPay ?? 'whenUnambiguous', autoPick: stops.autoPick ?? true, manualDraw: stops.manualDraw ?? false,
      autoYield: [...(stops.autoYield ?? [])], watchFor: [...(stops.watchFor ?? [])],
      storeNudge: stops.storeNudge ?? true, autoStore: [...(stops.autoStore ?? [])],
    };
    const cur = pl.stops;
    if (same(cur.myTurn, next.myTurn) && same(cur.opponentsTurn, next.opponentsTurn) && (cur.autoPassNoActions ?? true) === next.autoPassNoActions
      && (cur.autoPay ?? 'whenUnambiguous') === next.autoPay && (cur.autoPick ?? true) === next.autoPick && (cur.manualDraw ?? false) === next.manualDraw
      && same(cur.autoYield ?? [], next.autoYield) && same(cur.watchFor ?? [], next.watchFor)
      && (cur.storeNudge ?? true) === next.storeNudge && same(cur.autoStore ?? [], next.autoStore)) return { ok: true };
    pl.stops = next;
    this.inputs.push({ player, type: 'setStops', stops });
    this.g.touch();
    return { ok: true };
  }

  manual(player: PlayerId, op: ManualOp): InputResult {
    this.finishWork();
    if (this.ended || this.g.finished()) return { ok: false, error: 'game is over' };
    const p = this.pend;
    if (!p) return { ok: false, error: 'no decision pending' };
    if (this.sub) return { ok: false, error: 'finish the current prompt first' };
    const shape = checkManualShape(op);
    if (shape) return { ok: false, error: shape };
    const named = op as unknown as { player?: string; controller?: string; to?: unknown; target?: { kind: string; id: string } };
    const who = [named.player, named.controller, named.target?.kind === 'player' ? named.target.id : undefined, ...(Array.isArray(named.to) ? (named.to as string[]) : [])];
    for (const id of who) if (id !== undefined && !this.g.s.players.some((x) => x.id === id)) return { ok: false, error: 'no such player' };
    const perm = checkManualPermission(this.g, p, player, op);
    if (perm.ok === false) return { ok: false, error: perm.error };
    this.inputs.push({ player, type: 'manual', op });
    if (this.g.s.step === 'main1') this.left = null;
    else if (this.left) this.left.quiet = false;
    this.g.loop.reset();
    this.g.combo.reset();
    this.suspended = p;
    this.pend = null;
    // CR 903.9a
    const atPriority = p.decision.kind === 'priority';
    const g = this.g;
    const run = function* (): Gen<void> {
      yield* during(g, { stage: 'table', name: '' }, execManual(g, player, op, perm.consent));
      if (atPriority && !g.finished()) yield* checkpoint(g);
    };
    this.sub = run();
    this.drive(this.sub, undefined, false);
    if (this.g.finished() && !this.ended) { this.pend = null; this.suspended = null; this.sub = null; this.ended = true; }
    else this.settleAfterElimination();
    return { ok: true };
  }

  concede(player: PlayerId): InputResult {
    this.finishWork();
    if (this.ended || this.g.finished()) return { ok: false, error: 'game is over' };
    const pl = this.g.s.players.find((x) => x.id === player);
    if (!pl || pl.status !== 'playing') return { ok: false, error: 'not in the game' };
    this.inputs.push({ player, type: 'concede' });
    if (this.left) this.left.quiet = false;
    this.conceded.add(player);
    this.applyConcessions();
    return { ok: true };
  }

  private applyConcessions(): void {
    for (let i = 0; i < 10 && !this.ended; i++) {
      const back = this.g.s.players.filter((p) => p.status === 'playing' && this.conceded.has(p.id)).map((p) => p.id);
      if (!back.length) return;
      for (const id of back) eliminate(this.g, [id], 'conceded', 'conceded');
      if (this.g.finished()) { this.pend = null; this.suspended = null; this.sub = null; this.ended = true; return; }
      this.settleAfterElimination();
    }
  }

  private settleAfterElimination(): void {
    for (let i = 0; i < 50; i++) {
      const p = this.pend;
      if (!p) return;
      const owner = this.g.s.players.find((x) => x.id === p.player);
      // CR 800.4a
      if (owner && owner.status === 'playing' && !this.g.s.turnAborted) return;
      this.pend = null;
      this.step(defaultResponse(p.decision, p.aux));
    }
  }

  timeoutDefault(): InputResult {
    const p = this.pend;
    if (!p || this.ended) return { ok: false, error: 'no decision pending' };
    const resp = defaultResponse(p.decision, p.aux);
    const err = validateResponse(this.g, p.decision, p.aux, resp);
    if (err) return { ok: false, error: `no valid default: ${err}` };
    this.inputs.push({ player: p.player, type: 'timeout', decisionId: p.decision.id });
    this.noteMain(p.player, p.decision, resp);
    this.g.loop.answered(this.g, p.decision, resp);
    this.g.combo.saw(this.g, p.decision, resp);
    this.pend = null;
    this.step(resp);
    this.applyConcessions();
    return { ok: true };
  }

  isOver(): boolean {
    return this.ended || this.g.finished();
  }
  result(): GameResult | null {
    return this.g.s.result ?? null;
  }
  log(viewer: PlayerId | null): LogEntry[] {
    return visibleLog(this.g, viewer);
  }
  inputLog(): RecordedInput[] {
    return this.inputs.slice();
  }
  version(): number {
    return this.g.s.version;
  }
  digest(): string {
    return stateDigest(this.g.s);
  }

  /** Replay support */
  applyRecorded(inp: RecordedInput): InputResult {
    switch (inp.type) {
      case 'respond': return this.respond(inp.player, inp.decisionId, inp.response);
      case 'manual': return this.manual(inp.player, inp.op);
      case 'setStops': return this.setStops(inp.player, inp.stops);
      case 'concede': return this.concede(inp.player);
      case 'timeout': return this.timeoutDefault();
    }
  }
}

export function createGame(config: GameConfig): Game {
  return new GameImpl(config);
}

export function replayGame(config: GameConfig, inputs: RecordedInput[]): Game {
  const game = new GameImpl(config);
  for (const inp of inputs) {
    const r = game.applyRecorded(inp);
    if (!r.ok) throw new Error(`replay failed at input ${JSON.stringify(inp).slice(0, 200)}: ${r.error}`);
  }
  return game;
}
