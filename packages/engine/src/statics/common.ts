import type { GameObject } from '../state.js';
import type { Ctx, StaticCtx } from '../registry.js';
import { matchesFilter, filterCtxFor, type FilterCtx } from '../filters.js';
import { evalNum, ctxForSource } from '../values.js';

export function staticFc(sc: StaticCtx): FilterCtx {
  const fc = filterCtxFor(sc.g, sc.controller, sc.source, sc.svars);
  if (sc.remembered) fc.remembered = sc.remembered;
  return fc;
}
export function matchSubject(sc: StaticCtx, key: string, subject: GameObject | string | null): boolean {
  const spec = sc.st.params[key];
  if (spec === undefined) return true;
  if (subject === null) return false;
  return matchesFilter(staticFc(sc), spec, subject);
}
export function staticNum(sc: StaticCtx, key: string, dflt = 0, casting?: Pick<Ctx, 'x' | 'item'>): number {
  const v = sc.st.params[key];
  if (v === undefined) return dflt;
  const ctx = ctxForSource(sc.g, sc.source, sc.svars);
  if (casting) Object.assign(ctx, casting);
  return evalNum(ctx, v);
}
