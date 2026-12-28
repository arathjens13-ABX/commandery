import type { ObjectId } from '@commandery/shared';

interface Claims {
  exits: Map<ObjectId, number | false>;
  blocks: Set<ObjectId>;
  charges: boolean;
  /** Creatures whose combat damage the style shows. */
  blows: Set<ObjectId>;
  strikes: Set<ObjectId>;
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
