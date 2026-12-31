import { chars } from '../characteristics.js';
import { nextInDirection } from '../effects/endTurn.js';
import { registerStatic } from '../registry.js';
import { matchSubject } from './common.js';
import { matchesFilter } from '../filters.js';
import { staticFc } from './common.js';
import type { GameObject } from '../state.js';
import type { PlayerId } from '@commandery/shared';
import type { StaticCtx } from '../registry.js';

/** UnlessDefender$ */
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
    // Pramikon / Aminatou
    if (sc.st.params.DefenderNotNearestToYouInChosenDirection === 'True') {
      if (!extra?.defender) return false;
      const dir = sc.source.chosen?.direction ?? sc.g.s.lastDirection ?? 'left';
      return extra.defender !== nextInDirection(sc.g, subject.controller, dir);
    }
    const unless = sc.st.params.UnlessDefender;
    if (unless) return !!extra?.defender && !defenderIs(sc, unless, extra.defender as PlayerId);
    const tgt = sc.st.params.Target;
    if (tgt && extra?.defender) return matchesFilter(staticFc(sc), tgt, extra.defender as string);
    if (tgt && !extra?.defender) return false;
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
    if (!subject || typeof subject === 'string') return false;
    const blocker = extra?.blocker as GameObject | undefined;
    if (!blocker) return false;
    const { ValidDefender, ValidAttackerRelative, ValidBlockerRelative } = sc.st.params;
    if (ValidDefender && !(ValidDefender === 'Player.Condition Counters.RAD' && (sc.g.player(blocker.controller).counters.RAD ?? 0) > 0)) return false;
    // Ironclaw Curse
    if (ValidAttackerRelative && !(ValidAttackerRelative === 'Creature.powerGEIronclawX' && (chars(sc.g, subject).power ?? 0) >= (chars(sc.g, blocker).toughness ?? 0))) return false;
    // Space Beleren
    if (ValidBlockerRelative && (ValidBlockerRelative !== 'Creature.DifferentSector' || (subject as GameObject).sector === blocker.sector)) return false;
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

// Propaganda, Ghostly Prison
registerStatic('CantAttackUnless', {
  handledParams: ['ValidCard', 'Target', 'Cost', 'RememberingAttacker', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    if (!matchSubject(sc, 'ValidCard', subject)) return false;
    // Pramikon / Aminatou
    if (sc.st.params.DefenderNotNearestToYouInChosenDirection === 'True') {
      if (!extra?.defender) return false;
      const dir = sc.source.chosen?.direction ?? sc.g.s.lastDirection ?? 'left';
      return extra.defender !== nextInDirection(sc.g, subject.controller, dir);
    }
    const unless = sc.st.params.UnlessDefender;
    if (unless) return !!extra?.defender && !defenderIs(sc, unless, extra.defender as PlayerId);
    const tgt = sc.st.params.Target;
    if (tgt && extra?.defender) return tgt.split(',').some((t) => matchesFilter(staticFc(sc), t, extra.defender as string));
    return !tgt;
  },
});

