// The four elemental bendings (Avatar): "whenever you waterbend, earthbend, firebend, or airbend" (Avatar Aang), and whether
// all four were done this turn.
import type { PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import { emit } from './events.js';

export type Bend = 'water' | 'earth' | 'fire' | 'air';
const KINDS: Bend[] = ['water', 'earth', 'fire', 'air'];
const key = (player: PlayerId, kind: Bend) => `bend:${kind}:${player}`;

export function bent(g: G, player: PlayerId, kind: Bend): void {
  (g.s.turnInfo.tally ??= {})[key(player, kind)] = 1;
  emit(g, { type: 'ElementalBend', player });
}
export const allFourBent = (g: G, player: PlayerId): boolean => KINDS.every((k) => !!g.s.turnInfo.tally?.[key(player, k)]);
