// Keywords implemented by synthesizing ordinary Forge script lines (triggers / activated abilities / replacements).
import type { ScriptAbility } from '@commandery/shared';
import { registerKeyword } from '../registry.js';
import { parseInlineScript } from '../characteristics.js';

function t(line: string): ScriptAbility {
  const s = parseInlineScript(line, 'T');
  if (!s) throw new Error('bad synthetic trigger ' + line);
  return s;
}
function ab(line: string): ScriptAbility {
  const s = parseInlineScript(line, 'AB');
  if (!s) throw new Error('bad synthetic ability ' + line);
  return s;
}

registerKeyword('Equip', {
  abilities(_g, _o, arg) {
    const [cost, filter] = arg.split(':');
    return [ab(`AB$ Attach | Cost$ ${cost} | ValidTgts$ ${filter || 'Creature.YouCtrl'} | TgtPrompt$ Select target creature you control | SorcerySpeed$ True | Equip$ True | SpellDescription$ Equip ${cost}`)];
  },
});

registerKeyword('Cycling', {
  abilities(_g, _o, arg) {
    return [ab(`AB$ Draw | Cost$ ${arg.split(':')[0]} Discard<1/CARDNAME> | ActivationZone$ Hand | NumCards$ 1 | Cycling$ True | SpellDescription$ Cycling ${arg}`)];
  },
});
registerKeyword('TypeCycling', {
  abilities(_g, _o, arg) {
    const [type, cost] = arg.split(':');
    const f = type === 'Basic' ? 'Land.Basic' : type === 'Basic landcycling' ? 'Land.Basic' : type;
    return [ab(`AB$ ChangeZone | Cost$ ${cost} Discard<1/CARDNAME> | ActivationZone$ Hand | Cycling$ True | Origin$ Library | Destination$ Hand | ChangeType$ ${f} | SpellDescription$ ${type}cycling ${cost}`)];
  },
});

registerKeyword('Prowess', {
  triggers() {
    return [{
      trigger: t('Mode$ SpellCast | ValidCard$ Card.nonCreature | ValidActivatingPlayer$ You | TriggerZones$ Battlefield | Execute$ KWProwess | TriggerDescription$ Prowess'),
      svars: { KWProwess: 'DB$ Pump | Defined$ Self | NumAtt$ +1 | NumDef$ +1' },
    }];
  },
});

registerKeyword('Ward', {
  triggers(_g, _o, arg) {
    return [{
      trigger: t('Mode$ BecomesTarget | ValidTarget$ Card.Self | ValidSource$ Card.OppCtrl | TriggerZones$ Battlefield | Execute$ KWWard | TriggerDescription$ Ward'),
      svars: { KWWard: `DB$ WardCounter | WardCost$ ${arg}` },
    }];
  },
});

registerKeyword('Annihilator', {
  triggers(_g, _o, arg) {
    return [{
      trigger: t('Mode$ Attacks | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWAnnihilator | TriggerDescription$ Annihilator'),
      svars: { KWAnnihilator: `DB$ Sacrifice | SacValid$ Permanent | Amount$ ${arg.split(':')[0]} | Defined$ TriggeredDefendingPlayer` },
    }];
  },
});

registerKeyword('Undying', {
  triggers() {
    return [{
      trigger: t('Mode$ ChangesZone | Origin$ Battlefield | Destination$ Graveyard | ValidCard$ Card.Self+counters_EQ0_P1P1 | TriggerZones$ Battlefield | Execute$ KWUndying | TriggerDescription$ Undying'),
      svars: { KWUndying: 'DB$ ChangeZone | Defined$ TriggeredCard | Origin$ Graveyard | Destination$ Battlefield | WithCountersType$ P1P1 | WithCountersAmount$ 1' },
    }];
  },
});
registerKeyword('Persist', {
  triggers() {
    return [{
      trigger: t('Mode$ ChangesZone | Origin$ Battlefield | Destination$ Graveyard | ValidCard$ Card.Self+counters_EQ0_M1M1 | TriggerZones$ Battlefield | Execute$ KWPersist | TriggerDescription$ Persist'),
      svars: { KWPersist: 'DB$ ChangeZone | Defined$ TriggeredCard | Origin$ Graveyard | Destination$ Battlefield | WithCountersType$ M1M1 | WithCountersAmount$ 1' },
    }];
  },
});

registerKeyword('etbCounter', {
  replacements(_g, _o, arg) {
    const [type, num] = arg.split(':');
    return [{
      repl: { kind: 'R', api: 'Moved', params: { ValidCard: 'Card.Self', Destination: 'Battlefield', ReplaceWith: 'KWEtbCounter', Description: 'enters with counters' }, raw: '' },
      svars: { KWEtbCounter: `DB$ PutCounter | ETB$ True | Defined$ Self | CounterType$ ${type} | CounterNum$ ${num ?? '1'}` },
    }];
  },
});

