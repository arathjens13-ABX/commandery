// Rad counters (Fallout, 725-ish): at the beginning of your precombat main phase, if you have rad counters, mill that many cards. For each
// nonland card milled this way, lose 1 life and remove a rad counter. (A triggered ability in the rules; resolved directly here.)
import type { PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import type { Gen } from './util.js';
import { millCards, removeCounters, loseLife, gainLifeOrInstead } from './ops.js';
import { queryStatic } from './statics.js';
import { chars } from './characteristics.js';

export function* radiation(g: G, who: PlayerId): Gen<void> {
  const p = g.player(who);
  const n = p.counters.RAD ?? 0;
  if (n <= 0 || p.status !== 'playing') return;
  g.log(`${g.pn(who)} has ${n} rad counter${n === 1 ? '' : 's'}: mills ${n}.`);
  const milled = yield* millCards(g, who, n);
  const nonland = milled.filter((o) => !chars(g, o).types.includes('land')).length;
  if (nonland > 0) {
    // "You gain life rather than lose life from radiation" (Strong, the Brutish Thespian)
    const gains = queryStatic(g, 'GainLifeRadiation', who);
    if (gains) yield* gainLifeOrInstead(g, who, nonland); else loseLife(g, who, nonland);
    removeCounters(g, { kind: 'player', id: who }, 'RAD', nonland);
    g.log(`${g.pn(who)} ${gains ? 'gains' : 'loses'} ${nonland} life and removes ${nonland} rad counter${nonland === 1 ? '' : 's'}.`);
  }
}
