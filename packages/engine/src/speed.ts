// CR 702.179
import type { PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import { chars, hasKeyword } from './characteristics.js';
import { registerKeyword, registerValue } from './registry.js';
import { emit } from './events.js';

/** Called by the state-based-action loop */
export function startEngines(g: G): boolean {
  let changed = false;
  for (const id of g.s.battlefield) {
    const o = g.s.objects[id];
    if (!o || o.phasedOut) continue;
    const p = g.s.players.find((x) => x.id === o.controller);
    if (!p || p.speed) continue;
    if (!hasKeyword(chars(g, o), 'Start your engines')) continue;
    p.speed = 1;
    g.log(`${g.pn(p.id)}'s speed becomes 1.`);
    changed = true;
  }
  if (changed) g.touch();
  return changed;
}

export function speedOnLifeLoss(g: G, loser: PlayerId): void {
  const act = g.s.activePlayer;
  if (act === loser) return;
  const p = g.s.players.find((x) => x.id === act);
  if (!p || !p.speed || p.speed >= 4 || !g.opponents(act).includes(loser)) return;
  const tl = (g.s.turnInfo.tally ??= {});
  if (tl['speedUp']) return;
  tl['speedUp'] = 1;
  p.speed++;
  g.log(`${g.pn(act)}'s speed increases to ${p.speed}${p.speed === 4 ? ' (max speed)' : ''}.`);
  emit(g, { type: 'SpeedIncreased', player: act, amount: p.speed });
}

registerKeyword('Start your engines', { passive: true });
registerValue('Count$YourSpeed', (ctx) => ctx.g.player(ctx.controller).speed ?? 0);
export const isMaxSpeed = (g: G, pid: PlayerId) => (g.player(pid).speed ?? 0) >= 4;
