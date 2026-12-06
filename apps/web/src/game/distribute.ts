// Helpers for the `distribute` decision (divided damage / counters / combat damage assignment).
import type { Decision, TargetRef } from '@commandery/shared';

export type DistributeDecision = Extract<Decision, { kind: 'distribute' }>;

export function refKey(r: TargetRef): string {
  return `${r.kind}:${r.id}`;
}

export function initDistribute(d: DistributeDecision): Record<string, number> {
  const out: Record<string, number> = {};
  let left = d.total;
  // satisfy minimums first
  for (const t of d.targets) {
    const n = Math.min(left, t.min);
    out[refKey(t.ref)] = n;
    left -= n;
  }
  // dump the remainder on the first target that can take it
  for (const t of d.targets) {
    if (left <= 0) break;
    const k = refKey(t.ref);
    const room = (t.max ?? Infinity) - (out[k] ?? 0);
    const add = Math.min(left, room);
    out[k] = (out[k] ?? 0) + add;
    left -= add;
  }
  return out;
}

export function distributeSum(a: Record<string, number>): number {
  return Object.values(a).reduce((n, v) => n + v, 0);
}

export function validateDistribute(d: DistributeDecision, a: Record<string, number>): string[] {
  const errs: string[] = [];
  const sum = distributeSum(a);
  if (sum !== d.total) errs.push(`Total must be ${d.total} (currently ${sum})`);
  for (const t of d.targets) {
    const v = a[refKey(t.ref)] ?? 0;
    if (v < t.min) errs.push(`Minimum ${t.min} for a target`);
    if (t.max != null && v > t.max) errs.push(`Maximum ${t.max} for a target`);
  }
  return errs;
}

/** Step one target by delta, clamped to [min,max] and the remaining total budget. */
export function stepAmount(d: DistributeDecision, a: Record<string, number>, ref: TargetRef, delta: number): Record<string, number> {
  const t = d.targets.find((x) => refKey(x.ref) === refKey(ref));
  if (!t) return a;
  const k = refKey(ref);
  const cur = a[k] ?? 0;
  const budget = d.total - (distributeSum(a) - cur);
  const next = Math.max(t.min, Math.min(t.max ?? Infinity, budget, cur + delta));
  return { ...a, [k]: next };
}

export function distributeResponse(d: DistributeDecision, a: Record<string, number>): { ref: TargetRef; amount: number }[] {
  return d.targets.map((t) => ({ ref: t.ref, amount: a[refKey(t.ref)] ?? 0 }));
}
