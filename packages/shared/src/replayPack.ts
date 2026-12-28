// Compact replays
import type { GameView } from './game.js';

export type Delta =
  | { v: unknown }
  | { o: Record<string, Delta>; x?: string[] }
  | { i: Record<string, Delta> }
  | { s: ([number, number] | { n: unknown[] })[] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function diffJson(a: unknown, b: unknown): Delta | null {
  if (a === b) return null;
  if (Array.isArray(a) && Array.isArray(b)) return diffArray(a, b);
  if (!isObj(a) || !isObj(b)) return { v: b };
  const o: Record<string, Delta> = {};
  for (const [k, v] of Object.entries(b)) {
    if (v === undefined) continue;
    const d: Delta | null = a[k] === undefined ? { v } : diffJson(a[k], v);
    if (d) o[k] = d;
  }
  const x = Object.keys(a).filter((k) => a[k] !== undefined && b[k] === undefined);
  if (!x.length && !Object.keys(o).length) return null;
  return x.length ? { o, x } : { o };
}

function diffArray(a: unknown[], b: unknown[]): Delta | null {
  const at = a.map((v) => JSON.stringify(v));
  const bt = b.map((v) => JSON.stringify(v));
  if (a.length === b.length) {
    const changed = bt.flatMap((t, i) => (t === at[i] ? [] : [i]));
    if (!changed.length) return null;
    if (changed.length * 2 <= b.length) return { i: Object.fromEntries(changed.map((i) => [i, diffJson(a[i], b[i]) ?? { v: b[i] }])) };
  }
  const where = new Map<string, number>();
  at.forEach((t, i) => { if (!where.has(t)) where.set(t, i); });
  const s: ([number, number] | { n: unknown[] })[] = [];
  bt.forEach((t, i) => {
    const last = s.at(-1);
    if (Array.isArray(last) && at[last[0] + last[1]] === t) { last[1]++; return; }
    const from = where.get(t);
    if (from !== undefined) s.push([from, 1]);
    else if (last && !Array.isArray(last)) last.n.push(b[i]);
    else s.push({ n: [b[i]] });
  });
  return { s };
}

export function patchJson(a: unknown, d: Delta): unknown {
  if ('v' in d) return d.v;
  if ('o' in d) {
    const out: Record<string, unknown> = { ...(a as Record<string, unknown>) };
    for (const k of d.x ?? []) delete out[k];
    for (const [k, v] of Object.entries(d.o)) out[k] = patchJson(out[k], v);
    return out;
  }
  const from = a as unknown[];
  if ('i' in d) {
    const out = [...from];
    for (const [i, v] of Object.entries(d.i)) out[Number(i)] = patchJson(out[Number(i)], v);
    return out;
  }
  return d.s.flatMap((p) => (Array.isArray(p) ? from.slice(p[0], p[0] + p[1]) : p.n));
}

/** One frame of a packed replay */
export type ReplayStep = Delta | null;

export const packStep = (prev: GameView | null, next: GameView): ReplayStep => diffJson(prev, next);

export function unpackSteps(prev: GameView | null, steps: readonly ReplayStep[]): GameView[] {
  let cur: unknown = prev;
  return steps.map((s) => (cur = s ? patchJson(cur, s) : cur) as GameView);
}
