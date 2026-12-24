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

// Fortify (702.67): Equip for Fortifications, onto a land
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
    // the optional third field is a condition: "CheckSVar$ X | SVarCompare$ LT2", "Revolt$ True", "Adamant$ Blue", "ValidCard$ Card.Self+escaped"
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

// Ravenous (702.156): "This creature enters with X +1/+1 counters on it. If X is 5 or more, draw a card when it enters."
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

// Aura swap (702.65): {cost}: exchange this Aura with an Aura card in your hand.
registerKeyword('Aura swap', {
  abilities(_g, _o, arg) {
    return [ab(`AB$ AuraSwap | Cost$ ${arg} | SpellDescription$ Aura swap ${arg}`)];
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

// Gravestorm (702.69): when you cast this spell, copy it for each permanent put into a graveyard from the battlefield this turn.
registerKeyword('Gravestorm', {
  triggers() {
    return [{
      trigger: t('Mode$ SpellCast | ValidCard$ Card.Self | TriggerZones$ Stack | Execute$ KWGravestorm | TriggerDescription$ Gravestorm'),
      svars: { KWGravestorm: 'DB$ CopySpellAbility | Defined$ TriggeredSpellAbility | Amount$ KWGravestormCount | MayChooseTarget$ True', KWGravestormCount: 'Count$PermanentsToGraveyardThisTurn' },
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

// Decayed (702.147): can't block (combat.ts canBlock); when it attacks, sacrifice it at end of combat
registerKeyword('Decayed', {
  triggers() {
    return [{
      trigger: t('Mode$ Attacks | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWDecayed | TriggerDescription$ Decayed: sacrifice it at end of combat.'),
      svars: { KWDecayed: 'DB$ DelayedTrigger | Mode$ Phase | Phase$ EndCombat | RememberObjects$ Self | Execute$ KWDecayedSac | TriggerDescription$ Sacrifice the decayed creature at end of combat.', KWDecayedSac: 'DB$ SacrificeAll | Defined$ DelayTriggerRememberedLKI' },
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

// Foretell (702.143): during your turn, pay {2} and exile this card from your hand face down. (A special action in the rules; here it
// uses the stack like an activated ability.) Casting it later for its foretell cost is a cast option (cast.ts castOptionsFor).
registerKeyword('Foretell', {
  abilities() {
    return [ab('AB$ ChangeZone | Cost$ 2 | ActivationZone$ Hand | PlayerTurn$ True | Origin$ Hand | Destination$ Exile | Defined$ Self | FaceDown$ True | Foretold$ True | SpellDescription$ Foretell (pay {2} and exile this card face down; cast it on a later turn for its foretell cost)')];
  },
});

// Suspend N—{cost} (702.62): any time you could cast it, pay the cost and exile it from your hand with N time counters. At the beginning
// of your upkeep, remove a time counter; when the last is removed, cast it without paying its mana cost (a creature gains haste).
registerKeyword('Suspend', {
  abilities(_g, o, arg, ch) {
    const [n, cost] = arg.split(':');
    if (!/^(\d+|X)$/.test(n ?? '') || !cost) return [];
    const fast = ch.types.includes('instant') || ch.keywords.some((k) => k === 'Flash');
    void o;
    return [ab(`AB$ ChangeZone | Cost$ ${cost} | ActivationZone$ Hand |${fast ? '' : ' SorcerySpeed$ True |'} Origin$ Hand | Destination$ Exile | Defined$ Self | Suspend$ ${n} | SpellDescription$ Suspend ${n} (exile it with ${n} time counters; at your upkeep remove one, and cast it for free when the last is removed)`)];
  },
  triggers(_g, _o, arg) {
    if (!/^(\d+|X)$/.test(arg.split(':')[0] ?? '')) return [];
    return [{
      trigger: t('Mode$ Phase | Phase$ Upkeep | ValidPlayer$ You | TriggerZones$ Exile | Execute$ KWSuspendTick | TriggerDescription$ Suspend: remove a time counter'),
      svars: { KWSuspendTick: 'DB$ SuspendTick' },
    }];
  },
});
// Miracle {cost} (702.94): when you draw it as the first card you drew this turn, you may reveal it and cast it for its miracle cost
registerKeyword('Miracle', {
  triggers(_g, _o, arg) {
    return [{
      trigger: t('Mode$ Drawn | ValidCard$ Card.Self | Number$ 1 | TriggerZones$ Hand | Execute$ KWMiracleCast | TriggerDescription$ Miracle: you may cast it for its miracle cost'),
      svars: { KWMiracleCast: `DB$ MiracleCast | OptionalDecider$ You | MiracleCost$ ${arg.split(':')[0]}` },
    }];
  },
});
// Madness {cost} (702.35): if you discard it, exile it instead; you may cast it for its madness cost, or put it into your graveyard.
registerKeyword('Madness', {
  triggers(_g, _o, arg) {
    return [{
      trigger: t('Mode$ MadnessExiled | ValidCard$ Card.Self | TriggerZones$ Exile | Execute$ KWMadnessCast | TriggerDescription$ Madness: you may cast it for its madness cost'),
      svars: { KWMadnessCast: `DB$ MadnessCast | MadnessCost$ ${arg.split(':')[0]}` },
    }];
  },
});

// The Ring's abilities on your Ring-bearer (701.54c), by temptation level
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

// Unearth {cost} (702.84): return this card from your graveyard to the battlefield; it gains haste; exile it at the beginning of the next
// end step or if it would leave the battlefield. Activate only as a sorcery.
registerKeyword('Unearth', {
  abilities(_g, _o, arg) {
    return [ab(`AB$ ChangeZone | Cost$ ${arg.split(':')[0]} | ActivationZone$ Graveyard | SorcerySpeed$ True | Origin$ Graveyard | Destination$ Battlefield | Defined$ Self | Unearth$ True | SpellDescription$ Unearth ${arg.split(':')[0]}`)];
  },
});

// Embalm / Eternalize (702.128, 702.129): exile this card from your graveyard to create a token copy of it with no mana cost;
// embalm makes it a white Zombie, eternalize a 4/4 black Zombie. Activate only as a sorcery.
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
// Encore (702.141): exile this card from your graveyard: for each opponent, create a token copy that attacks that opponent this turn
// if able; they gain haste; sacrifice them at the beginning of the next end step. Activate only as a sorcery.
registerKeyword('Encore', {
  abilities(_g, _o, arg, ch) {
    // "Encore:X:XAlternative$ Number$ConvertedManaCost" (Sliver Gravemother grants encore {X}, X = its mana value)
    let cost = arg.split(':')[0];
    if (cost === 'X' && /ConvertedManaCost/.test(arg)) cost = String(ch.cmc ?? 0);
    return [ab(`AB$ EncoreCopies | Cost$ ${cost} ExileFromGrave<1/CARDNAME> | ActivationZone$ Graveyard | SorcerySpeed$ True | SpellDescription$ Encore ${cost}`)];
  },
});
// Scavenge (702.97): exile this card from your graveyard: put +1/+1 counters equal to its power on target creature. Sorcery speed.
registerKeyword('Scavenge', {
  abilities(_g, _o, arg) {
    const cost = arg.split(':')[0];
    return [ab(`AB$ PutCounter | Cost$ ${cost} ExileFromGrave<1/CARDNAME> | ActivationZone$ Graveyard | SorcerySpeed$ True | ValidTgts$ Creature | TgtPrompt$ Select target creature | CounterType$ P1P1 | CounterNum$ Count$CardPower | SpellDescription$ Scavenge ${cost}`)];
  },
});
// Soulshift N (702.46): when this dies, you may return target Spirit card with mana value N or less from your graveyard to your hand
registerKeyword('Soulshift', {
  triggers(_g, _o, arg) {
    const n = parseInt(arg, 10) || 0;
    return [{
      trigger: t(`Mode$ ChangesZone | Origin$ Battlefield | Destination$ Graveyard | ValidCard$ Card.Self | TriggerZones$ Battlefield | OptionalDecider$ You | Execute$ KWSoulshift | TriggerDescription$ Soulshift ${n}`),
      svars: { KWSoulshift: `DB$ ChangeZone | Origin$ Graveyard | Destination$ Hand | ValidTgts$ Card.Spirit+YouOwn+cmcLE${n} | TgtZone$ Graveyard | TgtPrompt$ Select target Spirit card with mana value ${n} or less | TargetMin$ 0 | TargetMax$ 1` },
    }];
  },
});

// Craft (702.167): "<cost>, Exile this artifact, Exile <N things> you control and/or from your graveyard: Return this card
// transformed under its owner's control. Activate only as a sorcery." (the X versions are left to the table tools)
registerKeyword('Craft', {
  abilities(_g, _o, arg) {
    const cost = arg.split(':')[0];
    if (/XMin/.test(cost)) return [];
    return [ab(`AB$ ChangeZone | Cost$ ${cost} Exile<1/CARDNAME> | Defined$ Self | Origin$ Exile | Destination$ Battlefield | Transformed$ True | SorcerySpeed$ True | SpellDescription$ Craft`)];
  },
});

// Champion a <type> (702.72): when it enters, sacrifice it unless you exile another <type> you control; when it leaves, the exiled
// card returns to the battlefield under its owner's control (effects/more.ts ChampionExile / ChampionReturn)
registerKeyword('Champion', {
  triggers(_g, _o, arg) {
    return [
      { trigger: t('Mode$ ChangesZone | Destination$ Battlefield | ValidCard$ Card.Self | Execute$ KWChampion | TriggerDescription$ Champion'), svars: { KWChampion: `DB$ ChampionExile | Type$ ${arg}` } as Record<string, string> },
      { trigger: t('Mode$ ChangesZone | Origin$ Battlefield | Destination$ Any | ValidCard$ Card.Self | Execute$ KWChampionReturn | TriggerDescription$ Champion (return)'), svars: { KWChampionReturn: 'DB$ ChampionReturn' } as Record<string, string> },
    ];
  },
});

// Tribute N (702.104): as it enters, an opponent of your choice may put N +1/+1 counters on it; "when it enters, if tribute wasn't
// paid" runs the card's TrigNotTribute (effects/more.ts TributeOffer / TributeCheck; paid is marked as chosen.mode 'tributePaid')
registerKeyword('Tribute', {
  replacements(_g, _o, arg) {
    const repl = parseInlineScript('Event$ Moved | ValidCard$ Card.Self | Destination$ Battlefield | ReplaceWith$ KWTributeOffer | ReplacementResult$ Updated | Description$ Tribute', 'R');
    return repl ? [{ repl, svars: { KWTributeOffer: `DB$ TributeOffer | Num$ ${arg.split(':')[0] || '1'}` } }] : [];
  },
  triggers() {
    return [{ trigger: t('Mode$ ChangesZone | Destination$ Battlefield | ValidCard$ Card.Self | Execute$ KWTributeCheck | TriggerDescription$ When it enters, if tribute wasn\'t paid'), svars: { KWTributeCheck: 'DB$ TributeCheck' } as Record<string, string> }];
  },
});

// Recover [cost] (702.59): "When a creature is put into your graveyard from the battlefield, you may pay [cost]. If you do, return this
// card from your graveyard to your hand. Otherwise, exile this card."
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

// Provoke (702.39): "Whenever this creature attacks, you may have target creature defending player controls untap and block it if able."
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

// Haunt (702.55): "When this creature dies / this spell is put into a graveyard from the stack, exile it haunting target creature."
// "When the creature it haunts dies" (and, for a creature, when this enters) the card's own effect happens.
registerKeyword('Haunt', {
  // an instant or sorcery with haunt does the same thing as its haunt effect when it resolves (the card's only spell ability)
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
