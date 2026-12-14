// Auto-pay: backtracking assignment of mana-cost slots to pool mana + source activations (PLAN §4.4).
// Handles generic, coloured, {C}, {S}, hybrid, two-brid ({2/W}), Phyrexian ({G/P}: colour or 2 life); X must be resolved first.
import type { ManaPool, ManaSymbol } from '@commandery/shared';
import type { CostSlot } from './mana.js';
import { emptyPool, MANA_SYMBOLS } from './mana.js';

export interface SolverSource {
  /** options of a single activation; each inner array is one possible output */
  options: ManaSymbol[][];
  /** lower = preferred (used first) */
  rank: number;
  /** Sources sharing a group can't both be used (e.g. two {T} mana abilities of the same land). */
  group?: string;
  /** Sources of one group that share this key can be used together (storage units: one activation removing several counters). */
  share?: string;
  /**
   * "Filter" sources (Signets, filter lands: `{1},{T}: Add {R}{G}`): the mana cost that has to be paid to activate. It is paid
   * from the pool / other sources, never from this source's own output, and the output only becomes available afterwards.
   */
  inputs?: CostSlot[];
}
export interface SolverTap {
  src: number;
  option: number;
  /** filter sources: the exact mana (from the pool or other sources) that pays the activation cost */
  feed?: ManaSymbol[];
}
export interface Solution {
  taps: SolverTap[];
  poolUse: ManaPool;
  phyLife: number;
}
export interface SolveOpts {
  life: number;
  /** player may pay life for Phyrexian symbols (life must stay > 0) */
  allowLife: boolean;
  budget?: number;
  /** order in which symbols are tried (default W U B R G C): lets callers say which mana to spend first */
  symOrder?: ManaSymbol[];
}

type Req =
  | { k: 'sym'; accept: ManaSymbol[]; feed?: SolverTap }
  | { k: 'two'; c: ManaSymbol; feed?: SolverTap } // color or 2 generic
  | { k: 'phy'; accept: ManaSymbol[]; feed?: SolverTap } // color or 2 life
  | { k: 'gen'; feed?: SolverTap }
  | { k: 'release'; extra: ManaSymbol[] }; // a filter source's activation cost is paid: its (remaining) output becomes available

interface Node { r: Req; next: Node | null }

function toReqs(slots: CostSlot[], feed?: SolverTap): Req[] {
  const colored: Req[] = [];
  const flex: Req[] = [];
  const gen: Req[] = [];
  for (const s of slots) {
    switch (s.t) {
      case 'generic': for (let i = 0; i < s.n; i++) gen.push({ k: 'gen', feed }); break;
      case 'snow': gen.push({ k: 'gen', feed }); break;
      case 'x': break;
      case 'color': colored.push({ k: 'sym', accept: [s.c], feed }); break;
      case 'colorless': colored.push({ k: 'sym', accept: ['C'], feed }); break;
      case 'hybrid': flex.push({ k: 'sym', accept: s.opts as ManaSymbol[], feed }); break;
      case 'twobrid': flex.push({ k: 'two', c: s.c, feed }); break;
      case 'phyrexian': flex.push({ k: 'phy', accept: s.opts as ManaSymbol[], feed }); break;
    }
  }
  return [...colored, ...flex, ...gen];
}

function chain(reqs: Req[], tail: Node | null): Node | null {
  let n = tail;
  for (let i = reqs.length - 1; i >= 0; i--) n = { r: reqs[i], next: n };
  return n;
}

