import { sfx } from '../../sound/player';
import { BIG_HIT } from '../soundCues';
import type { Scene } from '../scenes';

const SAME_BLOW = 110;
let last = -1e9;
let blow: { power: number; x?: number; damage: number } | null = null;

export function thud(power: number, x?: number): void {
  const now = performance.now();
  if (blow || now - last < SAME_BLOW) return;
  last = now;
  blow = { power, x, damage: 0 };
  setTimeout(() => {
    const b = blow!;
    blow = null;
    sfx(b.damage >= BIG_HIT ? 'hitBig' : 'hit', { x: b.x, gain: b.damage ? 1 : 0.5 + 0.5 * Math.min(1, b.power) });
  }, 12);
}
/** The damage written beside the blow */
export function thudFor(damage: number, x?: number): void {
  if (!damage) return;
  if (!blow) thud(0.6, x);
  if (blow) blow.damage = Math.max(blow.damage, damage);
}
export const heardFalling = (x?: number): void => sfx('die', { x });
export function heardLeaving(b: Extract<Scene, { kind: 'removal' }>, x?: number): void {
  sfx(b.verb === 'Exiled' ? 'exile' : b.exits.some((e) => e.dest === 'graveyard' || e.dest === 'gone') ? 'die' : 'bounce', { x });
}