for (const mode of ['AssignNoCombatDamage', 'CombatDamageToughness']) {
  registerStatic(mode, {
    handledParams: ['ValidCard', 'EffectZone', 'Description', 'Secondary', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
    applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
  });
}

registerStatic('MustBlock', {
  handledParams: ['ValidCreature', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCreature', subject); },
});

registerStatic('CantPlayLand', {
  handledParams: ['Player', 'Origin', 'ValidCard', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (typeof subject !== 'string' || !matchSubject(sc, 'Player', subject)) return false;
    const { Origin, ValidCard } = sc.st.params;
    if (!Origin && !ValidCard) return true;
    const card = extra?.card as GameObject | undefined;
    if (!card) return false;
    return (!Origin || Origin.toLowerCase().split(',').includes(card.zone)) && matchSubject(sc, 'ValidCard', card);
  },
});

registerStatic('UntapOtherPlayer', {
  handledParams: ['ValidCard', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});

registerStatic('CantSacrifice', {
  handledParams: ['ValidCard', 'ValidCause', 'ForCost', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string' || !matchSubject(sc, 'ValidCard', subject)) return false;
    const forCost = !!extra?.forCost;
    if (sc.st.params.ForCost === 'False' && forCost) return false;
    const vc = sc.st.params.ValidCause;
    // Angel of Jubilation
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
// The Master, Multiplied
registerStatic('CantExile', {
  handledParams: ['ValidCard', 'ValidCause', 'ForCost', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string' || !matchSubject(sc, 'ValidCard', subject)) return false;
    const forCost = !!extra?.forCost;
    if (sc.st.params.ForCost === 'False' && forCost) return false;
    const vc = sc.st.params.ValidCause;
    // Angel of Jubilation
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

// Indomitable Might
registerStatic('AssignCombatDamageAsUnblocked', {
  handledParams: ['ValidCard', 'Optional', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) {
    return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject);
  },
});

registerStatic('AttackRestrict', {
  handledParams: ['MaxAttackers', 'ValidDefender', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies() { return false; },
});
// Darksteel Angel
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

// Crevasse, Deadfall
registerStatic('IgnoreLandWalk', {
  handledParams: ['ValidKeyword', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) {
    return typeof subject === 'string' && subject.toLowerCase() === (sc.st.params.ValidKeyword ?? '').toLowerCase();
  },
});

// Archangel of Tithes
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

// Chromatic Orrery
registerStatic('ManaConvert', {
  handledParams: ['ValidPlayer', 'ValidCard', 'ValidSA', 'ManaConversion', 'EffectZone', 'Description', 'Optional', 'AffectedZone'],
});

// Seeker of Slaanesh
registerStatic('PlayerMustAttack', {
  handledParams: ['ValidPlayer', 'MustAttack', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) {
    if (typeof subject !== 'string' || !subject || sc.st.params.MustAttack) return false;
    return matchSubject(sc, 'ValidPlayer', subject);
  },
});
// Silent Arbiter, Mirri
registerStatic('BlockRestrict', {
  handledParams: ['MaxBlockers', 'ValidDefender', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) {
    if (typeof subject !== 'string' || !subject) return false;
    return matchSubject(sc, 'ValidDefender', subject);
  },
  amount(sc) { return parseInt(sc.st.params.MaxBlockers ?? '1', 10); },
});

// Aether Web, Heartwood Dryad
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

registerStatic('BlockTapped', {
  handledParams: ['ValidCard', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});
// Dragon Hunter
registerStatic('CanBlockIfReach', {
  handledParams: ['ValidAttacker', 'ValidBlocker', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    const att = extra?.attacker as GameObject | undefined;
    if (!att || !subject || typeof subject === 'string') return false;
    const fc = staticFc(sc);
    return matchesFilter(fc, sc.st.params.ValidBlocker ?? 'Creature', subject as GameObject) && matchesFilter(fc, sc.st.params.ValidAttacker ?? 'Creature', att);
  },
});
// Sanctum Lurker
registerStatic('IgnorePlaneswalkerZeroLoyaltyRule', {
  handledParams: ['ValidCard', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});
// Guardian Beast
registerStatic('CantGainControl', {
  handledParams: ['ValidCard', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});
// Tamiyo, Collector of Tales
registerStatic('CantDiscard', {
  handledParams: ['ValidPlayer', 'ValidCause', 'ForCost', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (typeof subject !== 'string' || !matchSubject(sc, 'ValidPlayer', subject)) return false;
    const cc = extra?.causeController as string | undefined;
    return !/OppCtrl/.test(sc.st.params.ValidCause ?? '') || (!!cc && sc.g.opponents(sc.controller).includes(cc));
  },
});
// Phyrexian Unlife
registerStatic('InfectDamage', {
  handledParams: ['ValidTarget', 'EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) { return typeof subject === 'string' && matchSubject(sc, 'ValidTarget', subject); },
});
registerStatic('ManaBurn', { handledParams: ['EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'], applies() { return true; } });

registerStatic('CantCrew', {
  handledParams: ['ValidCard', 'ValidSA'],
  applies: (sc, subject) => !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject),
});

// Chaos Lord, Instill Energy
registerStatic('CanAttackIfHaste', {
  handledParams: ['ValidCard'],
  applies: (sc, subject) => !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject),
});

registerStatic('AttackRequirement', { handledParams: ['ValidCard', 'ValidAttacker'], applies: () => false });

const LINE = ['EffectZone', 'ActiveZones', 'Secondary', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'];
const onCard = { applies: (sc: StaticCtx, subject: GameObject | string | null) => !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject) };
const onPlayer = { applies: (sc: StaticCtx, subject: GameObject | string | null) => typeof subject === 'string' && matchSubject(sc, 'ValidPlayer', subject) };
// Johan
registerStatic('AttackVigilance', { handledParams: ['ValidCard', ...LINE], ...onCard });
// Loot, the Anomaly
registerStatic('CombatDamageNegatePower', { handledParams: ['ValidCard', ...LINE], ...onCard });
// Marooned
registerStatic('CantBeBeamedUp', { handledParams: ['ValidCard', 'ValidSA', ...LINE], ...onCard });
// Rasputin Dreamweaver
registerStatic('MaxCounter', {
  handledParams: ['ValidCard', 'CounterType', 'MaxNum', ...LINE],
  applies: (sc, subject, extra) => onCard.applies(sc, subject) && sc.st.params.CounterType === extra?.counter,
  amount: (sc, subject, extra) => (onCard.applies(sc, subject) && sc.st.params.CounterType === extra?.counter ? parseInt(sc.st.params.MaxNum ?? '0', 10) || 0 : 0),
});
// Keen-Eared Sentry
registerStatic('CantVenture', { handledParams: ['ValidPlayer', ...LINE], ...onPlayer });
registerStatic('FlipCoinMod', { handledParams: ['ValidPlayer', 'Result', ...LINE], ...onPlayer });
// Cosmos Charger
registerStatic('ForetellAnyTurn', { handledParams: ['ValidPlayer', ...LINE], ...onPlayer });
