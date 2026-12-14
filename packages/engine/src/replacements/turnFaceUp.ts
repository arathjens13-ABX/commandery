// Replacement `Event$ TurnFaceUp`: "As CARDNAME is turned face up, ..." (Hooded Hydra's five counters, Gift of Doom's attach).
// Face-down permanents have no abilities, so this runs right after the card is face up again, before anything else happens.
import { registerReplacement } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { ctxFor, runChain } from '../resolve.js';
import { matchesFilter, filterCtxFor } from '../filters.js';
import { applyReplacements } from '../replace.js';
import type { G } from '../core.js';
import type { GameObject } from '../state.js';
import type { Gen } from '../util.js';

registerReplacement('TurnFaceUp', {
  handledParams: ['ActiveZones', 'ValidCard', 'ReplaceWith', 'Description'],
  applies(rc, ev) {
    const p = rc.repl.params;
    if (!p.ReplaceWith || !ev.card || !svarAbility(rc.svars, p.ReplaceWith)) return false;
    const o = rc.g.obj(ev.card);
    if (!o) return false;
    if (p.ValidCard && !matchesFilter(filterCtxFor(rc.g, rc.controller, rc.source), p.ValidCard, o)) return false;
    return true;
  },
  *apply(rc, ev) {
    const sub = svarAbility(rc.svars, rc.repl.params.ReplaceWith)!;
    const ctx = ctxFor(rc.g, { controller: rc.controller, source: rc.source, svars: rc.svars, event: ev });
    yield* runChain(ctx, sub, rc.repl.params.ReplaceWith!);
    return { ev };
  },
});

/** Runs the "as it is turned face up" replacements for a permanent that was just turned face up. */
export function* turnedFaceUp(g: G, o: GameObject): Gen<void> {
  yield* applyReplacements(g, { type: 'TurnFaceUp', card: o.id, player: o.controller } as never);
}
