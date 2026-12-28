import { stepMatches } from '../phases.js';
import { saMatches } from '../triggers/abilityCast.js';
import type { ScriptAbility } from '@commandery/shared';
import { getStatic, registerStatic } from '../registry.js';
import { activeStatics } from '../statics.js';
import type { G } from '../core.js';
import { matchSubject } from './common.js';
import { sorceryTiming } from '../cast.js';
import { chars } from '../characteristics.js';
import type { GameObject } from '../state.js';
import type { PlayerId } from '@commandery/shared';
import { matchesFilter } from '../filters.js';
import { staticFc } from './common.js';

const COND = ['EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'];

export const FLASH_IF = /^Spell\.(IsTargeting|XCost|Teamwork)/;
/** The conditions a spell can be cast early under (601.3e): checked as X and targets are chosen (cast.ts). */
export const FLASH_IF_READ = ['Spell.XCostLE3', 'Spell.IsTargeting Valid Card.IsCommander', 'Spell.IsTargeting Valid Permanent.YouCtrl'];
registerStatic('CastWithFlash', {
  handledParams: ['ValidCard', 'ValidSpell', 'ValidSA', 'Caster', 'Activator', 'Phases', 'PlayerTurn', ...COND],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    // "During each opponent's end step, you may cast spells as though they had flash" (Final-Word Phantom)
    const phases = sc.st.params.Phases;
    if (!stepMatches(phases, sc.g.s.step)) return false;
    if (sc.st.params.PlayerTurn === 'Opponent' && !sc.g.opponents(sc.controller).includes(sc.g.s.activePlayer)) return false;
    const player = extra?.player as string | undefined;
    const who = sc.st.params.Caster ?? sc.st.params.Activator;
    if (who && player && !matchesFilter(staticFc(sc), who, player)) return false;
    // "you may activate equip / loyalty abilities any time you could cast an instant" says nothing about casting spells
    // (Leonin Shikari gave every card flash)
    const ab = extra?.ability as ScriptAbility | undefined;
    const sa = sc.st.params.ValidSA;
    if (sa?.startsWith('Activated')) {
      if (!ab) return false;
      const fits = sa === 'Activated.Equip' ? ab.params.Equip === 'True' : sa === 'Activated.Loyalty' && /LOYALTY/.test(ab.params.Cost ?? '');
      return fits && matchSubject(sc, 'ValidCard', subject);
    }
    if (ab) return false;
    // "You may cast Hero spells as though they had flash"
    if (sa === 'Spell.Hero' && !chars(sc.g, subject).subtypes.includes('Hero')) return false;
    // "... as though it had flash if it targets a commander", "if X is 3 or less": only for a cast that will keep to it
    if (sa && FLASH_IF.test(sa) && extra?.conditional !== sa) return false;
    const key = sc.st.params.ValidCard !== undefined ? 'ValidCard' : 'ValidSpell';
    return matchSubject(sc, key, subject);
  },
});
registerStatic('CantBeCast', {
  handledParams: ['ValidCard', 'Origin', 'Caster', 'NonCasterTurn', 'Activator', 'NumLimitEachTurn', 'Phases', 'OnlySorcerySpeed', 'cmcGT', ...COND],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    // "can't cast spells from graveyards or libraries" (Grafdigger's Cage, Experimental Frenzy from hand): only from those zones
    if (sc.st.params.Origin) {
      const o = typeof subject === 'object' ? subject : sc.g.obj(subject as never);
      if (o && !sc.st.params.Origin.split(',').some((z) => z.trim().toLowerCase() === o.zone)) return false;
    }
    // "Players can't cast spells during combat" (Basandra): Phases$ BeginCombat->EndCombat
    if (!stepMatches(sc.st.params.Phases, sc.g.s.step)) return false;
    const player = extra?.player as string | undefined;
    if (sc.st.params.Caster && player && !matchesFilter(staticFc(sc), sc.st.params.Caster, player)) return false;
    // "only any time they could cast a sorcery" (Teferi): at sorcery speed there is no restriction
    if (sc.st.params.OnlySorcerySpeed === 'True' && player && sorceryTiming(sc.g, player as never)) return false;
    // "noncreature spells with mana value greater than the number of lands that player controls" (Lavinia)
    if (sc.st.params.cmcGT === 'Land' && player && !(chars(sc.g, subject).cmc > sc.g.battlefieldOf(player as never).filter((o) => chars(sc.g, o).types.includes('land')).length)) return false;
    // "can't cast more than one spell each turn" (Rule of Law, Deafening Silence-likes): only once the limit is reached
    if (sc.st.params.NumLimitEachTurn !== undefined) {
      if (!player) return false;
      if ((sc.g.s.turnInfo.cast[player] ?? []).length < (parseInt(sc.st.params.NumLimitEachTurn, 10) || 0)) return false;
    }
    return matchSubject(sc, 'ValidCard', subject);
  },
});
// "Players can't pay life to cast spells or activate abilities" (Angel of Jubilation, Yasharn; Karn's Sylex spares mana abilities)
registerStatic('CantPayLife', {
  handledParams: ['ValidPlayer', 'ValidCause', 'ForCost', ...COND],
  applies(sc, subject, extra) {
    if (typeof subject !== 'string') return false;
    if (extra?.manaAbility && sc.st.params.ValidCause?.includes('!ManaAbility')) return false;
    return matchSubject(sc, 'ValidPlayer', subject);
  },
});
// "Damage isn't removed from CARDNAME during cleanup steps" (Ancient Adamantoise)
registerStatic('NoCleanupDamage', {
  handledParams: ['ValidCard', ...COND],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});
