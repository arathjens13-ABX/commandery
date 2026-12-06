// Pile arrangement helpers for the `arrange` decision (scry / surveil / mulligan bottom / trigger order ...).
import type { Decision, ObjectId } from '@commandery/shared';

export type ArrangeDecision = Extract<Decision, { kind: 'arrange' }>;
export interface ArrangeState {
  piles: Record<string, ObjectId[]>;
  /** Cards not placed in any pile. */
  pool: ObjectId[];
}

/** If total pile capacity covers every card, all cards must be placed; else leftovers may stay unplaced (mulligan bottom). */
export function mustPlaceAll(d: ArrangeDecision): boolean {
  const cap = d.piles.reduce((n, p) => n + p.max, 0);
  return cap >= d.cards.length;
}

export function initArrange(d: ArrangeDecision): ArrangeState {
  const piles: Record<string, ObjectId[]> = {};
  for (const p of d.piles) piles[p.id] = [];
  if (mustPlaceAll(d) && d.piles.length) {
    // default: everything stays in the first pile (e.g. keep scried cards on top)
    piles[d.piles[0]!.id] = [...d.cards];
    return { piles, pool: [] };
  }
  return { piles, pool: [...d.cards] };
}

function without(list: ObjectId[], card: ObjectId): ObjectId[] {
  return list.filter((c) => c !== card);
}

/** Move a card to a pile (or the pool when pileId is null) at index (end by default). Pure. */
export function moveCard(s: ArrangeState, card: ObjectId, pileId: string | null, index?: number): ArrangeState {
  const piles: Record<string, ObjectId[]> = {};
  for (const [k, v] of Object.entries(s.piles)) piles[k] = without(v, card);
  let pool = without(s.pool, card);
  const target = pileId === null ? pool : piles[pileId];
  if (!target) return s;
  const at = index == null ? target.length : Math.max(0, Math.min(index, target.length));
  target.splice(at, 0, card);
  if (pileId === null) pool = target;
  return { piles, pool };
}

/** Shift a card within its pile (ordering): dir -1 = toward the top/first. */
export function shiftCard(s: ArrangeState, pileId: string, card: ObjectId, dir: -1 | 1): ArrangeState {
  const list = s.piles[pileId];
  if (!list) return s;
  const i = list.indexOf(card);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return s;
  const next = list.slice();
  [next[i], next[j]] = [next[j]!, next[i]!];
  return { ...s, piles: { ...s.piles, [pileId]: next } };
}

export function validateArrange(d: ArrangeDecision, s: ArrangeState): string[] {
  const errs: string[] = [];
  for (const p of d.piles) {
    const n = s.piles[p.id]?.length ?? 0;
    if (n < p.min) errs.push(`${p.label}: needs at least ${p.min} (has ${n})`);
    if (n > p.max) errs.push(`${p.label}: at most ${p.max} (has ${n})`);
  }
  if (mustPlaceAll(d) && s.pool.length) errs.push(`${s.pool.length} card${s.pool.length === 1 ? '' : 's'} not placed`);
  return errs;
}

export function arrangeResponse(d: ArrangeDecision, s: ArrangeState): Record<string, ObjectId[]> {
  const out: Record<string, ObjectId[]> = {};
  for (const p of d.piles) out[p.id] = [...(s.piles[p.id] ?? [])];
  return out;
}
