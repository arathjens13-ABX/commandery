// "Players can't search libraries" (Leonin Arbiter, Aven Mindcensor's cousins). Arbiter's "any player may pay {2} for that
// player to ignore this effect until end of turn" is offered to the searching player as the search happens.
import type { G } from '../core.js';
import type { PlayerId } from '@commandery/shared';
import type { Gen } from '../util.js';
import { activeStatics } from '../statics.js';
import { matchSubject } from './common.js';
import { canAffordSlots, payManaSlots } from '../cast.js';
import { parseManaCost } from '../mana.js';

export function* maySearch(g: G, player: PlayerId): Gen<boolean> {
  const locks = activeStatics(g, 'Continuous').filter((sc) => /\bCantSearchLibrary\b/.test(sc.st.params.AddKeyword ?? '') && matchSubject(sc, 'Affected', player));
  for (const sc of locks) {
    const key = `searchok:${player}:${sc.source.id}`;
    if (g.s.turnInfo.tally?.[key]) continue;
    const cost = sc.st.params.IgnoreEffectCost;
    const slots = cost ? parseManaCost(`{${cost}}`).slots : [];
    if (cost && canAffordSlots(g, player, slots)) {
      const resp = yield { kind: 'chooseOption', purpose: 'optional', player, sourceId: sc.source.id, prompt: `${g.nameOf(sc.source)}: pay {${cost}} to search libraries this turn?`, options: [{ id: 'yes', label: 'Pay' }, { id: 'no', label: "Don't pay" }], min: 1, max: 1, cancellable: false };
      if (resp.kind === 'options' && resp.ids[0] === 'yes' && (yield* payManaSlots(g, player, slots, sc.source, true))) {
        (g.s.turnInfo.tally ??= {})[key] = 1;
        continue;
      }
    }
    g.log(`${g.pn(player)} can't search libraries (${g.nameOf(sc.source)}).`, { kind: 'game', player });
    return false;
  }
  return true;
}
