import { stepMatches } from '../phases.js';
import type { PlayerId } from '@commandery/shared';
import { registerTrigger } from '../registry.js';
import { validCard, zoneMatch } from './common.js';
import { chars } from '../characteristics.js';

registerTrigger('ChangesZone', {
  handledParams: ['Origin', 'Destination', 'ValidCard', 'ExcludedDestinations', 'ExcludedOrigins', 'EvolveCondition', 'Phase', 'ValidCause', 'ConditionYouCastThisTurn'],
  events: ['ChangesZone'],
  matches(tc, ev) {
    const p = tc.trig.params;
    // Sacred Ground
    if (p.ValidCause === 'SpellAbility.OppCtrl') {
      const by = ev.extra?.byCtrl as PlayerId | undefined;
      if (!by || !tc.g.opponents(tc.controller).includes(by)) return false;
    }
    if (!zoneMatch(p.Origin, ev.from) && !(p.Origin === 'Any')) return false;
    if (!zoneMatch(p.Destination, ev.to)) return false;
    if (p.ExcludedDestinations && zoneMatch(p.ExcludedDestinations, ev.to)) return false;
    if (p.ExcludedOrigins && zoneMatch(p.ExcludedOrigins, ev.from)) return false;
    // Phase$ Declare Attackers
    if (!stepMatches(p.Phase, tc.g.s.step)) return false;
    if (p.EvolveCondition === 'True') {
      // CR 702.100
      const ent = ev.card ? tc.g.obj(ev.card) : undefined;
      if (!ent) return false;
      const a = chars(tc.g, ent), b = chars(tc.g, tc.source);
      if (!((a.power ?? 0) > (b.power ?? 0) || (a.toughness ?? 0) > (b.toughness ?? 0))) return false;
    }
    // Codespell Cleric
    const cast = /^EQ(\d+)$/.exec(p.ConditionYouCastThisTurn ?? '');
    if (cast && (tc.g.s.turnInfo.cast[tc.controller]?.length ?? 0) !== +cast[1]) return false;
    return validCard(tc, ev);
  },
});
