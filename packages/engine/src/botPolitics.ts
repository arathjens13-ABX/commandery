// Multiplayer "politics" for the practice bot: who each bot considers its opponents, how threatening each one is, and
// grudges against players who attacked it or targeted its things. Each bot also gets a personality for the game so
// several bots at one table don't all pick the same victim. Everything here is deterministic (hashes of the game id,
// seat and turn, never the game RNG), so soak runs and replays stay reproducible.
import type { ObjectId, PlayerId } from '@commandery/shared';
import { seedFromString } from './rng.js';
import { chars } from './characteristics.js';
import type { G } from './core.js';
import type { GameObject } from './state.js';

export type Personality = 'balanced' | 'vengeful' | 'opportunist' | 'kingslayer';
export const PERSONALITIES: Personality[] = ['balanced', 'vengeful', 'opportunist', 'kingslayer'];

/** How much each personality weighs: the leader (biggest board/life), who is easiest to kill, grudges, and who threatens me. */
const WEIGHTS: Record<Personality, { leader: number; killable: number; grudge: number; danger: number }> = {
  balanced: { leader: 1, killable: 1, grudge: 1, danger: 1 },
  vengeful: { leader: 0.5, killable: 0.5, grudge: 2.5, danger: 1 },
  opportunist: { leader: 0.5, killable: 2.5, grudge: 0.5, danger: 0.5 },
  kingslayer: { leader: 2.5, killable: 0.5, grudge: 0.5, danger: 1 },
};

export interface Politics {
  personality?: Personality;
  grudge: Record<PlayerId, number>;
  /** events already counted (attacks, stack items) */
  seen: Set<string>;
  lastTurn: number;
}
export function newPolitics(): Politics { return { grudge: {}, seen: new Set(), lastTurn: 0 }; }

/** Deterministic value in [0, 1) from a string. */
export function hash01(str: string): number { return (seedFromString(str)[0] >>> 0) / 4294967296; }

export function personalityOf(g: G, pol: Politics, me: PlayerId): Personality {
  // a random starting point per game, then one step per seat, so bots at the same table get different personalities
  if (!pol.personality) {
    const base = Math.floor(hash01(`${g.s.gameId}:persona`) * PERSONALITIES.length);
    pol.personality = PERSONALITIES[(base + g.player(me).seat) % PERSONALITIES.length];
  }
  return pol.personality;
}

/** Archenemy: the other players are a team against the archenemy. */
function archenemyOf(g: G): PlayerId | undefined {
  const v = g.s.variant;
  if (v?.kind !== 'archenemy' || !v.archenemy) return undefined;
  return g.player(v.archenemy).status === 'playing' ? v.archenemy : undefined;
}

/** The players this bot is actually fighting. In Archenemy, a teammate of the bot is not one of them. */
export function foes(g: G, me: PlayerId): PlayerId[] {
  const opps = g.alivePlayers().map((p) => p.id).filter((p) => p !== me);
  const ae = archenemyOf(g);
  if (ae && ae !== me) return opps.filter((p) => p === ae);
  return opps;
}
/** True for players on my side: me, and my teammates in Archenemy. */
export function friendly(g: G, me: PlayerId, p: PlayerId): boolean {
  if (p === me) return true;
  const ae = archenemyOf(g);
  return !!ae && ae !== me && p !== ae;
}

const HOSTILE_STACK = /destroy|exile|damage|counter target|return target|tap target|gets -\d|sacrifice|discard|loses|steal|gain control/i;

