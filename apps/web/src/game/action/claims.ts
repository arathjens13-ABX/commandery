// What the chosen action style plays itself in the current update, so the board's own motion (BoardMotion) and the hits
// (HitFx) leave it out. Written by ActionFx, which is drawn before both, and read by them in the same update.
import type { ObjectId } from '@commandery/shared';

interface Claims {
  /** Cards that left: false when the style shows the card leaving, or how long the card waits in place first (ms). */
  exits: Map<ObjectId, number | false>;
  /** Attackers whose blockers step up in the style's own way. */
  blocks: Set<ObjectId>;
  /** Attackers set out in the style's own way. */
  charges: boolean;
  /** Creatures whose combat damage the style shows. */
  blows: Set<ObjectId>;
}
export const claims: Claims = { exits: new Map(), blocks: new Set(), charges: false, blows: new Set() };
export function clearClaims(): void {
  claims.exits = new Map();
  claims.blows = new Set();
  claims.blocks = new Set();
  claims.charges = false;
}
