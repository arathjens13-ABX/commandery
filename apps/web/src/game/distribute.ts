// Helpers for the `distribute` decision (divided damage / counters / combat damage assignment).
// The amounts always add up to the total: giving one target more takes it from the others, and the other way round,
// so there is never a "2 left to assign" state to fix by hand.
import type { Decision, TargetRef } from '@commandery/shared';

export type DistributeDecision = Extract<Decision, { kind: 'distribute' }>;
export type Amounts = Record<string, number>;

export function refKey(r: TargetRef): string {
  return `${r.kind}:${r.id}`;
}

interface Slot {
  key: string;
  min: number;
  max: number;
  /** Damage it takes before trample lets any through; its minimum when nothing tramples over it. */
  floor: number;
}

function slotsOf(d: DistributeDecision): { others: Slot[]; defender: Slot | null } {
  const defKey = d.defender ? refKey(d.defender) : null;
  const all = d.targets.map((t) => ({ key: refKey(t.ref), min: t.min, max: t.max ?? Infinity, floor: Math.max(t.min, Math.min(t.lethal ?? 0, t.max ?? Infinity)) }));
  return { others: all.filter((s) => s.key !== defKey), defender: all.find((s) => s.key === defKey) ?? null };
}

/** Lethal damage and no more to as many creatures as it can kill (cheapest first); the rest goes to the player behind a
 *  trampler, else to the first target with room. */
export function initDistribute(d: DistributeDecision): Amounts {
  const { others, defender } = slotsOf(d);
  const a: Amounts = {};
  let left = d.total;
  const give = (s: Slot, want: number) => {
    const n = Math.max(0, Math.min(left, want, s.max - (a[s.key] ?? 0)));
    a[s.key] = (a[s.key] ?? 0) + n;
    left -= n;
  };
  for (const s of defender ? [...others, defender] : others) give(s, s.min);
  for (const s of [...others].sort((x, y) => x.floor - y.floor)) if (s.floor - a[s.key]! <= left) give(s, s.floor - a[s.key]!);
  if (defender && others.every((s) => a[s.key]! >= s.floor)) give(defender, left);
  // damage left over that can't kill anything else: onto a creature it doesn't kill yet, else the first with room
  for (const s of [...others.filter((o) => a[o.key]! < o.floor), ...others]) give(s, left);
  return a;
}

/** Give `ref` as close to `want` as the rules allow, taking from or handing to the other targets. */
export function setAmount(d: DistributeDecision, a: Amounts, ref: TargetRef, want: number): Amounts {
  const { others, defender } = slotsOf(d);
  const key = refKey(ref);
  const cur = a[key] ?? 0;
  if (!Number.isFinite(want)) return a;
  const out = { ...a };
  /** Move up to n off a target, never below `keep`; returns how much moved. */
  const take = (s: Slot, n: number, keep: number) => {
    const x = Math.max(0, Math.min(n, out[s.key]! - keep));
    out[s.key]! -= x;
    return x;
  };
  const put = (s: Slot, n: number, upTo: number) => {
    const x = Math.max(0, Math.min(n, Math.min(upTo, s.max) - out[s.key]!));
    out[s.key]! += x;
    return x;
  };

  if (defender && key === defender.key) {
    const most = Math.min(defender.max, d.total - others.reduce((n, s) => n + s.floor, 0));
    const next = Math.max(defender.min, Math.min(Math.trunc(want), most));
    if (most < 0 || next === cur) return a;
    out[key] = next;
    if (next < cur) {
      let n = cur - next;
      for (const s of others) n -= put(s, n, Infinity);
      out[key]! += n;
      return out;
    }
    // every creature gets its lethal damage first; whatever is above that pays for the player's share
    let n = next - cur;
    for (const s of others) n += put(s, Infinity, s.floor);
    for (const s of [...others].reverse()) n -= take(s, n, s.floor);
    return out;
  }

  const me = others.find((s) => s.key === key);
  if (!me) return a;
  const rest = others.filter((s) => s.key !== key);
  const next = Math.max(me.min, Math.min(Math.trunc(want), me.max));
  if (next > cur) {
    let n = next - cur;
    if (defender) n -= take(defender, n, defender.min);
    for (const s of [...rest].reverse()) n -= take(s, n, s.floor);
    for (const s of [...rest].reverse()) n -= take(s, n, s.min);
    out[key] = next - n;
    return out;
  }
  // while the player is being hit, or there is no other creature to take it, a blocker keeps its lethal damage
  const low = defender && (out[defender.key]! > 0 || !rest.length) ? Math.min(cur, Math.max(next, me.floor)) : next;
  out[key] = low;
  let n = cur - low;
  for (const s of rest) n -= put(s, n, s.floor);
  if (defender && low >= me.floor && rest.every((s) => out[s.key]! >= s.floor)) n -= put(defender, n, Infinity);
  for (const s of rest) n -= put(s, n, Infinity);
  out[key]! += n;
  return out;
}

export function sameAmounts(a: Amounts, b: Amounts): boolean {
  return Object.keys({ ...a, ...b }).every((k) => (a[k] ?? 0) === (b[k] ?? 0));
}

export function distributeResponse(d: DistributeDecision, a: Amounts): { ref: TargetRef; amount: number }[] {
  return d.targets.map((t) => ({ ref: t.ref, amount: a[refKey(t.ref)] ?? 0 }));
}
