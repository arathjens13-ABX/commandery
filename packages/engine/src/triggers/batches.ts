// Trigger modes for keyword actions: forage, discover, manifest dread, enlist, champion, saddle, foretell and friends.
import { registerTrigger, type TrigCtx } from '../registry.js';
import type { GameEvent } from '../state.js';
import { validCard, validPlayer } from './common.js';

const mine = (tc: TrigCtx, ev: GameEvent): boolean => validPlayer(tc, ev, 'ValidPlayer', ev.player);
const queuedFor = (tc: TrigCtx) => tc.g.s.pending.find((x) => x.source === tc.source.id && x.trigger.raw === tc.trig.raw);

// "Whenever you sacrifice one or more Foods": once however many go at the same time
registerTrigger('SacrificedOnce', {
  handledParams: ['ValidCard', 'ValidPlayer'],
  events: ['Sacrificed'],
  matches: (tc, ev) => validCard(tc, ev) && mine(tc, ev) && !queuedFor(tc),
});
// "Whenever you untap one or more permanents during your untap step": once, with how many (TriggerCount$Amount)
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
// "When a Faerie is championed with CARDNAME": the exiled card and the permanent that championed it
registerTrigger('Championed', {
  handledParams: ['ValidCard', 'ValidSource'],
  events: ['Championed'],
  matches: (tc, ev) => validCard(tc, ev) && (tc.trig.params.ValidSource !== 'Card.Self' || ev.source === tc.source.id),
});
// Paid$ True: only when the cost was paid (the event is only sent then)
registerTrigger('PayEcho', { handledParams: ['ValidCard', 'Paid'], events: ['PaidEcho'], matches: (tc, ev) => tc.trig.params.Paid !== 'False' && validCard(tc, ev) });
registerTrigger('BecomesSaddled', {
  handledParams: ['ValidSaddled', 'FirstTimeSaddled'],
  events: ['BecameSaddled'],
  matches: (tc, ev) => validCard(tc, ev, 'ValidSaddled') && (tc.trig.params.FirstTimeSaddled !== 'True' || ev.extra?.first === true),
});
// "Whenever one or more counters are put on a creature, if it's the first time this turn": once for each such creature
registerTrigger('CounterTypeAddedAll', {
  handledParams: ['ValidObject', 'FirstTime'],
  events: ['CounterAdded'],
  matches: (tc, ev) => !!ev.card && validCard(tc, ev, 'ValidObject') && (tc.trig.params.FirstTime !== 'True' || ev.extra?.firstThisTurn === true),
});
// "Whenever one or more creatures your opponents control are dealt excess noncombat damage"
registerTrigger('ExcessDamageAll', {
  handledParams: ['ValidTarget', 'CombatDamage'],
  events: ['ExcessDamage'],
  matches: (tc, ev) => validCard(tc, ev, 'ValidTarget') && (tc.trig.params.CombatDamage !== 'False' || !ev.isCombat) && (tc.trig.params.CombatDamage !== 'True' || !!ev.isCombat) && !queuedFor(tc),
});