// Job select (Final Fantasy equipment): "When this Equipment enters, create a 1/1 colorless Hero creature token, then attach this to it."
registerKeyword('Job select', {
  triggers() {
    return [{
      trigger: t('Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWJob | TriggerDescription$ Job select (When this Equipment enters, create a 1/1 colorless Hero creature token, then attach this to it.)'),
      svars: {
        KWJob: 'DB$ Token | TokenAmount$ 1 | TokenScript$ c_1_1_hero | RememberTokens$ True | SubAbility$ KWJobAttach',
        KWJobAttach: 'DB$ Attach | Defined$ Remembered | SubAbility$ KWJobClean',
        KWJobClean: 'DB$ Cleanup | ClearRemembered$ True',
      },
    }];
  },
});

// Hideaway N: when this enters, look at the top N cards, exile one face down (linked to this permanent), the rest go to the
// bottom in a random order. "Defined$ ExiledWith" on its other abilities finds that card.
registerKeyword('Hideaway', {
  triggers(_g, _o, arg) {
    const n = parseInt(arg, 10) || 4;
    return [{
      trigger: t('Mode$ ChangesZone | Destination$ Battlefield | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWHideaway | TriggerDescription$ Hideaway ' + n),
      svars: { KWHideaway: `DB$ Dig | DigNum$ ${n} | ChangeNum$ 1 | DestinationZone$ Exile | ExileFaceDown$ True | LinkToSource$ True | RestRandomOrder$ True | SelectPrompt$ Choose a card to exile face down` },
    }];
  },
});

// Ninjutsu {cost}: {cost}, return an unblocked attacker you control to hand: put this card onto the battlefield from your hand
// tapped and attacking (what the returned creature was attacking). "Commander ninjutsu" also works from the command zone.
registerKeyword('Ninjutsu', {
  abilities(_g, _o, arg) {
    const [cost, extra] = arg.split(':');
    const zones = extra === 'Commander' ? 'Hand,Command' : 'Hand';
    return [ab(`AB$ ChangeZone | Cost$ ${cost} Return<1/Creature.attacking+unblocked+YouCtrl/unblocked attacker you control> | ActivationZone$ ${zones} | ActivationPhases$ DeclareBlockers,CombatDamage,EndCombat | Origin$ ${zones} | Destination$ Battlefield | Defined$ Self | Tapped$ True | Attacking$ True | Ninjutsu$ True | SpellDescription$ ${extra === 'Commander' ? 'Commander ninjutsu' : 'Ninjutsu'} ${cost}`)];
  },
});

// Storm: when you cast this spell, copy it for each other spell cast before it this turn.
registerKeyword('Storm', {
  triggers() {
    return [{
      trigger: t('Mode$ SpellCast | ValidCard$ Card.Self | TriggerZones$ Stack | Execute$ KWStorm | TriggerDescription$ Storm'),
      svars: { KWStorm: 'DB$ CopySpellAbility | Defined$ TriggeredSpellAbility | Amount$ KWStormCount | MayChooseTarget$ True', KWStormCount: 'Count$KWStormBefore' },
    }];
  },
});

// Cascade: when you cast this spell, exile cards from the top of your library until you exile a nonland card with lesser mana value.
// You may cast it without paying its mana cost. Put the exiled cards on the bottom in a random order.
registerKeyword('Cascade', {
  triggers() {
    return [{
      trigger: t('Mode$ SpellCast | ValidCard$ Card.Self | TriggerZones$ Stack | Execute$ KWCascade | TriggerDescription$ Cascade'),
      svars: { KWCascade: 'DB$ KWCascade' },
    }];
  },
});

// Echo {cost} (702.30): at the beginning of your upkeep, if this came under your control since your last upkeep, sacrifice it unless
// you pay its echo cost. Cumulative upkeep {cost} (702.24): put an age counter on it, then sacrifice it unless you pay the cost for each.
registerKeyword('Echo', {
  triggers(_g, _o, arg) {
    return [{
      trigger: t('Mode$ Phase | Phase$ Upkeep | ValidPlayer$ You | TriggerZones$ Battlefield | Execute$ KWEcho | TriggerDescription$ Echo'),
      svars: { KWEcho: `DB$ KWUpkeepCost | Mode$ Echo | UpkeepCost$ ${arg.split(':')[0]}` },
    }];
  },
});
registerKeyword('Cumulative upkeep', {
  triggers(_g, _o, arg) {
    return [{
      trigger: t('Mode$ Phase | Phase$ Upkeep | ValidPlayer$ You | TriggerZones$ Battlefield | Execute$ KWCumulative | TriggerDescription$ Cumulative upkeep'),
      svars: { KWCumulative: `DB$ KWUpkeepCost | Mode$ Cumulative | UpkeepCost$ ${arg.split(':')[0]}` },
    }];
  },
});

// Unearth {cost} (702.84): return this card from your graveyard to the battlefield; it gains haste; exile it at the beginning of the next
// end step or if it would leave the battlefield. Activate only as a sorcery.
registerKeyword('Unearth', {
  abilities(_g, _o, arg) {
    return [ab(`AB$ ChangeZone | Cost$ ${arg.split(':')[0]} | ActivationZone$ Graveyard | SorcerySpeed$ True | Origin$ Graveyard | Destination$ Battlefield | Defined$ Self | Unearth$ True | SpellDescription$ Unearth ${arg.split(':')[0]}`)];
  },
});
