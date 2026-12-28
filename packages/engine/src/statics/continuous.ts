// `Mode$ Continuous` is implemented inside characteristics.ts (layers). This registration declares its params for coverage.
import { registerStatic } from '../registry.js';
import type { PlayerId } from '@commandery/shared';
import type { G } from '../core.js';
import type { GameObject } from '../state.js';
import { activeStatics } from '../statics.js';
import { matchSubject, staticNum } from './common.js';
import { chars } from '../characteristics.js';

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

/** A per-player number from Continuous statics (AdditionalOptionalVote$: The Valeyard, Tivit). */
export function playerStaticNum(g: G, pid: PlayerId, param: string): number {
  let n = 0;
  for (const sc of activeStatics(g, 'Continuous')) {
    if (sc.st.params[param] === undefined || !matchSubject(sc, 'Affected', pid)) continue;
    n += staticNum(sc, param, 0);
  }
  return n;
}

/** Extra land plays from `AdjustLandPlays$` continuous statics (Exploration, Azusa, Oracle of Mul Daya). */
export function extraLandPlays(g: G, pid: PlayerId): number {
  let n = 0;
  for (const sc of activeStatics(g, 'Continuous')) {
    if (sc.st.params.AdjustLandPlays === undefined || !matchSubject(sc, 'Affected', pid)) continue;
    n += staticNum(sc, 'AdjustLandPlays', 0);
  }
  return n;
}

function affectsObj(sc: Parameters<typeof matchSubject>[0], o: GameObject): boolean {
  const d = sc.st.params.AffectedDefined;
  if (d === 'Self' && o.id !== sc.source.id) return false;
  if ((d === 'Enchanted' || d === 'Equipped' || d === 'AttachedBy Self') && sc.source.attachedTo !== o.id) return false;
  return matchSubject(sc, 'Affected', o);
}

/** "Can block an additional N creatures each combat" (`CanBlockAmount$`; Palace Guard-likes, Brave the Sands). */
export function extraBlocks(g: G, o: GameObject): number {
  let n = 0;
  for (const sc of activeStatics(g, 'Continuous')) {
    if (!affectsObj(sc, o)) continue;
    if (sc.st.params.CanBlockAny === 'True') n += 99;
    if (sc.st.params.CanBlockAmount !== undefined) n += staticNum(sc, 'CanBlockAmount', 0);
  }
  // Pump-granted: "can block an additional creature this turn", "can block any number of creatures"
  for (const k of chars(g, o).keywords) {
    const m = /^CanBlockAmount:(\d+)$/.exec(k);
    if (m) n += parseInt(m[1], 10);
    else if (k === 'CanBlockAny') n += 99;
  }
  return n;
}

registerStatic('Continuous', {
  handledParams: [
    'Affected', 'AffectedDefined', 'IgnoreEffectCost', 'CalcKeywordN', 'GainsAbilitiesLimitPerTurn', 'MayLookAt', 'GainControl', 'LethalDamageByPower', 'AddPower', 'AddToughness', 'SetPower', 'SetToughness', 'AddKeyword', 'KeywordDefined', 'SharedKeywordsZone', 'SharedRestrictions', 'RemoveKeyword', 'RemoveAllAbilities', 'SetName', 'AddType', 'RemoveType',
    'RemoveCreatureTypes', 'RemoveCardTypes', 'RemoveLandTypes', 'RemoveArtifactTypes', 'CantHaveKeyword', 'AddAllCreatureTypes', 'Station', 'SetColor', 'AddColor', 'CharacteristicDefining', 'ExcludeZone', 'AddTrigger', 'AddAbility', 'AddStaticAbility', 'AddReplacementEffects', 'AddReplacementEffect', 'AddHiddenKeyword',
    'AddSVar', 'MayPlay', 'MayPlayWithoutManaCost', 'MayPlayLimit', 'MayPlayAltManaCost', 'RaiseCost', 'MayPlayText', 'MayPlayIgnoreColor', 'MayPlayIgnoreType', 'MayPlayDontGrantZonePermissions', 'MayPlayWithFlash', 'MayPlayPlayer', 'ControlOpponentsSearchingLibrary', 'Phases', 'RemoveNonManaAbilities', 'ReplaceGraveyard', 'TopCardOfLibraryIs', 'EffectZone', 'AffectedZone', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'PresentPlayer', 'Description', 'CantAttack', 'SetMaxHandSize', 'RaiseMaxHandSize', 'Goad', 'AdjustLandPlays', 'CanBlockAmount', 'CanBlockAny', 'GainsAbilitiesOf', 'GainsAbilitiesOfDefined', 'GainsAbilitiesOfZones', 'GainsValidAbilities', 'ManaConversion', 'ValidSA', 'GainsTriggerAbsOf', 'AdditionalOptionalVote', 'AdditionalVote', 'AdditionalVillainousChoice',
  ],
});
