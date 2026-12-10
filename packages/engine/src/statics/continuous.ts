// `Mode$ Continuous` is implemented inside characteristics.ts (layers). This registration declares its params for coverage.
import { registerStatic } from '../registry.js';
import type { PlayerId } from '@commandery/shared';
import type { G } from '../core.js';
import { activeStatics } from '../statics.js';
import { matchSubject, staticNum } from './common.js';

/** Maximum hand size after SetMaxHandSize / RaiseMaxHandSize statics (Reliquary Tower, Thought Vessel, Spellbook, Jin-Gitaxias). */
export function effectiveMaxHandSize(g: G, pid: PlayerId, base: number): number {
  let set: number | undefined; let raise = 0;
  for (const sc of activeStatics(g, 'Continuous')) {
    const ps = sc.st.params;
    if (ps.SetMaxHandSize === undefined && ps.RaiseMaxHandSize === undefined) continue;
    if (!matchSubject(sc, 'Affected', pid)) continue;
    if (ps.SetMaxHandSize !== undefined) {
      const v = ps.SetMaxHandSize === 'Unlimited' ? Infinity : staticNum(sc, 'SetMaxHandSize', 7);
      set = set === undefined ? v : Math.max(set, v);
    }
    if (ps.RaiseMaxHandSize !== undefined) raise += staticNum(sc, 'RaiseMaxHandSize', 0);
  }
  return Math.max(0, (set ?? base) + raise);
}


registerStatic('Continuous', {
  handledParams: [
    'Affected', 'AffectedDefined', 'MayLookAt', 'GainControl', 'AddPower', 'AddToughness', 'SetPower', 'SetToughness', 'AddKeyword', 'RemoveKeyword', 'RemoveAllAbilities', 'AddType', 'RemoveType',
    'RemoveCreatureTypes', 'RemoveCardTypes', 'RemoveLandTypes', 'AddAllCreatureTypes', 'Station', 'SetColor', 'AddColor', 'CharacteristicDefining', 'AddTrigger', 'AddAbility', 'AddStaticAbility', 'AddReplacementEffects', 'AddHiddenKeyword',
    'AddSVar', 'MayPlay', 'MayPlayWithoutManaCost', 'MayPlayLimit', 'EffectZone', 'AffectedZone', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'PresentPlayer', 'Description', 'CantAttack', 'SetMaxHandSize', 'RaiseMaxHandSize', 'Goad',
  ],
});
