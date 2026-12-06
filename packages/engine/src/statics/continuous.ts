// `Mode$ Continuous` is implemented inside characteristics.ts (layers). This registration declares its params for coverage.
import { registerStatic } from '../registry.js';

registerStatic('Continuous', {
  handledParams: [
    'Affected', 'AffectedDefined', 'AddPower', 'AddToughness', 'SetPower', 'SetToughness', 'AddKeyword', 'RemoveKeyword', 'RemoveAllAbilities', 'AddType', 'RemoveType',
    'RemoveCreatureTypes', 'SetColor', 'AddColor', 'CharacteristicDefining', 'AddTrigger', 'AddAbility', 'AddStaticAbility', 'AddReplacementEffects', 'AddHiddenKeyword',
    'AddSVar', 'MayPlay', 'MayPlayWithoutManaCost', 'EffectZone', 'AffectedZone', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'PresentPlayer', 'Description', 'CantAttack',
  ],
});
