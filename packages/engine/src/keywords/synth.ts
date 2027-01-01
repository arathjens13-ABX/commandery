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
  abilities(_g, _o, arg, ch) {
    const [cost0, filter] = arg.split(':');
    // Bludgeon Brawl
    const cost = cost0 === 'X' && /ConvertedManaCost/.test(arg) ? String(ch.cmc ?? 0) : cost0;
    return [ab(`AB$ Attach | Cost$ ${cost} | ValidTgts$ ${filter || 'Creature.YouCtrl'} | TgtPrompt$ Select target creature you control | SorcerySpeed$ True | Equip$ True | SpellDescription$ Equip ${cost}`)];
  },
});

// CR 702.67
registerKeyword('Fortify', {
  abilities(_g, _o, arg) {
    const cost = arg.split(':')[0];
    return [ab(`AB$ Attach | Cost$ ${cost} | ValidTgts$ Land.YouCtrl | TgtPrompt$ Select target land you control | SorcerySpeed$ True | SpellDescription$ Fortify ${cost}`)];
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
    const [type, num, cond] = arg.split(':');
    const c = Object.fromEntries((cond ?? '').split('|').map((x) => x.split('$')).filter((x) => x.length >= 2).map((x) => [x[0].trim(), x.slice(1).join('$').trim()]));
    const svars: Record<string, string> = {};
    let extra = '';
    if (c.CheckSVar) extra += ` | ConditionCheckSVar$ ${c.CheckSVar} | ConditionSVarCompare$ ${c.SVarCompare ?? 'GE1'}`;
    if (c.IsPresent) extra += ` | ConditionPresent$ ${c.IsPresent}`;
    if (c.Revolt) { extra += ' | ConditionCheckSVar$ KWRevolt | ConditionSVarCompare$ GE1'; svars.KWRevolt = 'Count$Revolt.1.0'; }
    if (c.Adamant) extra += ` | Adamant$ ${c.Adamant}`;
    return [{
      repl: { kind: 'R', api: 'Moved', params: { ValidCard: c.ValidCard ?? 'Card.Self', Destination: 'Battlefield', ReplaceWith: 'KWEtbCounter', Description: 'enters with counters' }, raw: '' },
      svars: { ...svars, KWEtbCounter: `DB$ PutCounter | ETB$ True | Defined$ Self | CounterType$ ${type} | CounterNum$ ${num ?? '1'}${extra}` },
    }];
  },
});

// CR 702.156
registerKeyword('Ravenous', {
  replacements() {
    return [{
      repl: { kind: 'R', api: 'Moved', params: { ValidCard: 'Card.Self', Destination: 'Battlefield', ReplaceWith: 'KWRavenousCounters', Description: 'Ravenous' }, raw: '' },
      svars: { KWRavenousCounters: 'DB$ PutCounter | ETB$ True | Defined$ Self | CounterType$ P1P1 | CounterNum$ KWRavenousX', KWRavenousX: 'Count$xPaid' },
    }];
  },
  triggers() {
    return [{
      trigger: t('Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self | TriggerZones$ Battlefield | CheckSVar$ KWRavenousX | SVarCompare$ GE5 | Execute$ KWRavenousDraw | TriggerDescription$ Ravenous (If X is 5 or more, draw a card when it enters.)'),
      svars: { KWRavenousDraw: 'DB$ Draw | Defined$ You | NumCards$ 1', KWRavenousX: 'Count$xPaid' },
    }];
  },
});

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

// Hideaway N
registerKeyword('Hideaway', {
  triggers(_g, _o, arg) {
    const n = parseInt(arg, 10) || 4;
    return [{
      trigger: t('Mode$ ChangesZone | Destination$ Battlefield | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWHideaway | TriggerDescription$ Hideaway ' + n),
      svars: { KWHideaway: `DB$ Dig | DigNum$ ${n} | ChangeNum$ 1 | DestinationZone$ Exile | ExileFaceDown$ True | LinkToSource$ True | RestRandomOrder$ True | SelectPrompt$ Choose a card to exile face down` },
    }];
  },
});

