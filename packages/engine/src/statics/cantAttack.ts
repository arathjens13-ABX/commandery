import { chars } from '../characteristics.js';
import { nextInDirection } from '../effects/endTurn.js';
import { registerStatic } from '../registry.js';
import { matchSubject } from './common.js';
import { matchesFilter } from '../filters.js';
import { staticFc } from './common.js';
import type { GameObject } from '../state.js';
import type { PlayerId } from '@commandery/shared';
import type { StaticCtx } from '../registry.js';

/** UnlessDefender$: a player property, optionally negated. "controls<filter>" is matched by hand, its filter has '.' and '+' of its own. */
function defenderIs(sc: StaticCtx, spec: string, p: PlayerId): boolean {
  if (spec.startsWith('!')) return !defenderIs(sc, spec.slice(1), p);
  const fc = staticFc(sc);
  if (spec.startsWith('controls')) return sc.g.battlefieldOf(p).some((o) => matchesFilter({ ...fc, controller: p }, spec.slice('controls'.length), o));
  return matchesFilter(fc, `Player.${spec}`, p);
}
registerStatic('CantAttack', {
  handledParams: ['ValidCard', 'Target', 'UnlessDefender', 'DefenderNotNearestToYouInChosenDirection', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    if (!matchSubject(sc, 'ValidCard', subject)) return false;
    // Pramikon / Aminatou: "each player may attack only the nearest opponent in the chosen direction"
    if (sc.st.params.DefenderNotNearestToYouInChosenDirection === 'True') {
      if (!extra?.defender) return false;
      const dir = sc.source.chosen?.direction ?? sc.g.s.lastDirection ?? 'left';
      return extra.defender !== nextInDirection(sc.g, subject.controller, dir);
    }
    // "can't attack unless defending player controls an Island / is poisoned / ..."
    const unless = sc.st.params.UnlessDefender;
    if (unless) return !!extra?.defender && !defenderIs(sc, unless, extra.defender as PlayerId);
    const tgt = sc.st.params.Target;
    if (tgt && extra?.defender) return matchesFilter(staticFc(sc), tgt, extra.defender as string);
    if (tgt && !extra?.defender) return false; // a restricted "can't attack X" only matters when a defender is known
    return true;
  },
});
registerStatic('CantBlock', {
  handledParams: ['ValidCard', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) {
    if (!subject || typeof subject === 'string') return false;
    return matchSubject(sc, 'ValidCard', subject);
  },
});
registerStatic('CantBlockBy', {
  handledParams: ['ValidAttacker', 'ValidBlocker', 'ValidDefender', 'ValidAttackerRelative', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    // subject = attacker; extra.blocker = candidate blocker
    if (!subject || typeof subject === 'string') return false;
    const blocker = extra?.blocker as GameObject | undefined;
    if (!blocker) return false;
    const { ValidDefender, ValidAttackerRelative, ValidBlockerRelative } = sc.st.params;
    // "can't be blocked as long as defending player has a rad counter" (it was always unblockable)
    if (ValidDefender && !(ValidDefender === 'Player.Condition Counters.RAD' && (sc.g.player(blocker.controller).counters.RAD ?? 0) > 0)) return false;
    // "can't block creatures with power equal to or greater than its toughness" (Ironclaw Curse stopped every block)
    if (ValidAttackerRelative && !(ValidAttackerRelative === 'Creature.powerGEIronclawX' && (chars(sc.g, subject).power ?? 0) >= (chars(sc.g, blocker).toughness ?? 0))) return false;
    // sectors (Space Beleren) are not modelled
    if (ValidBlockerRelative) return false;
    return matchSubject(sc, 'ValidAttacker', subject) && matchSubject(sc, 'ValidBlocker', blocker);
  },
});
registerStatic('MustAttack', {
  handledParams: ['ValidCreature', 'ValidCard', 'MustAttack', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) {
    if (!subject || typeof subject === 'string') return false;
    const key = sc.st.params.ValidCreature !== undefined ? 'ValidCreature' : 'ValidCard';
    return matchSubject(sc, key, subject);
  },
});

