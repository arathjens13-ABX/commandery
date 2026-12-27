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
  /** Unblocked attackers whose hit on a player the style shows. HitFx then waits for `land` before the life total drops. */
  strikes: Set<ObjectId>;
  /** How long a spell is on its way to its target, so its own effect waits for it (ms). */
  flight: number;
}
export const claims: Claims = { exits: new Map(), blocks: new Set(), charges: false, blows: new Set(), strikes: new Set(), flight: 0 };
export function clearClaims(): void {
  claims.exits = new Map();
  claims.blows = new Set();
  claims.blocks = new Set();
  claims.charges = false;
  claims.strikes = new Set();
  claims.flight = 0;
}

/** Hits on a player that wait for the style to show them landing. None waits longer than this, whatever becomes of the scene. */
const LATEST = 6000;
const landings = new Map<ObjectId, () => void>();
export function awaitLanding(attacker: ObjectId, then: () => void): void {
  landings.get(attacker)?.();
  const go = () => {
    clearTimeout(t);
    if (landings.get(attacker) === go) landings.delete(attacker);
    then();
  };
  const t = setTimeout(go, LATEST);
  landings.set(attacker, go);
}
export const land = (attacker: ObjectId): void => landings.get(attacker)?.();
export function landAll(): void {
  for (const go of [...landings.values()]) go();
}