// "Enchanted creature can't become suspected" (Airtight Alibi)
registerStatic('CantBeSuspected', {
  handledParams: ['ValidCard', ...COND],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});
registerStatic('MustTarget', {
  handledParams: ['ValidSA', 'ValidTarget', 'ValidZone', ...COND],
  // Flagbearers: while an opponent picks targets for a spell or activated ability, one must be a Flagbearer if it can be
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string' || subject.zone !== 'battlefield') return false;
    const player = extra?.player as string | undefined;
    if (!player || !sc.g.opponents(sc.controller).includes(player)) return false;
    return matchSubject(sc, 'ValidTarget', subject);
  },
});
// "can boast twice", "activate exhaust abilities as though they haven't been activated" (Birgi, Elvish Refueler, Wonder Man)
registerStatic('Activations', {
  handledParams: ['ValidCard', 'ValidSA', 'ValidPlayer', 'MinLimit', 'PlayerTurn', ...COND],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    const p = sc.st.params;
    const player = extra?.player as string | undefined;
    if (p.ValidSA !== `Activated.${extra?.kind}`) return false;
    if (p.ValidPlayer && player && !matchSubject(sc, 'ValidPlayer', player)) return false;
    if (p.PlayerTurn === 'True' && sc.g.s.activePlayer !== sc.controller) return false;
    return p.ValidCard ? matchSubject(sc, 'ValidCard', subject) : subject.controller === player;
  },
});
// "Spend only mana produced by basic lands to cast this spell" (Imperiosaur, Myr Superion, Hogaak)
registerStatic('ManaRestriction', {
  handledParams: ['ValidSource', 'InvertValidSource', ...COND],
  // applies when this source's mana may NOT be spent on the spell
  applies(sc, subject, extra) {
    const src = extra?.source as GameObject | undefined;
    if (!subject || typeof subject === 'string' || subject.id !== sc.source.id || !src) return false;
    if (sc.st.params.InvertValidSource === 'True') return true; // "you can't spend mana to cast this spell"
    const types = sc.st.params.ValidSource.replace(/\+inZoneBattlefield/g, '');
    return !matchesFilter(staticFc(sc), types, src);
  },
});
/** "AffectedZone$ Graveyard" on a restriction: only objects in those zones (Ashes of the Abhorrent stopped every ability). */
const inAffectedZone = (spec: string | undefined, zone: string) => !spec || spec.split(',').some((z) => z.trim().toLowerCase() === zone);
registerStatic('CantBeActivated', {
  handledParams: ['ValidCard', 'ValidSA', 'Activator', 'Phases', 'AffectedZone', ...COND],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    if (!inAffectedZone(sc.st.params.AffectedZone, subject.zone)) return false;
    if (!stepMatches(sc.st.params.Phases, sc.g.s.step)) return false;
    const player = extra?.player as string | undefined;
    if (sc.st.params.Activator && player && !matchesFilter(staticFc(sc), sc.st.params.Activator, player)) return false;
    // "ValidSA$ Activated.!ManaAbility" (Pithing Needle, Sorcerous Spyglass): which abilities of the card are stopped
    if (sc.st.params.ValidSA) {
      const ab = extra?.ability as ScriptAbility | undefined;
      if (!ab || !saMatches(sc.g, sc.st.params.ValidSA, ab, subject.controller, sc.controller)) return false;
    }
    return matchSubject(sc, 'ValidCard', subject);
  },
});
registerStatic('CantTarget', {
  handledParams: ['ValidCard', 'ValidPlayer', 'ValidTarget', 'ValidSA', 'ValidSource', 'Hexproof', 'Activator', 'AffectedZone', 'SourceCanOnlyTarget', ...COND],
  applies(sc, subject, extra) {
    if (!subject) return false;
    const src = extra?.source as GameObject | undefined;
    const ctrl = extra?.controller as string | undefined;
    const p = sc.st.params;
    // most cards name what is protected with ValidTarget$ (it was ignored), a few with ValidCard$ / ValidPlayer$
    const own = typeof subject === 'string' ? 'ValidPlayer' : 'ValidCard';
    const key = p[own] !== undefined ? own : p.ValidTarget !== undefined ? 'ValidTarget' : undefined;
    // "spells that can target only Walls" (Wall of Shadows): there are effectively none, and this stopped every spell
    if (p.SourceCanOnlyTarget) return false;
    // "cards in graveyards can't be the targets" (Ground Seal) names only the zone
    if (!key && !(p.AffectedZone && typeof subject !== 'string')) return false;
    if (typeof subject !== 'string' && !inAffectedZone(p.AffectedZone, subject.zone)) return false;
    if (key && !matchSubject(sc, key, subject)) return false;
    // "your opponents control" spells and abilities: you can still target it yourself
    if (p.Activator && ctrl && !matchesFilter(staticFc(sc), p.Activator, ctrl)) return false;
    // "can't be the target of Aura spells": abilities of the same source may still target it
    if (p.ValidSA) {
      if (!src) return false;
      const spell = src.zone === 'stack' || src.zone === 'hand';
      if (!p.ValidSA.split(',').some((v) => (v === 'Spell' ? spell : (v === 'Activated' || v === 'Triggered') && !spell))) return false;
    }
    if (p.ValidSource) {
      if (!src) return false;
      if (!matchesFilter(staticFc(sc), p.ValidSource, src)) return false;
    }
    void ctrl;
    return true;
  },
});
// "...can be the targets of spells and abilities you control as though they didn't have hexproof / shroud" (Detection Tower, Autumn Willow)
for (const mode of ['IgnoreHexproof', 'IgnoreShroud']) registerStatic(mode, {
  handledParams: ['Activator', 'ValidEntity', ...COND],
  applies(sc, subject, extra) {
    const who = extra?.controller as string | undefined;
    if (!subject || !who || !sc.st.params.ValidEntity) return false;
    if (sc.st.params.Activator && !matchSubject({ ...sc, st: { ...sc.st, params: { ...sc.st.params, ValidPlayer: sc.st.params.Activator } } }, 'ValidPlayer', who)) return false;
    return matchSubject(sc, 'ValidEntity', subject);
  },
});
for (const mode of ['CantPhaseOut', 'CantPhaseIn', 'CanAdapt', 'CantTransform']) registerStatic(mode, {
  handledParams: ['ValidCard', ...COND],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});
