import { registerStatic } from '../registry.js';
import { matchSubject, staticNum } from './common.js';
import type { GameObject } from '../state.js';
import { chars } from '../characteristics.js';

function costStatic(mode: 'ReduceCost' | 'RaiseCost') {
  registerStatic(mode, {
    handledParams: ['ValidCard', 'Type', 'Activator', 'Amount', 'Color', 'Cost', 'AffectedZone', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'OnlyFirstSpell', 'ValidSpell', 'FoilAmount', 'Relative', 'ForEachShard'],
    amount(sc, subject, extra) {
      if (!subject || typeof subject === 'string') return 0;
      const o = subject as GameObject;
      const p = sc.st.params;
      const player = extra?.player as string | undefined;
      if ((p.Type ?? 'Spell') !== 'Spell') return 0;
      if (p.ValidCard && !matchSubject(sc, 'ValidCard', o)) return 0;
      if (p.Activator === 'You' && player !== sc.controller) return 0;
      if (p.Activator === 'Opponent' && player === sc.controller) return 0;
      if (p.Activator === 'Player' || p.Activator === undefined) { /* any */ }
      if (p.Color) return 0; // colour-specific reductions are not modelled (generic only) -> treated as no change
      // "for each of the chosen colors it is" (Seal of the Guildpact): the spell being cast is the OriginalHost
      if (p.Amount && /^Count\$HasNumChosenColors\.OriginalHost$/.test(sc.svars?.[p.Amount] ?? '')) {
        const ch = sc.source?.chosen.colors ?? (sc.source?.chosen.color ? [sc.source.chosen.color] : []);
        const cols = chars(sc.g, o).colors;
        return ch.filter((c) => cols.includes(c)).length;
      }
      const amt = p.Amount !== undefined ? staticNum(sc, 'Amount', 1) : p.Cost ? parseInt(p.Cost, 10) || 0 : 1;
      return amt;
    },
  });
}
costStatic('ReduceCost');
costStatic('RaiseCost');
