import { registerStatic } from '../registry.js';
import { matchSubject, staticNum } from './common.js';
import type { GameObject } from '../state.js';
import { chars } from '../characteristics.js';
import type { ScriptAbility } from '@commandery/shared';
import { saMatches } from '../triggers/abilityCast.js';

function costStatic(mode: 'ReduceCost' | 'RaiseCost') {
  registerStatic(mode, {
    handledParams: ['ValidCard', 'Type', 'Activator', 'Amount', 'Color', 'Cost', 'AffectedZone', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'OnlyFirstSpell', 'ValidSpell', 'FoilAmount', 'Relative', 'ForEachShard', 'MinMana', 'ValidTarget'],
    amount(sc, subject, extra) {
      if (!subject || typeof subject === 'string') return 0;
      const o = subject as GameObject;
      const p = sc.st.params;
      const player = extra?.player as string | undefined;
      // ability-cost statics ("Equip abilities you activate cost {1} less", "Activated abilities of creatures cost {2} less")
      // only touch activated abilities; spell-cost statics only touch spells
      const forAbilities = p.Type === 'Ability' || /^Activated\b/.test(p.ValidSpell ?? '');
      const ab = extra?.ability as ScriptAbility | undefined;
      if (ab) {
        if (!forAbilities) return 0;
        if (p.ValidSpell && /^Activated\b/.test(p.ValidSpell) && !saMatches(sc.g, p.ValidSpell, ab, player ?? o.controller, sc.controller)) return 0;
        if (p.ValidTarget) {
          const ts = (extra?.targets as string[] | undefined) ?? [];
          if (!ts.some((id) => { const t = sc.g.obj(id); return !!t && matchSubject(sc, 'ValidTarget', t); })) return 0;
        }
      } else {
        if (forAbilities) return 0;
        if ((p.Type ?? 'Spell') !== 'Spell') return 0;
        if (p.ValidSpell && /^Static\b/.test(p.ValidSpell)) return 0; // plotting etc. is a special action, not a spell
      }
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
      let amt = p.Amount !== undefined ? staticNum(sc, 'Amount', 1) : p.Cost ? parseInt(p.Cost, 10) || 0 : 1;
      // "This effect can't reduce the mana in that cost to less than one mana"
      if (p.MinMana && typeof extra?.manaCount === 'number') amt = Math.min(amt, Math.max(0, (extra.manaCount as number) - (parseInt(p.MinMana, 10) || 0)));
      return amt;
    },
  });
}
costStatic('ReduceCost');
costStatic('RaiseCost');