registerKeyword('Ninjutsu', {
  abilities(_g, _o, arg) {
    const [cost, extra] = arg.split(':');
    const zones = extra === 'Commander' ? 'Hand,Command' : 'Hand';
    return [ab(`AB$ ChangeZone | Cost$ ${cost} Return<1/Creature.attacking+unblocked+YouCtrl/unblocked attacker you control> | ActivationZone$ ${zones} | ActivationPhases$ DeclareBlockers,CombatDamage,EndCombat | Origin$ ${zones} | Destination$ Battlefield | Defined$ Self | Tapped$ True | Attacking$ True | Ninjutsu$ True | SpellDescription$ ${extra === 'Commander' ? 'Commander ninjutsu' : 'Ninjutsu'} ${cost}`)];
  },
});

// CR 702.65
registerKeyword('Aura swap', {
  abilities(_g, _o, arg) {
    return [ab(`AB$ AuraSwap | Cost$ ${arg} | SpellDescription$ Aura swap ${arg}`)];
  },
});

// Storm
registerKeyword('Storm', {
  triggers() {
    return [{
      trigger: t('Mode$ SpellCast | ValidCard$ Card.Self | TriggerZones$ Stack | Execute$ KWStorm | TriggerDescription$ Storm'),
      svars: { KWStorm: 'DB$ CopySpellAbility | Defined$ TriggeredSpellAbility | Amount$ KWStormCount | MayChooseTarget$ True', KWStormCount: 'Count$KWStormBefore' },
    }];
  },
});

// CR 702.69
registerKeyword('Gravestorm', {
  triggers() {
    return [{
      trigger: t('Mode$ SpellCast | ValidCard$ Card.Self | TriggerZones$ Stack | Execute$ KWGravestorm | TriggerDescription$ Gravestorm'),
      svars: { KWGravestorm: 'DB$ CopySpellAbility | Defined$ TriggeredSpellAbility | Amount$ KWGravestormCount | MayChooseTarget$ True', KWGravestormCount: 'Count$PermanentsToGraveyardThisTurn' },
    }];
  },
});

// Cascade
registerKeyword('Cascade', {
  triggers() {
    return [{
      trigger: t('Mode$ SpellCast | ValidCard$ Card.Self | TriggerZones$ Stack | Execute$ KWCascade | TriggerDescription$ Cascade'),
      svars: { KWCascade: 'DB$ KWCascade' },
    }];
  },
});

// CR 702.147
registerKeyword('Decayed', {
  triggers() {
    return [{
      trigger: t('Mode$ Attacks | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWDecayed | TriggerDescription$ Decayed: sacrifice it at end of combat.'),
      svars: { KWDecayed: 'DB$ DelayedTrigger | Mode$ Phase | Phase$ EndCombat | RememberObjects$ Self | Execute$ KWDecayedSac | TriggerDescription$ Sacrifice the decayed creature at end of combat.', KWDecayedSac: 'DB$ SacrificeAll | Defined$ DelayTriggerRememberedLKI' },
    }];
  },
});

// CR 702.30, 702.24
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

// CR 702.143
registerKeyword('Foretell', {
  abilities() {
    return [ab('AB$ ChangeZone | Cost$ 2 | ActivationZone$ Hand | PlayerTurn$ True | Origin$ Hand | Destination$ Exile | Defined$ Self | FaceDown$ True | Foretold$ True | SpellDescription$ Foretell (pay {2} and exile this card face down; cast it on a later turn for its foretell cost)')];
  },
});