registerStatic('CantBecomeMonarch', {
  handledParams: ['ValidPlayer', ...COND],
  applies(sc, subject) { return typeof subject === 'string' && matchSubject(sc, 'ValidPlayer', subject); },
});
registerStatic('IgnoreLegendRule', { handledParams: ['ValidCard', ...COND], applies: () => true });
registerStatic('CantGainLife', {
  handledParams: ['ValidPlayer', ...COND],
  applies(sc, subject) {
    if (typeof subject !== 'string') return false;
    return matchSubject(sc, 'ValidPlayer', subject);
  },
});
// "Your life total can't change" (Teferi's Protection, Platinum Emperion) / "You can't lose life" (Phyrexian Unlife-likes): ops.ts gainLife / loseLife / damage
for (const mode of ['CantChangeLife', 'CantLoseLife']) registerStatic(mode, { handledParams: ['ValidPlayer', ...COND], applies(sc, subject) { return typeof subject === 'string' && matchSubject(sc, 'ValidPlayer', subject); } });
// "Players can't draw cards" (Maralen of the Mornsong), "Each opponent can't draw more than one card each turn" (Narset, Parter of Veils): ops.ts drawCards
registerStatic('CantDraw', {
  handledParams: ['ValidPlayer', 'DrawLimit', ...COND],
  applies(sc, subject, extra) {
    if (typeof subject !== 'string') return false;
    if (sc.st.params.ValidPlayer && !matchSubject(sc, 'ValidPlayer', subject)) return false;
    const lim = sc.st.params.DrawLimit;
    return lim === undefined || ((extra?.drawn as number) ?? 0) >= (parseInt(lim, 10) || 0);
  },
});
// "Counters remain on it as it moves" (Skullbriar): ops.ts finishMove keeps the counters
registerStatic('CountersRemain', { handledParams: ['ValidCard', ...COND], applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); } });
// "Your devotion to each color and each combination of colors is increased by one" (Altar of the Pantheon): values.ts Count$Devotion*
registerStatic('Devotion', { handledParams: ['ValidPlayer', ...COND], amount(sc, subject) { return typeof subject === 'string' && (!sc.st.params.ValidPlayer || matchSubject(sc, 'ValidPlayer', subject)) ? 1 : 0; } });
registerStatic('MinMaxBlocker', { handledParams: ['ValidCard', 'Min', 'Max', ...COND], applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); } });