/** Update grudges from what is visible now: attackers coming at me, hostile spells/abilities aimed at me or my things. */
export function observe(g: G, pol: Politics, me: PlayerId): void {
  const s = g.s;
  if (s.turn !== pol.lastTurn) {
    // grudges fade: roughly halved after a full round at a 4-player table
    const n = Math.max(1, g.alivePlayers().length);
    const decay = Math.pow(0.5, Math.max(0, s.turn - pol.lastTurn) / n);
    for (const k of Object.keys(pol.grudge)) pol.grudge[k] *= decay;
    pol.lastTurn = s.turn;
  }
  const add = (p: PlayerId | undefined, n: number) => { if (p && p !== me) pol.grudge[p] = (pol.grudge[p] ?? 0) + n; };
  for (const a of s.combat?.attackers ?? []) {
    if (a.defender !== me) continue;
    const key = `a:${s.turn}:${a.id}`;
    if (pol.seen.has(key)) continue;
    pol.seen.add(key);
    const o = s.objects[a.id];
    if (o) add(o.controller, 1 + Math.max(0, chars(g, o).power ?? 0));
  }
  for (const it of s.stack) {
    if (it.controller === me) continue;
    const key = `s:${it.id}`;
    if (pol.seen.has(key)) continue;
    const hitsMe = Object.values(it.targets).flat().some((t) => (t.kind === 'player' ? t.id === me : s.objects[t.id]?.controller === me));
    if (!hitsMe) continue;
    const src = s.objects[it.sourceId];
    const text = it.text || (src ? chars(g, src).text ?? '' : '');
    if (!HOSTILE_STACK.test(text)) continue;
    pol.seen.add(key);
    add(it.controller, 4);
  }
  if (pol.seen.size > 2000) pol.seen.clear();
}

const isCreature = (g: G, o: GameObject) => chars(g, o).types.includes('creature');
const pw = (g: G, o: GameObject) => Math.max(0, chars(g, o).power ?? 0);

/** Commander damage I've taken from `p`'s commanders (the highest one). */
function cmdrDamageFrom(g: G, me: PlayerId, p: PlayerId): number {
  const mine = g.player(me).cmdrDamage;
  let best = 0;
  for (const key of g.player(p).commanderKeys) best = Math.max(best, mine[key] ?? 0);
  return best;
}

/**
 * How much this bot wants to hurt each foe, normalized so the favourite scores about 1. Mixes: the leader (board + life +
 * cards), who is easiest to finish, grudges, and who threatens me most; weighted by the bot's personality, plus a small
 * per-turn jitter so ties don't always fall the same way.
 */
export function targetPreference(g: G, pol: Politics, me: PlayerId): Map<PlayerId, number> {
  const ps = foes(g, me);
  const out = new Map<PlayerId, number>();
  if (!ps.length) return out;
  const w = WEIGHTS[personalityOf(g, pol, me)];
  const feat = ps.map((p) => {
    const pl = g.player(p);
    const bf = g.battlefieldOf(p);
    const creatures = bf.filter((o) => isCreature(g, o));
    const power = creatures.reduce((x, o) => x + pw(g, o), 0);
    const board = power + bf.filter((o) => !isCreature(g, o) && !chars(g, o).types.includes('land')).length * 1.5;
    const hand = g.s.lists[p]?.hand.length ?? 0;
    const cmdr = cmdrDamageFrom(g, me, p);
    return {
      p,
      leader: board + Math.max(0, pl.life) / 4 + hand / 2,
      killable: 1 / Math.max(1, pl.life - pl.poison * 3),
      grudge: pol.grudge[p] ?? 0,
      danger: power + (cmdr >= 10 ? cmdr : cmdr / 2),
    };
  });
  const norm = (k: 'leader' | 'killable' | 'grudge' | 'danger') => {
    const max = Math.max(...feat.map((f) => f[k]));
    return (f: (typeof feat)[number]) => (max > 0 ? f[k] / max : 0);
  };
  const nl = norm('leader'), nk = norm('killable'), ng = norm('grudge'), nd = norm('danger');
  let top = 0;
  for (const f of feat) {
    const jitter = hash01(`${g.s.gameId}:${me}:${f.p}:${g.s.turn}`) * 0.6;
    const v = w.leader * nl(f) + w.killable * nk(f) + w.grudge * ng(f) + w.danger * nd(f) + jitter;
    out.set(f.p, v);
    top = Math.max(top, v);
  }
  if (top > 0) for (const [p, v] of out) out.set(p, v / top);
  return out;
}

/** Owner/controller of a target, for preference lookups. */
export function whoseTarget(g: G, t: { kind: 'player' | 'object'; id: string }): PlayerId | undefined {
  return t.kind === 'player' ? (t.id as PlayerId) : g.s.objects[t.id as ObjectId]?.controller;
}
