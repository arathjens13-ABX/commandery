// Helpers for the CLI tools (soak / coverage): deck building from precons and invariant checks.
import { readFileSync } from 'node:fs';
import { FORMATS, preconToDeck, type FormatId, type PreconDeck } from '@commandery/shared';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CardDef } from '@commandery/shared';
import type { CardDatabase, SeatConfig } from '../api.js';
import { buildDatabase } from '../load/database.js';
import type { GameImpl } from '../game.js';

export const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../../data/generated');

export function loadDbSync(): CardDatabase {
  const cards = JSON.parse(readFileSync(join(DATA_DIR, 'cards.full.json'), 'utf8')) as CardDef[];
  const tokens = JSON.parse(readFileSync(join(DATA_DIR, 'tokens.json'), 'utf8'));
  return buildDatabase(cards, tokens);
}

export interface Precon { id: string; name: string; commanders: string[]; cards: { name: string; count: number }[] }
/** The ready-made decks, as they are played in the format. */
export function loadPrecons(format: FormatId = 'commander'): Precon[] {
  const all = JSON.parse(readFileSync(join(DATA_DIR, 'precons.json'), 'utf8')) as PreconDeck[];
  return all.flatMap((p) => { const d = preconToDeck(p, format); return d ? [{ id: p.id, name: p.name, commanders: d.commanders, cards: d.cards }] : []; });
}
/** The format the soak and arena tools play: FORMAT=duel-commander, brawl or oathbreaker, or else Commander. */
export function toolFormat(): FormatId {
  const f = process.env.FORMAT || 'commander';
  if (!Object.hasOwn(FORMATS, f)) throw new Error(`FORMAT must be one of ${Object.keys(FORMATS).join(', ')}`);
  return f as FormatId;
}

export function seatFromPrecon(db: CardDatabase, pc: Precon, id: string): SeatConfig | null {
  const commanders: CardDef[] = [];
  for (const n of pc.commanders) { const c = db.byName.get(n.toLowerCase()); if (!c) return null; commanders.push(c); }
  const library: CardDef[] = [];
  for (const e of pc.cards) {
    const c = db.byName.get(e.name.toLowerCase());
    if (!c) return null;
    for (let i = 0; i < e.count; i++) library.push(c);
  }
  return { id, name: id, commanders, library };
}

/** Structural invariants of the game state; returns violations. */
export function checkInvariants(game: GameImpl): string[] {
  const g = game.g;
  const s = g.s;
  const errs: string[] = [];
  const seen = new Map<string, string>();
  const note = (id: string, where: string) => {
    if (seen.has(id)) errs.push(`object ${id} in two places: ${seen.get(id)} and ${where}`);
    else seen.set(id, where);
    if (!s.objects[id]) errs.push(`dangling object ${id} in ${where}`);
  };
  for (const [pid, z] of Object.entries(s.lists)) {
    for (const k of ['library', 'hand', 'graveyard', 'exile', 'command'] as const) {
      for (const id of z[k]) {
        note(id, `${pid}.${k}`);
        const o = s.objects[id];
        if (o && o.zone !== k) errs.push(`object ${id} zone=${o.zone} but listed in ${pid}.${k}`);
      }
    }
  }
  for (const id of s.battlefield) { note(id, 'battlefield'); const o = s.objects[id]; if (o && o.zone !== 'battlefield') errs.push(`bf object ${id} zone=${o.zone}`); }
  for (const it of s.stack) if (it.kind === 'spell') { note(it.id, 'stack'); }
  for (const p of s.players) {
    if (!Number.isFinite(p.life)) errs.push(`life of ${p.id} not finite`);
    if (p.status === 'lost' || p.status === 'conceded') {
      const z = s.lists[p.id];
      if (z.hand.length || z.library.length || z.graveyard.length) errs.push(`eliminated ${p.id} still has cards`);
    }
  }
  for (const o of Object.values(s.objects)) {
    if (o.zone === 'battlefield' && !o.flags.entering && !s.battlefield.includes(o.id)) errs.push(`object ${o.id} claims battlefield but isn't listed`);
    if (o.attachedTo && !s.objects[o.attachedTo]) { /* attached to something gone: SBA will clean */ }
  }
  const pend = game.pending();
  if (!game.isOver() && !pend) errs.push('game not over but nothing pending');
  if (game.isOver() && pend) errs.push('game over but a decision is pending');
  return errs;
}

