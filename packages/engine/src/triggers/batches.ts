// Trigger modes for keyword actions
import { registerTrigger, type TrigCtx } from '../registry.js';
import type { GameEvent } from '../state.js';
import { validCard, validPlayer } from './common.js';

const mine = (tc: TrigCtx, ev: GameEvent): boolean => validPlayer(tc, ev, 'ValidPlayer', ev.player);
const queuedFor = (tc: TrigCtx) => tc.g.s.pending.find((x) => x.source === tc.source.id && x.trigger.raw === tc.trig.raw);

registerTrigger('SacrificedOnce', {
  handledParams: ['ValidCard', 'ValidPlayer'],
  events: ['Sacrificed'],
  matches: (tc, ev) => validCard(tc, ev) && mine(tc, ev) && !queuedFor(tc),
});
registerTrigger('UntapAll', {
  handledParams: ['ValidCards', 'ValidPlayer', 'Phase', 'PlayerTurn'],
  events: ['Untaps'],
  matches(tc, ev) {
    if (tc.trig.params.Phase === 'Untap' && tc.g.s.step !== 'untap') return false;
    if (!validCard(tc, ev, 'ValidCards') || !mine(tc, ev)) return false;
    const queued = tc.g.s.pending.filter((x) => x.source === tc.source.id && x.trigger.raw === tc.trig.raw);
    for (const t of queued) t.event = { ...t.event, amount: (t.event.amount ?? 1) + 1 };
    if (queued.length) return false;
    tc.event = { ...ev, amount: 1 };
    return true;
  },
});
registerTrigger('Forage', { handledParams: ['ValidPlayer'], events: ['Forage'], matches: mine });
registerTrigger('Discover', { handledParams: ['ValidPlayer'], events: ['Discovered'], matches: mine });
registerTrigger('ManifestDread', { handledParams: ['ValidPlayer'], events: ['ManifestedDread'], matches: mine });
registerTrigger('PayLife', { handledParams: ['ValidPlayer'], events: ['PaidLife'], matches: mine });
registerTrigger('Foretell', { handledParams: ['ValidPlayer'], events: ['Foretold'], matches: mine });
registerTrigger('CaseSolved', { handledParams: ['ValidPlayer', 'ValidCard'], events: ['CaseSolved'], matches: (tc, ev) => validCard(tc, ev) && mine(tc, ev) });
registerTrigger('Enlisted', { handledParams: ['ValidCard'], events: ['Enlisted'], matches: (tc, ev) => validCard(tc, ev) });
registerTrigger('Championed', {
  handledParams: ['ValidCard', 'ValidSource'],
  events: ['Championed'],
  matches: (tc, ev) => validCard(tc, ev) && (tc.trig.params.ValidSource !== 'Card.Self' || ev.source === tc.source.id),
});
// Paid$ True
registerTrigger('PayEcho', { handledParams: ['ValidCard', 'Paid'], events: ['PaidEcho'], matches: (tc, ev) => tc.trig.params.Paid !== 'False' && validCard(tc, ev) });
registerTrigger('BecomesSaddled', {
  handledParams: ['ValidSaddled', 'FirstTimeSaddled'],
  events: ['BecameSaddled'],
  matches: (tc, ev) => validCard(tc, ev, 'ValidSaddled') && (tc.trig.params.FirstTimeSaddled !== 'True' || ev.extra?.first === true),
});
registerTrigger('CounterTypeAddedAll', {
  handledParams: ['ValidObject', 'FirstTime'],
  events: ['CounterAdded'],
  matches: (tc, ev) => !!ev.card && validCard(tc, ev, 'ValidObject') && (tc.trig.params.FirstTime !== 'True' || ev.extra?.firstThisTurn === true),
});
registerTrigger('ExcessDamageAll', {
  handledParams: ['ValidTarget', 'CombatDamage'],
  events: ['ExcessDamage'],
  matches: (tc, ev) => validCard(tc, ev, 'ValidTarget') && (tc.trig.params.CombatDamage !== 'False' || !ev.isCombat) && (tc.trig.params.CombatDamage !== 'True' || !!ev.isCombat) && !queuedFor(tc),
});
