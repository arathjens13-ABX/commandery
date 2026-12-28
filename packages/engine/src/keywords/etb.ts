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
