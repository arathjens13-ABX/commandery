// K:ETBReplacement:<Layer>:<SVar>[:Optional|Mandatory[:<ActiveZone>[:<ValidCard>]]] -> an `Event$ Moved` replacement.
// "As ~ enters, choose a color" (Other) and "You may have ~ enter as a copy of ..." (Copy); with a ValidCard filter it applies to other
// permanents entering ("Each other Warrior you control enters with an additional +1/+1 counter").
import type { ScriptAbility } from '@commandery/shared';
import { registerKeyword } from '../registry.js';

registerKeyword('ETBReplacement', {
  replacements(_g, _o, arg) {
    const [layer, svar, opt, zone, valid] = arg.split(':');
    if (!svar) return [];
    const params: Record<string, string> = {
      ValidCard: valid || 'Card.Self', Destination: 'Battlefield', ReplaceWith: svar, ReplacementResult: 'Updated', Layer: layer === 'Copy' ? 'Copy' : 'Other',
    };
    if (opt === 'Optional') params.Optional = 'True';
    if (zone) params.ActiveZones = zone;
    const repl: ScriptAbility = { kind: 'R', api: 'Moved', params, raw: `ETBReplacement:${arg}` };
    return [{ repl, svars: {} }];
  },
});
