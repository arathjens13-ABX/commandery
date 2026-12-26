// Test harness: build small controlled games, poke state directly (white-box), and drive decisions.
import { DEFAULT_STOPS } from '@commandery/shared';
import type { Decision, DecisionResponse, ObjectId, PlayerId, Step, ZoneName } from '@commandery/shared';
import type { GameConfig, SeatConfig } from '../src/api.js';
import { createGame } from '../src/game.js';
import type { GameImpl } from '../src/game.js';
import { createCardObject } from '../src/ops.js';
import { defaultResponse } from '../src/defaults.js';
import { chars } from '../src/characteristics.js';
import { FIXTURE_DB, card } from './fixtures/cards.js';

export interface NewGameOpts {
  players?: number;
  format?: 'commander' | 'duel-commander';
  seed?: string;
  rated?: boolean;
  commanders?: (string | string[] | undefined)[];
  /** Replace the top of each library (index 0 = top) with these named cards, per player id. */
  top?: Record<string, string[]>;
  keep?: boolean;
  libSize?: number;
  /** Per-player smart settings. The scenario tests were written against the classic "stop at every step, always ask to pay" flow, so those are the helper defaults; pass `smart: true` for the production defaults. */
  smart?: boolean;
}

export const SEED = 'c0ffee00c0ffee00c0ffee00c0ffee00';

export function seat(i: number, commander?: string | string[], libSize = 40): SeatConfig {
  const filler = ['Forest', 'Mountain', 'Plains', 'Island', 'Swamp'];
  const library = Array.from({ length: libSize }, (_, k) => card(filler[(k + i) % 5]));
  return { id: `p${i + 1}`, name: `P${i + 1}`, commanders: [commander ?? 'Isamaru, Hound of Konda'].flat().map(card), library };
}

export function newGame(o: NewGameOpts = {}): GameImpl {
  const n = o.players ?? 2;
  const cfg: GameConfig = {
    gameId: 't', format: o.format ?? 'commander', seed: o.seed ?? SEED, rated: o.rated ?? false,
    seats: Array.from({ length: n }, (_, i) => seat(i, o.commanders?.[i], o.libSize ?? 40)), cards: FIXTURE_DB,
  };
  const game = createGame(cfg) as GameImpl;
  if (!o.smart) for (const st of cfg.seats) game.setStops(st.id, { ...DEFAULT_STOPS, autoPassNoActions: false, autoPay: 'never' });
  if (o.top) {
    for (const [pid, names] of Object.entries(o.top)) {
      // find fixture copies in library or create new ones on top
      const lib = game.g.s.lists[pid].library;
      for (const name of [...names].reverse()) {
        const o2 = createCardObject(game.g, card(name).id, pid, 'library');
        lib.pop();
        lib.unshift(o2.id);
      }
    }
  }
  if (o.keep !== false) keepAll(game);
  return game;
}

export function keepAll(game: GameImpl): void {
  let guard = 0;
  while (game.pending()?.decision.kind === 'mulligan' && guard++ < 50) {
    const p = game.pending()!;
    must(game.respond(p.player, p.decision.id, { kind: 'mulligan', keep: true }));
  }
  // bottom-card arrangement after mulligans
  while (game.pending()?.decision.kind === 'arrange' && game.g.s.status === 'mulligan') {
    const p = game.pending()!;
    const d = p.decision as Extract<Decision, { kind: 'arrange' }>;
    must(game.respond(p.player, d.id, { kind: 'arrange', piles: { bottom: d.cards.slice(0, d.piles[0].min) } }));
  }
}

export function must(r: { ok: boolean; error?: string } | { ok: true } | { ok: false; error: string }): void {
  if (!r.ok) throw new Error('input rejected: ' + (r as { error: string }).error);
}

export function pend(game: GameImpl): { player: PlayerId; decision: Decision } {
  const p = game.pending();
  if (!p) throw new Error('nothing pending');
  return p;
}

/** Create a card in a zone for `pid` (battlefield objects are not summoning sick, untapped). */
export function put(game: GameImpl, pid: PlayerId, name: string, zone: ZoneName = 'battlefield', opts: { tapped?: boolean; sick?: boolean } = {}): ObjectId {
  const o = createCardObject(game.g, card(name).id, pid, zone);
  if (zone === 'battlefield') {
    if (!opts.sick) o.ctrlTs = 0;
    if (opts.tapped) o.tapped = true;
  }
  game.g.touch();
  game.refreshPending(); // white-box edits: the pending priority decision's action list must reflect them
  return o.id;
}