export function solveCost(slots: CostSlot[], pool: ManaPool, sources: SolverSource[], opts: SolveOpts): Solution | null {
  const poolLeft = { ...pool };
  const floatLeft = emptyPool();
  const used: boolean[] = sources.map(() => false);
  const groupUsed = new Map<string, { share?: string; n: number }>();
  const taps: SolverTap[] = [];
  const poolUse = emptyPool();
  let phyLife = 0;
  let budget = opts.budget ?? 20000;
  // source order: low rank first
  const order = sources.map((_, i) => i).sort((a, b) => sources[a].rank - sources[b].rank);

  function rec(n: Node | null): boolean {
    if (--budget < 0) return false;
    if (!n) return true;
    const r = n.r;
    switch (r.k) {
      case 'release': {
        for (const sy of r.extra) floatLeft[sy]++;
        if (rec(n.next)) return true;
        for (const sy of r.extra) floatLeft[sy]--;
        return false;
      }
      case 'two': {
        // try the colour first, then two generic
        if (attemptSym([r.c], n.next, r.feed)) return true;
        return rec({ r: { k: 'gen', feed: r.feed }, next: { r: { k: 'gen', feed: r.feed }, next: n.next } });
      }
      case 'phy': {
        if (attemptSym(r.accept, n.next, r.feed)) return true;
        if (opts.allowLife && opts.life - 2 * (phyLife + 1) > 0) {
          phyLife++;
          if (rec(n.next)) return true;
          phyLife--;
        }
        return false;
      }
      case 'sym': return attemptSym(r.accept, n.next, r.feed);
      case 'gen': return attemptSym('any', n.next, r.feed);
    }
  }

  function attemptSym(accept: ManaSymbol[] | 'any', rest: Node | null, feed?: SolverTap): boolean {
    const baseOrder = opts.symOrder ?? MANA_SYMBOLS;
    // generic mana from the pool: colourless first, then the colour there is most of (keeps the colours later costs need)
    const syms = accept === 'any'
      ? (opts.symOrder ? baseOrder : [...baseOrder].sort((a, b) => (a === 'C' ? -1 : b === 'C' ? 1 : poolLeft[b] - poolLeft[a])))
      : opts.symOrder ? baseOrder.filter((x) => accept.includes(x)) : accept;
    // 1. pool
    for (const sy of syms) {
      if (poolLeft[sy] > 0) {
        poolLeft[sy]--; poolUse[sy]++;
        feed?.feed!.push(sy);
        if (rec(rest)) return true;
        feed?.feed!.pop();
        poolLeft[sy]++; poolUse[sy]--;
      }
    }
    // 2. floating leftovers from earlier taps
    for (const sy of syms) {
      if (floatLeft[sy] > 0) {
        floatLeft[sy]--;
        feed?.feed!.push(sy);
        if (rec(rest)) return true;
        feed?.feed!.pop();
        floatLeft[sy]++;
      }
    }
    // 3. tap a new source
    const triedSig = new Set<string>();
    for (const si of order) {
      if (used[si]) continue;
      const grp = sources[si].group;
      const share = sources[si].share;
      const gu = grp ? groupUsed.get(grp) : undefined;
      if (gu && !(share && gu.share === share)) continue;
      // symmetric sources (same option signature) only tried once
      const inputs = sources[si].inputs;
      const sig = sources[si].options.map((o) => o.join('')).join('|') + '#' + sources[si].rank + (inputs ? '@' + JSON.stringify(inputs) : '');
      if (triedSig.has(sig)) continue;
      triedSig.add(sig);
      const opts2 = sources[si].options;
      for (let oi = 0; oi < opts2.length; oi++) {
        const o = opts2[oi];
        const hit = o.find((sy) => syms.includes(sy));
        if (!hit) continue;
        // apply
        used[si] = true;
        if (grp) groupUsed.set(grp, { share, n: (gu?.n ?? 0) + 1 });
        const tap: SolverTap = { src: si, option: oi };
        taps.push(tap);
        feed?.feed!.push(hit);
        const extra: ManaSymbol[] = [];
        let consumed = false;
        for (const sy of o) {
          if (!consumed && sy === hit) { consumed = true; continue; }
          extra.push(sy);
        }
        let ok: boolean;
        if (inputs && inputs.length) {
          // the activation cost is paid first (from sources other than this one); the rest of the output only exists afterwards
          tap.feed = [];
          ok = rec(chain(toReqs(inputs, tap), { r: { k: 'release', extra }, next: rest }));
        } else {
          for (const sy of extra) floatLeft[sy]++;
          ok = rec(rest);
          if (!ok) for (const sy of extra) floatLeft[sy]--;
        }
        if (ok) return true;
        // undo
        feed?.feed!.pop();
        taps.pop();
        used[si] = false;
        if (grp) { if (gu) groupUsed.set(grp, gu); else groupUsed.delete(grp); }
      }
    }
    return false;
  }

  if (!rec(chain(toReqs(slots), null))) return null;
  return { taps: taps.map((t) => ({ ...t, feed: t.feed ? [...t.feed] : undefined })), poolUse: { ...poolUse }, phyLife };
}

/** Quick feasibility check. */
export function canSolve(slots: CostSlot[], pool: ManaPool, sources: SolverSource[], opts: SolveOpts): boolean {
  return solveCost(slots, pool, sources, opts) !== null;
}