// CR 702.62
registerKeyword('Suspend', {
  abilities(_g, o, arg, ch) {
    const [n, cost] = arg.split(':');
    if (!/^(\d+|X)$/.test(n ?? '') || !cost) return [];
    const fast = ch.types.includes('instant') || ch.keywords.some((k) => k === 'Flash');
    void o;
    return [ab(`AB$ ChangeZone | Cost$ ${cost} | ActivationZone$ Hand |${fast ? '' : ' SorcerySpeed$ True |'} Origin$ Hand | Destination$ Exile | Defined$ Self | Suspend$ ${n} | SpellDescription$ Suspend ${n} (exile it with ${n} time counters; at your upkeep remove one, and cast it for free when the last is removed)`)];
  },
  triggers(_g, _o, arg) {
    if (arg && !/^(\d+|X)$/.test(arg.split(':')[0] ?? '')) return [];
    return [{
      trigger: t('Mode$ Phase | Phase$ Upkeep | ValidPlayer$ You | TriggerZones$ Exile | Execute$ KWSuspendTick | TriggerDescription$ Suspend: remove a time counter'),
      svars: { KWSuspendTick: 'DB$ SuspendTick' },
    }];
  },
});
// CR 702.94
registerKeyword('Miracle', {
  triggers(_g, _o, arg) {
    return [{
      trigger: t('Mode$ Drawn | ValidCard$ Card.Self | Number$ 1 | TriggerZones$ Hand | Execute$ KWMiracleCast | TriggerDescription$ Miracle: you may cast it for its miracle cost'),
      svars: { KWMiracleCast: `DB$ MiracleCast | OptionalDecider$ You | MiracleCost$ ${arg.split(':')[0]}` },
    }];
  },
});
// CR 702.35
registerKeyword('Madness', {
  triggers(_g, _o, arg) {
    return [{
      trigger: t('Mode$ MadnessExiled | ValidCard$ Card.Self | TriggerZones$ Exile | Execute$ KWMadnessCast | TriggerDescription$ Madness: you may cast it for its madness cost'),
      svars: { KWMadnessCast: `DB$ MadnessCast | MadnessCost$ ${arg.split(':')[0]}` },
    }];
  },
});

// CR 701.54c
registerKeyword('Ring-bearer', {
  statics(_g, _o, arg) {
    const st = parseInlineScript('Mode$ CantBlockBy | ValidAttacker$ Card.Self | ValidBlocker$ Creature.powerGTX | Description$ Your Ring-bearer can\'t be blocked by creatures with greater power.', 'S');
    return st ? [{ st, svars: { X: 'Count$CardPower' } }] : [];
    void arg;
  },
  triggers(_g, _o, arg) {
    const lvl = parseInt(arg, 10) || 1;
    const out: { trigger: ScriptAbility; svars: Record<string, string> }[] = [];
    if (lvl >= 2) out.push({ trigger: t('Mode$ Attacks | ValidCard$ Card.Self | Execute$ RingLoot | TriggerDescription$ Whenever your Ring-bearer attacks, draw a card, then discard a card.'), svars: { RingLoot: 'DB$ Draw | NumCards$ 1 | SubAbility$ RingDiscard', RingDiscard: 'DB$ Discard | NumCards$ 1 | Mode$ TgtChoose | Defined$ You' } });
    if (lvl >= 3) out.push({ trigger: t('Mode$ AttackerBlockedByCreature | ValidCard$ Card.Self | Execute$ RingSac | TriggerDescription$ Whenever your Ring-bearer becomes blocked by a creature, that creature\'s controller sacrifices it at end of combat.'), svars: { RingSac: 'DB$ DelayedTrigger | Mode$ Phase | Phase$ EndCombat | RememberObjects$ TriggeredBlockerLKICopy | Execute$ RingSacIt | TriggerDescription$ Sacrifice the blocker at end of combat.', RingSacIt: 'DB$ SacrificeAll | Defined$ DelayTriggerRememberedLKI' } });
    if (lvl >= 4) out.push({ trigger: t('Mode$ DamageDone | ValidSource$ Card.Self | ValidTarget$ Player | CombatDamage$ True | Execute$ RingDrain | TriggerDescription$ Whenever your Ring-bearer deals combat damage to a player, each opponent loses 3 life.'), svars: { RingDrain: 'DB$ LoseLife | Defined$ Player.Opponent | LifeAmount$ 3' } });
    return out;
  },
});

// CR 702.84
registerKeyword('Unearth', {
  abilities(_g, _o, arg) {
    return [ab(`AB$ ChangeZone | Cost$ ${arg.split(':')[0]} | ActivationZone$ Graveyard | SorcerySpeed$ True | Origin$ Graveyard | Destination$ Battlefield | Defined$ Self | Unearth$ True | SpellDescription$ Unearth ${arg.split(':')[0]}`)];
  },
});