export function findObj(game: GameImpl, pid: PlayerId, name: string, zone?: ZoneName): ObjectId | undefined {
  const s = game.g.s;
  const wanted = card(name).id;
  return Object.values(s.objects).find((o) => o.cardId === wanted && (o.owner === pid || o.controller === pid) && (!zone || o.zone === zone))?.id;
}
export function objs(game: GameImpl, zone: ZoneName, pid?: PlayerId): ObjectId[] {
  const s = game.g.s;
  if (zone === 'battlefield') return s.battlefield.filter((id) => !pid || s.objects[id].controller === pid);
  if (zone === 'stack') return s.stack.map((i) => i.id);
  return pid ? [...s.lists[pid][zone]] : Object.keys(s.lists).flatMap((p) => s.lists[p][zone]);
}
export function nameOf(game: GameImpl, id: ObjectId): string {
  const o = game.g.s.objects[id];
  return o ? chars(game.g, o).name : '?';
}
export function namesIn(game: GameImpl, zone: ZoneName, pid?: PlayerId): string[] {
  return objs(game, zone, pid).map((id) => nameOf(game, id));
}

type Policy = (p: { player: PlayerId; decision: Decision }, game: GameImpl) => DecisionResponse | undefined | 'stop';

export function respond(game: GameImpl, r: DecisionResponse): void {
  const p = pend(game);
  must(game.respond(p.player, p.decision.id, r));
}

/** Pass priority (single action) for the pending player. */
export function pass(game: GameImpl): void {
  const p = pend(game);
  if (p.decision.kind !== 'priority') throw new Error('not a priority decision: ' + p.decision.kind);
  const a = p.decision.actions.find((x) => x.type === 'pass' && !x.until)!;
  must(game.respond(p.player, p.decision.id, { kind: 'action', actionId: a.id }));
}

export function actions(game: GameImpl): Extract<Decision, { kind: 'priority' }>['actions'] {
  const d = pend(game).decision;
  if (d.kind !== 'priority') throw new Error('not priority: ' + d.kind + ' ' + d.prompt);
  return d.actions;
}

export function choose(game: GameImpl, pred: (a: ReturnType<typeof actions>[number]) => boolean, what = 'action'): void {
  const p = pend(game);
  const a = actions(game).find(pred);
  if (!a) throw new Error(`no ${what} available; have: ${actions(game).map((x) => x.label).join(' | ')}`);
  must(game.respond(p.player, p.decision.id, { kind: 'action', actionId: a.id }));
}
export function cast(game: GameImpl, name: string, alt?: string): void {
  choose(game, (a) => a.type === 'cast' && nameOf(game, a.card) === name && (alt === undefined || a.alt === alt), `cast ${name}`);
}
export function playLand(game: GameImpl, name: string): void {
  choose(game, (a) => a.type === 'playLand' && nameOf(game, a.card) === name, `play ${name}`);
}

/** Run decisions with `policy` until it returns 'stop' (or undefined = use the default of passing). */
export function drive(game: GameImpl, policy: Policy, max = 5000): void {
  for (let i = 0; i < max; i++) {
    const p = game.pending();
    if (!p) return;
    const r = policy(p, game);
    if (r === 'stop') return;
    if (r === undefined) {
      if (p.decision.kind === 'priority') pass(game);
      else must(game.respond(p.player, p.decision.id, defaultResponse(p.decision, game.pendingAux())));
    } else must(game.respond(p.player, p.decision.id, r));
  }
  throw new Error('drive: step budget exceeded');
}

/** Pass priority until `player` holds priority in `step` of any turn >= current. */
export function advanceTo(game: GameImpl, step: Step, who?: PlayerId): void {
  const s = game.g.s;
  const startTurn = s.turn;
  drive(game, (p, gm) => {
    const st = gm.g.s;
    if (p.decision.kind === 'priority' && st.step === step && st.stack.length === 0 && (!who || st.activePlayer === who) && (st.turn > startTurn || st.turn === startTurn)) {
      if (st.step === step && (who ? p.player === who : p.player === st.activePlayer)) return 'stop';
    }
    return undefined;
  });
}

/** Resolve everything on the stack by passing priority (players default to pass). */
export function resolveStack(game: GameImpl, onDecision?: Policy): void {
  drive(game, (p, gm) => {
    if (gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0 && p.decision.kind === 'priority') return 'stop';
    return onDecision?.(p, gm) ?? undefined;
  });
}

/** Pay the cost automatically if a payMana decision is pending. */
export function autoPay(game: GameImpl): void {
  const p = pend(game);
  if (p.decision.kind === 'payMana') respond(game, { kind: 'payMana', auto: true });
}

/** Give a player mana in their pool directly (white-box). */
export function addMana(game: GameImpl, pid: PlayerId, mana: Partial<Record<'W' | 'U' | 'B' | 'R' | 'G' | 'C', number>>): void {
  const p = game.g.player(pid);
  for (const [k, v] of Object.entries(mana)) (p.mana as unknown as Record<string, number>)[k] += v as number;
  game.g.touch();
}

export function life(game: GameImpl, pid: PlayerId): number { return game.g.player(pid).life; }
export function status(game: GameImpl, pid: PlayerId): string { return game.g.player(pid).status; }

