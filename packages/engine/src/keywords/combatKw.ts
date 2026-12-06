// Combat triggers synthesized from keywords: Exalted, Battle cry, Bushido, Evolve.
import type { ScriptAbility } from '@commandery/shared';
import { registerKeyword } from '../registry.js';
import { parseInlineScript } from '../characteristics.js';

function t(line: string): ScriptAbility {
  const s = parseInlineScript(line, 'T');
  if (!s) throw new Error('bad synthetic trigger ' + line);
  return s;
}

registerKeyword('Exalted', {
  triggers() {
    return [{
      trigger: t('Mode$ Attacks | ValidCard$ Creature.YouCtrl | Alone$ True | TriggerZones$ Battlefield | Execute$ KWExalted | TriggerDescription$ Exalted'),
      svars: { KWExalted: 'DB$ Pump | Defined$ TriggeredCard | NumAtt$ +1 | NumDef$ +1' },
    }];
  },
});

registerKeyword('Battle cry', {
  triggers() {
    return [{
      trigger: t('Mode$ Attacks | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWBattleCry | TriggerDescription$ Battle cry'),
      svars: { KWBattleCry: 'DB$ PumpAll | ValidCards$ Creature.attacking+Other | NumAtt$ +1' },
    }];
  },
});

registerKeyword('Bushido', {
  triggers(_g, _o, arg) {
    const n = parseInt(arg, 10) || 1;
    const svars = { KWBushido: `DB$ Pump | Defined$ Self | NumAtt$ +${n} | NumDef$ +${n}` };
    return [
      { trigger: t('Mode$ AttackerBlocked | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWBushido | TriggerDescription$ Bushido'), svars },
      { trigger: t('Mode$ Blocks | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWBushido | TriggerDescription$ Bushido'), svars },
    ];
  },
});

registerKeyword('Evolve', {
  triggers() {
    return [{
      trigger: t('Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Creature.YouCtrl+Other | EvolveCondition$ True | TriggerZones$ Battlefield | Execute$ KWEvolve | TriggerDescription$ Evolve'),
      svars: { KWEvolve: 'DB$ PutCounter | Defined$ Self | CounterType$ P1P1 | CounterNum$ 1' },
    }];
  },
});