// "Creatures can't attack you unless their controller pays {2} for each ..." (Propaganda, Ghostly Prison): combat.ts payAttackTaxes
registerStatic('CantAttackUnless', {
  handledParams: ['ValidCard', 'Target', 'Cost', 'RememberingAttacker', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    if (!matchSubject(sc, 'ValidCard', subject)) return false;
    // Pramikon / Aminatou: "each player may attack only the nearest opponent in the chosen direction"
    if (sc.st.params.DefenderNotNearestToYouInChosenDirection === 'True') {
      if (!extra?.defender) return false;
      const dir = sc.source.chosen?.direction ?? sc.g.s.lastDirection ?? 'left';
      return extra.defender !== nextInDirection(sc.g, subject.controller, dir);
    }
    // "can't attack unless defending player controls an Island / is poisoned / ..."
    const unless = sc.st.params.UnlessDefender;
    if (unless) return !!extra?.defender && !defenderIs(sc, unless, extra.defender as PlayerId);
    const tgt = sc.st.params.Target;
    if (tgt && extra?.defender) return tgt.split(',').some((t) => matchesFilter(staticFc(sc), t, extra.defender as string));
    return !tgt;
  },
});

// "assigns no combat damage this turn" (Effect statics) and Doran-style "assigns combat damage equal to its toughness"
for (const mode of ['AssignNoCombatDamage', 'CombatDamageToughness']) {
  registerStatic(mode, {
    handledParams: ['ValidCard', 'EffectZone', 'Description', 'Secondary', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
    applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
  });
}

// "<creatures> block this turn if able" (Effect statics; combat.ts applyBlockRequirements)
registerStatic('MustBlock', {
  handledParams: ['ValidCreature', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCreature', subject); },
});

// "Players can't play lands" (Worms, Solitary Confinement-likes); checked by cast.ts canPlayLandNow / effects/play.ts
registerStatic('CantPlayLand', {
  handledParams: ['Player', 'Origin', 'ValidCard', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (typeof subject !== 'string' || !matchSubject(sc, 'Player', subject)) return false;
    const { Origin, ValidCard } = sc.st.params;
    if (!Origin && !ValidCard) return true;
    // "can't play land cards from graveyards" / "lands with the chosen name": only that land is stopped (these stopped every land)
    const card = extra?.card as GameObject | undefined;
    if (!card) return false;
    return (!Origin || Origin.toLowerCase().split(',').includes(card.zone)) && matchSubject(sc, 'ValidCard', card);
  },
});

// "Untap CARDNAME during each other player's untap step" (turn.ts untapStep)
registerStatic('UntapOtherPlayer', {
  handledParams: ['ValidCard', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});

// "<permanents> can't be sacrificed" / "Spells and abilities your opponents control can't cause you to sacrifice permanents"
// (extra: forCost, causeController, triggered). Checked by effects/sacrifice*.ts and costs.ts.
registerStatic('CantSacrifice', {
  handledParams: ['ValidCard', 'ValidCause', 'ForCost', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string' || !matchSubject(sc, 'ValidCard', subject)) return false;
    const forCost = !!extra?.forCost;
    if (sc.st.params.ForCost === 'False' && forCost) return false;
    const vc = sc.st.params.ValidCause;
    // "to cast spells or activate abilities" (Angel of Jubilation): costs only, not ones paid while something resolves
    if (vc && sc.st.params.ForCost === 'True') return forCost && sc.g.resolvingCtrl === undefined;
    if (vc) {
      if (forCost) return false;
      const cc = extra?.causeController as string | undefined;
      if (!cc) return false;
      if (/OppCtrl/.test(vc) && !sc.g.opponents(sc.controller).includes(cc)) return false;
      if (/YouCtrl/.test(vc) && cc !== sc.controller) return false;
      if (/^Triggered/.test(vc) && !extra?.triggered) return false;
    }
    return true;
  },
});
// "can't cause you to sacrifice or exile" (The Master, Multiplied): the exile half; checked by effects/changeZone.ts
registerStatic('CantExile', {
  handledParams: ['ValidCard', 'ValidCause', 'ForCost', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string' || !matchSubject(sc, 'ValidCard', subject)) return false;
    const forCost = !!extra?.forCost;
    if (sc.st.params.ForCost === 'False' && forCost) return false;
    const vc = sc.st.params.ValidCause;
    // "to cast spells or activate abilities" (Angel of Jubilation): costs only, not ones paid while something resolves
    if (vc && sc.st.params.ForCost === 'True') return forCost && sc.g.resolvingCtrl === undefined;
    if (vc) {
      if (forCost) return false;
      const cc = extra?.causeController as string | undefined;
      if (!cc) return false;
      if (/OppCtrl/.test(vc) && !sc.g.opponents(sc.controller).includes(cc)) return false;
      if (/YouCtrl/.test(vc) && cc !== sc.controller) return false;
      if (/^Triggered/.test(vc) && !extra?.triggered) return false;
    }
    return true;
  },
});

// "You may have it assign its combat damage as though it weren't blocked" (Thorn Elemental-style; Indomitable Might, Rhox)
registerStatic('AssignCombatDamageAsUnblocked', {
  handledParams: ['ValidCard', 'Optional', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) {
    return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject);
  },
});

// "No more than N creatures can attack [you / CARDNAME] each combat": enforced in combat.ts applyAttackRestrict
registerStatic('AttackRestrict', {
  handledParams: ['MaxAttackers', 'ValidDefender', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies() { return false; },
});
// "Creatures you control can't have -1/-1 counters put on them" (Solemnity-likes, Darksteel Angel's companion lines)
registerStatic('CantPutCounter', {
  handledParams: ['ValidCard', 'ValidPlayer', 'CounterType', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (!subject) return false;
    const ct = sc.st.params.CounterType;
    if (ct && extra?.counter && ct !== extra.counter) return false;
    if (typeof subject === 'string') return !!sc.st.params.ValidPlayer && matchesFilter(staticFc(sc), sc.st.params.ValidPlayer, subject);
    return !!sc.st.params.ValidCard && matchSubject(sc, 'ValidCard', subject);
  },
});

// "Creatures with swampwalk can be blocked as though they didn't have swampwalk" (Crevasse, Deadfall): combat.ts checks it per landwalk keyword
registerStatic('IgnoreLandWalk', {
  handledParams: ['ValidKeyword', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) {
    return typeof subject === 'string' && subject.toLowerCase() === (sc.st.params.ValidKeyword ?? '').toLowerCase();
  },
});

// "Creatures can't block unless their controller pays {1}" (Archangel of Tithes, Whipgrass...): combat.ts payBlockTaxes
registerStatic('CantBlockUnless', {
  handledParams: ['ValidCard', 'Attacker', 'Cost', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    const vc = sc.st.params.ValidCard;
    if (vc !== undefined && !matchSubject(sc, 'ValidCard', subject)) return false;
    const att = sc.st.params.Attacker;
    if (att) { const a = extra?.attacker ? sc.g.obj(extra.attacker as string) : undefined; if (!a || !matchesFilter(staticFc(sc), att, a)) return false; }
    return true;
  },
});

// "You may spend mana as though it were mana of any color/type" (Chromatic Orrery...): cast.ts totalCastSlots pays coloured symbols as generic
registerStatic('ManaConvert', {
  handledParams: ['ValidPlayer', 'ValidCard', 'ValidSA', 'ManaConversion', 'EffectZone', 'Description', 'Optional', 'AffectedZone'],
});

// "Each opponent must attack with at least one creature each combat if able" (Seeker of Slaanesh)
registerStatic('PlayerMustAttack', {
  handledParams: ['ValidPlayer', 'MustAttack', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) {
    if (typeof subject !== 'string' || !subject || sc.st.params.MustAttack) return false; // with MustAttack$ the target matters (combat.ts)
    return matchSubject(sc, 'ValidPlayer', subject);
  },
});
// "No more than one creature can block each combat" (Silent Arbiter), "Each opponent can't block with more than one creature" (Mirri)
registerStatic('BlockRestrict', {
  handledParams: ['MaxBlockers', 'ValidDefender', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) {
    if (typeof subject !== 'string' || !subject) return false;
    return matchSubject(sc, 'ValidDefender', subject);
  },
  amount(sc) { return parseInt(sc.st.params.MaxBlockers ?? '1', 10); },
});

// "Enchanted creature can block creatures with shadow as though they didn't have shadow" (Aether Web, Heartwood Dryad): read by combat.canBlock
registerStatic('CanBlockIfShadow', {
  handledParams: ['ValidAttacker', 'ValidBlocker', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    const att = extra?.attacker as GameObject | undefined;
    if (!att || !subject || typeof subject === 'string') return false;
    const fc = staticFc(sc);
    const p = sc.st.params;
    return matchesFilter(fc, p.ValidBlocker ?? 'Creature', subject as GameObject) && matchesFilter(fc, p.ValidAttacker ?? 'Creature', att);
  },
});

// "Tapped creatures you control can block as though they were untapped" (Masako): combat.canBlock
registerStatic('BlockTapped', {
  handledParams: ['ValidCard', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});
// "CARDNAME can block Dragons as though it had reach" (Dragon Hunter)
registerStatic('CanBlockIfReach', {
  handledParams: ['ValidAttacker', 'ValidBlocker', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    const att = extra?.attacker as GameObject | undefined;
    if (!att || !subject || typeof subject === 'string') return false;
    const fc = staticFc(sc);
    return matchesFilter(fc, sc.st.params.ValidBlocker ?? 'Creature', subject as GameObject) && matchesFilter(fc, sc.st.params.ValidAttacker ?? 'Creature', att);
  },
});
// "Planeswalkers you control aren't put into their owners' graveyards for having 0 loyalty" (Sanctum Lurker)
registerStatic('IgnorePlaneswalkerZeroLoyaltyRule', {
  handledParams: ['ValidCard', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});
// "other players can't gain control of [noncreature artifacts you control]" (Guardian Beast)
registerStatic('CantGainControl', {
  handledParams: ['ValidCard', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});
// "Spells and abilities your opponents control can't cause you to discard cards" (Tamiyo, Collector of Tales)
registerStatic('CantDiscard', {
  handledParams: ['ValidPlayer', 'ValidCause', 'ForCost', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (typeof subject !== 'string' || !matchSubject(sc, 'ValidPlayer', subject)) return false;
    const cc = extra?.causeController as string | undefined;
    return !/OppCtrl/.test(sc.st.params.ValidCause ?? '') || (!!cc && sc.g.opponents(sc.controller).includes(cc));
  },
});
// "As long as you have 0 or less life, all damage is dealt to you as though its source had infect" (Phyrexian Unlife)
registerStatic('InfectDamage', {
  handledParams: ['ValidTarget', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) { return typeof subject === 'string' && matchSubject(sc, 'ValidTarget', subject); },
});
// "A player losing unspent mana causes that player to lose that much life" (Yurlok): turn.emptyPools
registerStatic('ManaBurn', { handledParams: ['EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'], applies() { return true; } });

registerStatic('CantCrew', {
  handledParams: ['ValidCard', 'ValidSA'],
  applies: (sc, subject) => !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject),
});

// "CARDNAME can attack as though it had haste unless it entered this turn" (Chaos Lord, Instill Energy)
registerStatic('CanAttackIfHaste', {
  handledParams: ['ValidCard'],
  applies: (sc, subject) => !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject),
});

registerStatic('AttackRequirement', { handledParams: ['ValidCard', 'ValidAttacker'], applies: () => false });

const LINE = ['EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'];
const onCard = { applies: (sc: StaticCtx, subject: GameObject | string | null) => !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject) };
const onPlayer = { applies: (sc: StaticCtx, subject: GameObject | string | null) => typeof subject === 'string' && matchSubject(sc, 'ValidPlayer', subject) };
// "Attacking doesn't cause creatures you control to tap" (Johan): combat.ts
registerStatic('AttackVigilance', { handledParams: ['ValidCard', ...LINE], ...onCard });
// Loot, the Anomaly: combat.ts combatPower
registerStatic('CombatDamageNegatePower', { handledParams: ['ValidCard', ...LINE], ...onCard });
// "can't be beamed up" (Marooned, Scotty): the Beam me up cost only returns creatures that may be (cast.ts, filter canBeBeamedUp)
registerStatic('CantBeBeamedUp', { handledParams: ['ValidCard', 'ValidSA', ...LINE], ...onCard });
// "can't have more than seven dream counters on it" (Rasputin Dreamweaver): ops.addCounters
registerStatic('MaxCounter', {
  handledParams: ['ValidCard', 'CounterType', 'MaxNum', ...LINE],
  applies: (sc, subject, extra) => onCard.applies(sc, subject) && sc.st.params.CounterType === extra?.counter,
  amount: (sc, subject, extra) => (onCard.applies(sc, subject) && sc.st.params.CounterType === extra?.counter ? parseInt(sc.st.params.MaxNum ?? '0', 10) || 0 : 0),
});
// "Each opponent can't venture into the dungeon more than once each turn" (Keen-Eared Sentry): dungeon.ts
registerStatic('CantVenture', { handledParams: ['ValidPlayer', ...LINE], ...onPlayer });
// "The first time you flip one or more coins each turn, those coins come up heads and you win" (Edgar): effects/misc.ts
registerStatic('FlipCoinMod', { handledParams: ['ValidPlayer', 'Result', ...LINE], ...onPlayer });
// "Foretelling cards from your hand can be done on any player's turn" (Cosmos Charger): cast.ts activationAllowed
registerStatic('ForetellAnyTurn', { handledParams: ['ValidPlayer', ...LINE], ...onPlayer });