// CR 702.128, 702.129
registerKeyword('Embalm', {
  abilities(_g, _o, arg) {
    const cost = arg.split(':')[0];
    return [ab(`AB$ CopyPermanent | Cost$ ${cost} ExileFromGrave<1/CARDNAME> | ActivationZone$ Graveyard | OfKeyword$ Embalm | SorcerySpeed$ True | Defined$ Self | SetColor$ White | AddTypes$ Zombie | SetManaCost$ no cost | SpellDescription$ Embalm ${cost}`)];
  },
});
registerKeyword('Eternalize', {
  abilities(_g, _o, arg) {
    const cost = arg.split(':')[0];
    return [ab(`AB$ CopyPermanent | Cost$ ${cost} ExileFromGrave<1/CARDNAME> | ActivationZone$ Graveyard | OfKeyword$ Eternalize | SorcerySpeed$ True | Defined$ Self | SetColor$ Black | AddTypes$ Zombie | SetPower$ 4 | SetToughness$ 4 | SetManaCost$ no cost | SpellDescription$ Eternalize ${cost}`)];
  },
});
// CR 702.141
registerKeyword('Encore', {
  abilities(_g, _o, arg, ch) {
    // Sliver Gravemother
    let cost = arg.split(':')[0];
    if (cost === 'X' && /ConvertedManaCost/.test(arg)) cost = String(ch.cmc ?? 0);
    return [ab(`AB$ EncoreCopies | Cost$ ${cost} ExileFromGrave<1/CARDNAME> | ActivationZone$ Graveyard | SorcerySpeed$ True | SpellDescription$ Encore ${cost}`)];
  },
});
// CR 702.97
registerKeyword('Scavenge', {
  abilities(_g, _o, arg) {
    const cost = arg.split(':')[0];
    return [ab(`AB$ PutCounter | Cost$ ${cost} ExileFromGrave<1/CARDNAME> | ActivationZone$ Graveyard | SorcerySpeed$ True | ValidTgts$ Creature | TgtPrompt$ Select target creature | CounterType$ P1P1 | CounterNum$ Count$CardPower | SpellDescription$ Scavenge ${cost}`)];
  },
});
// CR 702.46
registerKeyword('Soulshift', {
  triggers(_g, _o, arg) {
    const n = parseInt(arg, 10) || 0;
    return [{
      trigger: t(`Mode$ ChangesZone | Origin$ Battlefield | Destination$ Graveyard | ValidCard$ Card.Self | TriggerZones$ Battlefield | OptionalDecider$ You | Execute$ KWSoulshift | TriggerDescription$ Soulshift ${n}`),
      svars: { KWSoulshift: `DB$ ChangeZone | Origin$ Graveyard | Destination$ Hand | ValidTgts$ Card.Spirit+YouOwn+cmcLE${n} | TgtZone$ Graveyard | TgtPrompt$ Select target Spirit card with mana value ${n} or less | TargetMin$ 0 | TargetMax$ 1` },
    }];
  },
});

// CR 702.167
registerKeyword('Craft', {
  abilities(_g, _o, arg) {
    const cost = arg.split(':')[0];
    return [ab(`AB$ ChangeZone | Cost$ ${cost} Exile<1/CARDNAME> | Defined$ Self | Origin$ Exile | Destination$ Battlefield | Transformed$ True | Craft$ True | SorcerySpeed$ True | SpellDescription$ Craft`)];
  },
});

// CR 702.72
registerKeyword('Champion', {
  triggers(_g, _o, arg) {
    return [
      { trigger: t('Mode$ ChangesZone | Destination$ Battlefield | ValidCard$ Card.Self | Execute$ KWChampion | TriggerDescription$ Champion'), svars: { KWChampion: `DB$ ChampionExile | Type$ ${arg}` } as Record<string, string> },
      { trigger: t('Mode$ ChangesZone | Origin$ Battlefield | Destination$ Any | ValidCard$ Card.Self | Execute$ KWChampionReturn | TriggerDescription$ Champion (return)'), svars: { KWChampionReturn: 'DB$ ChampionReturn' } as Record<string, string> },
    ];
  },
});

