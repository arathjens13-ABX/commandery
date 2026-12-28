import type { ObjectId, PlayerId } from '@commandery/shared';
import { seedFromString } from './rng.js';
import { chars } from './characteristics.js';
import type { G } from './core.js';
import type { GameObject } from './state.js';

export type Personality = 'balanced' | 'vengeful' | 'opportunist' | 'kingslayer';
export const PERSONALITIES: Personality[] = ['balanced', 'vengeful', 'opportunist', 'kingslayer'];

/** How much each personality weighs */
const WEIGHTS: Record<Personality, { leader: number; killable: number; grudge: number; danger: number }> = {
  balanced: { leader: 1, killable: 1, grudge: 1, danger: 1 },
  vengeful: { leader: 0.5, killable: 0.5, grudge: 2.5, danger: 1 },
  opportunist: { leader: 0.5, killable: 2.5, grudge: 0.5, danger: 0.5 },
  kingslayer: { leader: 2.5, killable: 0.5, grudge: 0.5, danger: 1 },
};

export interface Politics {
  personality?: Personality;
  grudge: Record<PlayerId, number>;
  seen: Set<string>;
  lastTurn: number;
}
export function newPolitics(): Politics { return { grudge: {}, seen: new Set(), lastTurn: 0 }; }

export function hash01(str: string): number { return (seedFromString(str)[0] >>> 0) / 4294967296; }

export function personalityOf(g: G, pol: Politics, me: PlayerId): Personality {
  if (!pol.personality) {
    const base = Math.floor(hash01(`${g.s.gameId}:persona`) * PERSONALITIES.length);
    pol.personality = PERSONALITIES[(base + g.player(me).seat) % PERSONALITIES.length];
  }
  return pol.personality;
}

/** Archenemy */
function archenemyOf(g: G): PlayerId | undefined {
  const v = g.s.variant;
  if (v?.kind !== 'archenemy' || !v.archenemy) return undefined;
  return g.player(v.archenemy).status === 'playing' ? v.archenemy : undefined;
}

export function foes(g: G, me: PlayerId): PlayerId[] {
  const opps = g.alivePlayers().map((p) => p.id).filter((p) => p !== me);
  const ae = archenemyOf(g);
  if (ae && ae !== me) return opps.filter((p) => p === ae);
  return opps;
}
/** True for players on my side */
export function friendly(g: G, me: PlayerId, p: PlayerId): boolean {
  if (p === me) return true;
  const ae = archenemyOf(g);
  return !!ae && ae !== me && p !== ae;
}

const HOSTILE_STACK = /destroy|exile|damage|counter target|return target|tap target|gets -\d|sacrifice|discard|loses|steal|gain control/i;

export function observe(g: G, pol: Politics, me: PlayerId): void {
  const s = g.s;
  if (s.turn !== pol.lastTurn) {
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

function cmdrDamageFrom(g: G, me: PlayerId, p: PlayerId): number {
  const mine = g.player(me).cmdrDamage;
  let best = 0;
  for (const key of g.player(p).commanderKeys) best = Math.max(best, mine[key] ?? 0);
  return best;
}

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

export function whoseTarget(g: G, t: { kind: 'player' | 'object'; id: string }): PlayerId | undefined {
  return t.kind === 'player' ? (t.id as PlayerId) : g.s.objects[t.id as ObjectId]?.controller;
}