/** How many creatures may block this attacker: "except by three or more" (Min$ 3), "by more than one" (Max$ 1), "unless all creatures defending player controls block it" (Min$ All). */
export function blockerLimits(g: G, attacker: GameObject, defender: PlayerId): { min: number; max: number } {
  let min = 1, max = Infinity;
  for (const sc of activeStatics(g, 'MinMaxBlocker')) {
    if (!getStatic('MinMaxBlocker')?.applies?.(sc, attacker)) continue;
    const { Min, Max } = sc.st.params;
    if (Min === 'All') min = Math.max(min, g.battlefieldOf(defender).filter((o) => chars(g, o).types.includes('creature')).length);
    else if (Min) min = Math.max(min, parseInt(Min, 10) || 1);
    if (Max) max = Math.min(max, parseInt(Max, 10) || 1);
  }
  return { min, max };
}
registerStatic('AdditionalLandDrop', { handledParams: ['Num', 'Player', ...COND], amount: (sc) => parseInt(sc.st.params.Num ?? '1', 10) || 1 });
registerStatic('DoesntUntap', { handledParams: ['ValidCard', ...COND], applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); } });

// Alternative costs are collected by cast.ts (staticAlternativeCosts); this registration declares the params it understands.
registerStatic('AlternativeCost', { handledParams: ['ValidSA', 'ValidCard', 'ValidPlayer', 'Cost', ...COND] });
registerStatic('CantRegenerate', { handledParams: ['ValidCard', ...COND], applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); } });
registerStatic('CantPreventDamage', { handledParams: ['ValidSource', 'ValidTarget', 'IsCombat', ...COND], applies(sc, subject, extra) { if (sc.st.params.IsCombat === 'True' && !extra?.combat) return false; return !sc.st.params.ValidSource || (!!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidSource', subject)); } });

// "As an additional cost to cast this spell, you may ..." on the card itself: offered by cast.ts while casting (paid.optionalCost)
registerStatic('OptionalCost', {
  handledParams: ['ValidCard', 'ValidSA', 'Activator', 'Cost', 'ReduceColor', 'EffectZone', 'Description'],
  applies() { return false; },
});
// "This creature saddles Mounts and crews Vehicles as though its power were 2 greater" (read by costs.tapPowerOf)
registerStatic('TapPowerValue', {
  handledParams: ['ValidCard', 'ValidSA', 'Value', ...COND],
  applies() { return false; },
});
// "You may exert ~ as it attacks" (Mode$ OptionalAttackCost): offered by combat.ts as attackers are declared
registerStatic('OptionalAttackCost', {
  handledParams: ['ValidCard', 'Cost', 'Trigger', 'Description'],
  applies() { return false; },
});
// "~ can attack as though it didn't have defender" (Mode$ CanAttackDefender)
registerStatic('CanAttackDefender', {
  handledParams: ['ValidCard', 'ValidAttacked', ...COND],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    // "can attack players who attacked you during their last turn" (Weathered Sentinels): asked per defender
    const who = extra?.defender as string | undefined;
    if (who !== undefined && sc.st.params.ValidAttacked && !matchSubject(sc, 'ValidAttacked', who)) return false;
    return matchSubject(sc, 'ValidCard', subject);
  },
});

// "It can't become night." (Angel of Eternal Dawn)
registerStatic('CantChangeDayTime', {
  handledParams: ['NewTime', ...COND],
  applies(sc, _subject, extra) { return (extra?.to as string | undefined)?.toLowerCase() === sc.st.params.NewTime?.toLowerCase(); },
});

// "All damage is dealt as though its source had wither." (Everlasting Torment)
registerStatic('WitherDamage', { handledParams: [...COND], applies: () => true });
// "You may look at an additional two cards each time you surveil." (Enhanced Surveillance)
registerStatic('SurveilNum', {
  handledParams: ['Num', 'ValidPlayer', 'Optional', ...COND],
  amount(sc, subject) {
    const p = sc.st.params;
    if (p.ValidPlayer === 'You' && subject !== sc.controller) return 0;
    return parseInt(p.Num ?? '1', 10) || 0;
  },
});

// "CARDNAME can be attached only to a creature with power 3 or greater", "Enchanted creature can't be enchanted by other Auras",
// "CARDNAME can't be equipped": attach legality (auras via sba.auraLegal, equip/attach effects via effects/attach.ts)
registerStatic('CantAttach', {
  handledParams: ['ValidCard', 'ValidCardToTarget', 'Target', ...COND],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    const to = extra?.to as GameObject | undefined;
    if (!to) return false;
    const key = sc.st.params.ValidCard !== undefined ? 'ValidCard' : 'ValidCardToTarget';
    if (!matchSubject(sc, key, subject)) return false;
    return sc.st.params.Target === undefined || matchesFilter(staticFc(sc), sc.st.params.Target, to);
  },
});

// Krark's Thumb: "If you would flip a coin, instead flip two coins and ignore one."
registerStatic('FlipCoinDoubler', {
  handledParams: ['ValidPlayer', ...COND],
  applies(sc, subject) { return typeof subject === 'string' && !!subject && matchSubject(sc, 'ValidPlayer', subject); },
});
// Oath of Teferi / The Chain Veil: planeswalkers may activate loyalty abilities twice each turn
registerStatic('NumLoyaltyAct', {
  handledParams: ['ValidCard', 'Twice', ...COND],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});
// Thousand-Year Elixir: creatures you control can use {T}/{Q} abilities as though they had haste
registerStatic('ActivateAbilityAsIfHaste', {
  handledParams: ['ValidCard', ...COND],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});

// "You don't lose unspent [green] mana as steps and phases end" (Upwelling, Omnath, Ashling): read by turn.ts emptyPools
registerStatic('UnspentMana', {
  handledParams: ['ValidPlayer', 'ManaType', ...COND],
  applies(sc, subject, extra) {
    if (typeof subject !== 'string') return false;
    if (sc.st.params.ValidPlayer !== undefined && !matchSubject(sc, 'ValidPlayer', subject)) return false;
    const t = sc.st.params.ManaType;
    return t === undefined || t.toLowerCase() === String(extra?.mana ?? '').toLowerCase();
  },
});

// "You draw cards from the bottom of your library rather than the top" (River Song): read by ops.drawCards
registerStatic('DrawFromBottom', { handledParams: ['ValidPlayer', ...COND], applies(sc, subject) { return typeof subject === 'string' && matchSubject(sc, 'ValidPlayer', subject); } });
// read by radiation.ts
registerStatic('GainLifeRadiation', { handledParams: ['ValidPlayer', ...COND], applies(sc, subject) { return typeof subject === 'string' && matchSubject(sc, 'ValidPlayer', subject); } });