/** Answer a pending chooseTargets with the first legal target(s) per spec matching `pick` (default: first legal). */
export function targets(game: GameImpl, pick?: (t: { kind: 'object' | 'player'; id: string }, game: GameImpl) => boolean): void {
  const p = pend(game);
  if (p.decision.kind !== 'chooseTargets') throw new Error('expected chooseTargets, got ' + p.decision.kind + ': ' + p.decision.prompt);
  const out: Record<string, { kind: 'object' | 'player'; id: string }[]> = {};
  for (const sp of p.decision.specs) {
    const legal = pick ? sp.legal.filter((t) => pick(t, game)) : sp.legal;
    if (legal.length < sp.min) throw new Error(`no matching legal target for ${sp.prompt}: ${JSON.stringify(sp.legal)}`);
    out[sp.id] = legal.slice(0, Math.max(sp.min, 1));
  }
  must(game.respond(p.player, p.decision.id, { kind: 'targets', targets: out }));
}
export const targetObj = (game: GameImpl, id: ObjectId) => targets(game, (t) => t.kind === 'object' && t.id === id);
export const targetPlayer = (game: GameImpl, pid: PlayerId) => targets(game, (t) => t.kind === 'player' && t.id === pid);

/** Cast a spell by name, choosing targets with `tgt` if asked, and auto-pay. */
export function castSpell(game: GameImpl, name: string, tgt?: { obj?: ObjectId; player?: PlayerId }, alt?: string): void {
  cast(game, name, alt);
  for (let i = 0; i < 6; i++) {
    const p = game.pending();
    if (!p) return;
    const d = p.decision;
    if (d.kind === 'chooseTargets') {
      if (tgt?.obj) targetObj(game, tgt.obj);
      else if (tgt?.player) targetPlayer(game, tgt.player);
      else targets(game);
    } else if (d.kind === 'payMana') respond(game, { kind: 'payMana', auto: true });
    else return;
  }
}
export function setLife(game: GameImpl, pid: PlayerId, n: number): void { game.g.player(pid).life = n; game.g.touch(); }

/** Pass priority until the given turn number reaches `step` with the active player holding priority and an empty stack. */
export function advanceToTurn(game: GameImpl, turn: number, step: Step = 'main1'): void {
  drive(game, (p, gm) => {
    const st = gm.g.s;
    if (p.decision.kind === 'priority' && st.turn >= turn && st.step === step && st.stack.length === 0 && p.player === st.activePlayer) return 'stop';
    return undefined;
  });
}

/** Drive from the active player's current priority through a full combat. */
export function combat(game: GameImpl, o: { attacks?: { attacker: ObjectId; target: { kind: 'player' | 'object'; id: string } }[]; blocks?: { blocker: ObjectId; attacker: ObjectId }[]; distribute?: (d: Extract<Decision, { kind: 'distribute' }>) => { ref: { kind: 'player' | 'object'; id: string }; amount: number }[]; until?: Step } = {}): void {
  const until = o.until ?? 'main2';
  const startTurn = game.g.s.turn;
  drive(game, (p, gm) => {
    const d = p.decision;
    const st = gm.g.s;
    if (d.kind === 'declareAttackers') return { kind: 'attackers', attacks: o.attacks ?? [] };
    if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks: (o.blocks ?? []).filter((b) => d.blockers.some((x) => x.id === b.blocker)) };
    if (d.kind === 'distribute' && o.distribute) return { kind: 'distribute', amounts: o.distribute(d) };
    if (d.kind === 'priority' && st.turn === startTurn && st.step === until && st.stack.length === 0) return 'stop';
    if (d.kind === 'priority' && st.turn > startTurn) return 'stop';
    return undefined;
  });
}

/** Make `pid` receive priority at these steps of every turn (own and opponents'). */
export function stopAt(game: GameImpl, pid: PlayerId, steps: Step[]): void {
  must(game.setStops(pid, { myTurn: steps, opponentsTurn: steps }));
}

import type { CardDef } from '@commandery/shared';
/** A small playable deck (lands + creatures + a little interaction) for bot games. */
export function botDeck(i: number): SeatConfig {
  const plan: [string, number][] = [['Forest', 10], ['Plains', 10], ['Grizzly Bears', 6], ['Serra Angel', 3], ['Test Big', 4], ['Test First Striker', 4], ['Test Lifelinker', 3], ['Swords to Plowshares', 2], ['Giant Growth', 3], ['Test Menace', 3], ['Llanowar Elves', 3], ['Divination', 2], ['Sol Ring', 1]];
  const library: CardDef[] = [];
  for (const [n, c] of plan) for (let k = 0; k < c; k++) library.push(card(n));
  return { id: `p${i + 1}`, name: `P${i + 1}`, commanders: [card('Isamaru, Hound of Konda')], library };
}
export function botConfig(n: number, seed: string, rated = false): GameConfig {
  return { gameId: 'bot', format: 'commander', seed, rated, seats: Array.from({ length: n }, (_, i) => botDeck(i)), randomizeFirst: true, cards: FIXTURE_DB };
}
