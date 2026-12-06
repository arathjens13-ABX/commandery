// Which manual table tools may be used right now (mirrors the engine's rules so the UI can disable them up front).
import type { ManualOp } from '@commandery/shared';

export const MANUAL_WHY = 'Manual tools are available only while you hold priority or are resolving a manual effect.';
export const RATED_WHY = 'Rated game: only tap, attach, transform, turn face up, reveal and notes are allowed, and other tools only while resolving a manual effect.';

export const RATED_OK_OPS: ManualOp['op'][] = ['note', 'reveal', 'tap', 'attach', 'transform', 'turnFaceUp', 'roll', 'randomPlayer', 'revealTop'];

export interface ManualState {
  /** The engine would accept manual ops now (priority holder or manual resolution). */
  manualAllowed: boolean;
  rated: boolean;
  /** A manualResolve decision is pending (all tools allowed even when rated). */
  resolving: boolean;
}

export function opAllowed(s: ManualState, op: ManualOp['op']): { ok: boolean; why?: string } {
  if (!s.manualAllowed) return { ok: false, why: MANUAL_WHY };
  if (s.rated && !s.resolving && !RATED_OK_OPS.includes(op)) return { ok: false, why: RATED_WHY };
  return { ok: true };
}