// CR 702.104
registerKeyword('Tribute', {
  replacements(_g, _o, arg) {
    const repl = parseInlineScript('Event$ Moved | ValidCard$ Card.Self | Destination$ Battlefield | ReplaceWith$ KWTributeOffer | ReplacementResult$ Updated | Description$ Tribute', 'R');
    return repl ? [{ repl, svars: { KWTributeOffer: `DB$ TributeOffer | Num$ ${arg.split(':')[0] || '1'}` } }] : [];
  },
  triggers() {
    return [{ trigger: t('Mode$ ChangesZone | Destination$ Battlefield | ValidCard$ Card.Self | Execute$ KWTributeCheck | TriggerDescription$ When it enters, if tribute wasn\'t paid'), svars: { KWTributeCheck: 'DB$ TributeCheck' } as Record<string, string> }];
  },
});

// CR 702.59
registerKeyword('Recover', {
  triggers(_g, _o, arg) {
    return [{
      trigger: t('Mode$ ChangesZone | Origin$ Battlefield | Destination$ Graveyard | ValidCard$ Creature.YouOwn | TriggerZones$ Graveyard | Execute$ KWRecover | TriggerDescription$ Recover'),
      svars: {
        KWRecover: `DB$ ChangeZone | Defined$ Self | Origin$ Graveyard | Destination$ Hand | UnlessCost$ ${arg} | UnlessPayer$ You | UnlessSwitched$ True | SubAbility$ KWRecoverExile`,
        KWRecoverExile: 'DB$ ChangeZone | Defined$ Self | Origin$ Graveyard | Destination$ Exile',
      },
    }];
  },
});

// CR 702.39
registerKeyword('Provoke', {
  triggers() {
    return [{
      trigger: t('Mode$ Attacks | ValidCard$ Card.Self | OptionalDecider$ You | Execute$ KWProvoke | TriggerDescription$ Provoke (Whenever this creature attacks, you may have target creature defending player controls untap and block it if able.)'),
      svars: {
        KWProvoke: 'DB$ Untap | ValidTgts$ Creature.DefenderCtrl | TgtPrompt$ Select target creature defending player controls | SubAbility$ KWProvokeBlock',
        KWProvokeBlock: 'DB$ MustBlock | Defined$ Targeted | Duration$ UntilEndOfCombat',
      },
    }];
  },
});

// CR 702.55
registerKeyword('Haunt', {
  abilities(g, o, arg) {
    const f = g.def(o)?.faces[0];
    if (!f || f.types.cardTypes.includes('Creature') || !f.svars[arg]) return [];
    const sp = parseInlineScript(f.svars[arg].replace(/^DB\$/, 'SP$'), 'SP');
    return sp ? [sp] : [];
  },
  triggers(g, o, arg) {
    const isCreature = g.def(o)?.faces[0]?.types.cardTypes.includes('Creature') ?? false;
    const out: { trigger: ScriptAbility; svars: Record<string, string> }[] = [{
      trigger: t(`Mode$ ChangesZone | Origin$ ${isCreature ? 'Battlefield' : 'Stack'} | Destination$ Graveyard | ValidCard$ Card.Self |${isCreature ? '' : ' TriggerZones$ Graveyard |'} Execute$ KWHaunt | TriggerDescription$ Haunt`),
      svars: { KWHaunt: 'DB$ Haunt | ValidTgts$ Creature | TgtPrompt$ Select target creature to haunt' },
    }, {
      trigger: t(`Mode$ ChangesZone | Origin$ Battlefield | Destination$ Graveyard | ValidCard$ Creature.HauntedBySource | TriggerZones$ Exile | Execute$ ${arg} | TriggerDescription$ Haunted creature dies`),
      svars: {},
    }];
    if (isCreature) out.push({
      trigger: t(`Mode$ ChangesZone | Destination$ Battlefield | ValidCard$ Card.Self | Execute$ ${arg} | TriggerDescription$ Haunt enters`),
      svars: {},
    });
    return out;
  },
});

// Ripple N (702.60)
registerKeyword('Ripple', {
  triggers(_g, _o, arg) {
    return [{
      trigger: t('Mode$ SpellCast | ValidCard$ Card.Self | TriggerZones$ Stack | Execute$ KWRipple | TriggerDescription$ Ripple'),
      svars: { KWRipple: `DB$ KWRipple | Num$ ${arg || '4'}` },
    }];
  },
});