/** State fingerprint that ignores the counters a rollback legitimately advances (versions, decision ids, log sequence). */
export function fingerprintState(game: GameImpl): string {
  const s = structuredClone(game.g.s) as unknown as Record<string, unknown>;
  for (const k of ['ver', 'version', 'nextDecision', 'nextSeq']) delete s[k];
  return JSON.stringify(s);
}

export interface ProbeResult { attempted: boolean; rolledBack: boolean; problem?: string; detail?: string }

/**
 * Cast/activation cancel probe: from a pending priority decision of `player`, start a random cast or (non-mana) activation,
 * answer `depth` cancellable decisions with `answer`, then cancel the next one. The whole state (tapped permanents, mana pool,
 * zones, stack, RNG, log) must be identical to before the attempt, and the player must be back at priority.
 */
export function probeCancel(game: GameImpl, player: string, depth: number, pick: (n: number) => number, answer: (g: GameImpl, who: string) => import('@commandery/shared').DecisionResponse): ProbeResult {
  const p0 = game.pending();
  if (!p0 || p0.decision.kind !== 'priority' || p0.player !== player) return { attempted: false, rolledBack: false };
  if (game.g.player(player).status !== 'playing') return { attempted: false, rolledBack: false };
  const acts = p0.decision.actions.filter((a) => a.type === 'cast' || (a.type === 'activate' && !a.isManaAbility));
  if (!acts.length) return { attempted: false, rolledBack: false };
  const act = acts[pick(acts.length)];
  const orig = game.g.player(player).stops;
  const origStops = { myTurn: [...orig.myTurn], opponentsTurn: [...orig.opponentsTurn], autoPassNoActions: orig.autoPassNoActions, autoPay: orig.autoPay, autoPick: orig.autoPick };
  // ask for every payment so the cancel can also land on the pay step
  game.setStops(player, { ...origStops, autoPay: 'never', autoPick: false });
  const before = fingerprintState(game);
  const logLen = game.g.s.log.length;
  game.respond(player, p0.decision.id, { kind: 'action', actionId: act.id });
  let seen = 0;
  let rolledBack = false;
  for (let i = 0; i < 12; i++) {
    if (game.g.s.log.length > logLen) break; // the cast/activation completed (it logs only once it is on the stack): nothing to roll back any more
    const p = game.pending();
    if (!p || p.player !== player || p.decision.kind === 'priority') break;
    const d = p.decision as { cancellable?: boolean };
    if (d.cancellable && seen >= depth) { game.respond(player, p.decision.id, { kind: 'cancel' }); rolledBack = true; break; }
    if (d.cancellable) seen++;
    if (!game.respond(player, p.decision.id, answer(game, player)).ok) game.timeoutDefault();
  }
  let problem: string | undefined;
  let detail: string | undefined;
  if (rolledBack) {
    const q = game.pending();
    if (!q || q.decision.kind !== 'priority' || q.player !== player) problem = `not back at priority after cancelling "${act.label}"`;
    else if (fingerprintState(game) !== before) {
      problem = `state differs after rolling back "${act.label}"`;
      const a = JSON.parse(before), b = JSON.parse(fingerprintState(game));
      detail = Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${k}: ${JSON.stringify(a[k]).slice(0, 200)} => ${JSON.stringify(b[k]).slice(0, 200)}`).join(' | ');
    }
  }
  game.setStops(player, origStops);
  return { attempted: true, rolledBack, problem, detail };
}
