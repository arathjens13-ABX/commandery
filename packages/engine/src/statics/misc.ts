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
// 601.3e
export const FLASH_IF_READ = ['Spell.XCostLE3', 'Spell.Teamwork', 'Spell.IsTargeting Valid Card.IsCommander', 'Spell.IsTargeting Valid Permanent.YouCtrl'];
// Fblthp, Lost on the Range
registerStatic('PlotZone', {
  handledParams: ['ValidCard', 'Description'],
  applies(sc, subject) {
    return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject);
  },
});
registerStatic('CastWithFlash', {
  handledParams: ['ValidCard', 'ValidSpell', 'ValidSA', 'Caster', 'Activator', 'Phases', 'PlayerTurn', ...COND],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    // Final-Word Phantom
    const phases = sc.st.params.Phases;
    if (!stepMatches(phases, sc.g.s.step)) return false;
    if (sc.st.params.PlayerTurn === 'Opponent' && !sc.g.opponents(sc.controller).includes(sc.g.s.activePlayer)) return false;
    const player = extra?.player as string | undefined;
    const who = sc.st.params.Caster ?? sc.st.params.Activator;
    if (who && player && !matchesFilter(staticFc(sc), who, player)) return false;
    // Leonin Shikari
    const ab = extra?.ability as ScriptAbility | undefined;
    const sa = sc.st.params.ValidSA;
    if (sa?.startsWith('Activated')) {
      if (!ab) return false;
      const fits = sa === 'Activated.Equip' ? ab.params.Equip === 'True' : sa === 'Activated.Loyalty' && /LOYALTY/.test(ab.params.Cost ?? '');
      return fits && matchSubject(sc, 'ValidCard', subject);
    }
    if (ab) return false;
    if (sa === 'Spell.Hero' && !chars(sc.g, subject).subtypes.includes('Hero')) return false;
    // CR 601.3e: Silver Scrutiny, Timely Ward
    if (sa && FLASH_IF.test(sa) && extra?.conditional !== sa) return false;
    const key = sc.st.params.ValidCard !== undefined ? 'ValidCard' : 'ValidSpell';
    return matchSubject(sc, key, subject);
  },
});
registerStatic('CantBeCast', {
  handledParams: ['ValidCard', 'Origin', 'Caster', 'NonCasterTurn', 'Activator', 'NumLimitEachTurn', 'Phases', 'OnlySorcerySpeed', 'cmcGT', ...COND],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    // Grafdigger's Cage, Experimental Frenzy
    if (sc.st.params.Origin) {
      const o = typeof subject === 'object' ? subject : sc.g.obj(subject as never);
      if (o && !sc.st.params.Origin.split(',').some((z) => z.trim().toLowerCase() === o.zone)) return false;
    }
    // Basandra, Battle Seraph
    if (!stepMatches(sc.st.params.Phases, sc.g.s.step)) return false;
    const player = extra?.player as string | undefined;
    if (sc.st.params.Caster && player && !matchesFilter(staticFc(sc), sc.st.params.Caster, player)) return false;
    if (sc.st.params.OnlySorcerySpeed === 'True' && player && sorceryTiming(sc.g, player as never)) return false;
    if (sc.st.params.cmcGT === 'Land' && player && !(chars(sc.g, subject).cmc > sc.g.battlefieldOf(player as never).filter((o) => chars(sc.g, o).types.includes('land')).length)) return false;
    // Rule of Law
    if (sc.st.params.NumLimitEachTurn !== undefined) {
      if (!player) return false;
      if ((sc.g.s.turnInfo.cast[player] ?? []).length < (parseInt(sc.st.params.NumLimitEachTurn, 10) || 0)) return false;
    }
    // Drannith Magistrate: as if it were cast from where it is
    if (sc.st.params.ValidCard?.includes('wasCast') && subject.zone !== 'stack') subject = { ...subject, zone: 'stack', controller: (player ?? subject.owner) as never, cast: { ...subject.cast, from: subject.zone } as never };
    return matchSubject(sc, 'ValidCard', subject);
  },
});
// Angel of Jubilation, Yasharn, Implacable Earth, Karn's Sylex
registerStatic('CantPayLife', {
  handledParams: ['ValidPlayer', 'ValidCause', 'ForCost', ...COND],
  applies(sc, subject, extra) {
    if (typeof subject !== 'string') return false;
    if (extra?.manaAbility && sc.st.params.ValidCause?.includes('!ManaAbility')) return false;
    return matchSubject(sc, 'ValidPlayer', subject);
  },
});
// Ancient Adamantoise
registerStatic('NoCleanupDamage', {
  handledParams: ['ValidCard', ...COND],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});
// Airtight Alibi
registerStatic('CantBeSuspected', {
  handledParams: ['ValidCard', ...COND],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});
registerStatic('MustTarget', {
  handledParams: ['ValidSA', 'ValidTarget', 'ValidZone', ...COND],
  // Flagbearers
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string' || subject.zone !== 'battlefield') return false;
    const player = extra?.player as string | undefined;
    if (!player || !sc.g.opponents(sc.controller).includes(player)) return false;
    return matchSubject(sc, 'ValidTarget', subject);
  },
});
// Birgi, God of Storytelling, Elvish Refueler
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
// Myr Superion, Hogaak, Arisen Necropolis
registerStatic('ManaRestriction', {
  handledParams: ['ValidSource', 'InvertValidSource', ...COND],
  applies(sc, subject, extra) {
    const src = extra?.source as GameObject | undefined;
    if (!subject || typeof subject === 'string' || subject.id !== sc.source.id || !src) return false;
    if (sc.st.params.InvertValidSource === 'True') return true;
    const types = sc.st.params.ValidSource.replace(/\+inZoneBattlefield/g, '');
    return !matchesFilter(staticFc(sc), types, src);
  },
});
/** Ashes of the Abhorrent */
const inAffectedZone = (spec: string | undefined, zone: string) => !spec || spec.split(',').some((z) => z.trim().toLowerCase() === zone);
registerStatic('CantBeActivated', {
  handledParams: ['ValidCard', 'ValidSA', 'Activator', 'Phases', 'AffectedZone', ...COND],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    if (!inAffectedZone(sc.st.params.AffectedZone, subject.zone)) return false;
    if (!stepMatches(sc.st.params.Phases, sc.g.s.step)) return false;
    const player = extra?.player as string | undefined;
    if (sc.st.params.Activator && player && !matchesFilter(staticFc(sc), sc.st.params.Activator, player)) return false;
    // Pithing Needle, Sorcerous Spyglass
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
    const own = typeof subject === 'string' ? 'ValidPlayer' : 'ValidCard';
    const key = p[own] !== undefined ? own : p.ValidTarget !== undefined ? 'ValidTarget' : undefined;
    // Wall of Shadows
    if (p.SourceCanOnlyTarget) return false;
    // Ground Seal
    if (!key && !(p.AffectedZone && typeof subject !== 'string')) return false;
    if (typeof subject !== 'string' && !inAffectedZone(p.AffectedZone, subject.zone)) return false;
    if (key && !matchSubject(sc, key, subject)) return false;
    if (p.Activator && ctrl && !matchesFilter(staticFc(sc), p.Activator, ctrl)) return false;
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
// Detection Tower, Autumn Willow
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
// Teferi's Protection, Platinum Emperion
for (const mode of ['CantChangeLife', 'CantLoseLife']) registerStatic(mode, { handledParams: ['ValidPlayer', ...COND], applies(sc, subject) { return typeof subject === 'string' && matchSubject(sc, 'ValidPlayer', subject); } });
// Maralen of the Mornsong, Narset, Parter of Veils
registerStatic('CantDraw', {
  handledParams: ['ValidPlayer', 'DrawLimit', ...COND],
  applies(sc, subject, extra) {
    if (typeof subject !== 'string') return false;
    if (sc.st.params.ValidPlayer && !matchSubject(sc, 'ValidPlayer', subject)) return false;
    const lim = sc.st.params.DrawLimit;
    return lim === undefined || ((extra?.drawn as number) ?? 0) >= (parseInt(lim, 10) || 0);
  },
});
// Skullbriar, the Walking Grave
registerStatic('CountersRemain', { handledParams: ['ValidCard', ...COND], applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); } });
// Altar of the Pantheon
registerStatic('Devotion', { handledParams: ['ValidPlayer', ...COND], amount(sc, subject) { return typeof subject === 'string' && (!sc.st.params.ValidPlayer || matchSubject(sc, 'ValidPlayer', subject)) ? 1 : 0; } });
registerStatic('MinMaxBlocker', { handledParams: ['ValidCard', 'Min', 'Max', ...COND], applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); } });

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

registerStatic('AlternativeCost', { handledParams: ['XAlternative', 'ValidSA', 'ValidCard', 'ValidPlayer', 'Cost', ...COND] });
registerStatic('CantRegenerate', { handledParams: ['ValidCard', ...COND], applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); } });
registerStatic('CantPreventDamage', { handledParams: ['ValidSource', 'ValidTarget', 'IsCombat', ...COND], applies(sc, subject, extra) { if (sc.st.params.IsCombat === 'True' && !extra?.combat) return false; return !sc.st.params.ValidSource || (!!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidSource', subject)); } });

registerStatic('OptionalCost', {
  handledParams: ['ValidCard', 'ValidSA', 'Activator', 'Cost', 'ReduceColor', 'EffectZone', 'Description'],
  applies() { return false; },
});
registerStatic('TapPowerValue', {
  handledParams: ['ValidCard', 'ValidSA', 'Value', ...COND],
  applies() { return false; },
});
registerStatic('OptionalAttackCost', {
  handledParams: ['ValidCard', 'Cost', 'Trigger', 'Description'],
  applies() { return false; },
});
registerStatic('CanAttackDefender', {
  handledParams: ['ValidCard', 'ValidAttacked', ...COND],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    // Weathered Sentinels
    const who = extra?.defender as string | undefined;
    if (who !== undefined && sc.st.params.ValidAttacked && !matchSubject(sc, 'ValidAttacked', who)) return false;
    return matchSubject(sc, 'ValidCard', subject);
  },
});

// Angel of Eternal Dawn
registerStatic('CantChangeDayTime', {
  handledParams: ['NewTime', ...COND],
  applies(sc, _subject, extra) { return (extra?.to as string | undefined)?.toLowerCase() === sc.st.params.NewTime?.toLowerCase(); },
});

// Everlasting Torment
registerStatic('WitherDamage', { handledParams: [...COND], applies: () => true });
// Enhanced Surveillance
registerStatic('SurveilNum', {
  handledParams: ['Num', 'ValidPlayer', 'Optional', ...COND],
  amount(sc, subject) {
    const p = sc.st.params;
    if (p.ValidPlayer === 'You' && subject !== sc.controller) return 0;
    return parseInt(p.Num ?? '1', 10) || 0;
  },
});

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

// Krark's Thumb
registerStatic('FlipCoinDoubler', {
  handledParams: ['ValidPlayer', ...COND],
  applies(sc, subject) { return typeof subject === 'string' && !!subject && matchSubject(sc, 'ValidPlayer', subject); },
});
// Oath of Teferi, The Chain Veil
registerStatic('NumLoyaltyAct', {
  handledParams: ['ValidCard', 'Twice', 'Additional', ...COND],
  applies(sc, subject) { return !sc.st.params.Additional && !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
  amount(sc, subject) { return subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject) ? Number(sc.st.params.Additional ?? 0) : 0; },
});
// Thousand-Year Elixir
registerStatic('ActivateAbilityAsIfHaste', {
  handledParams: ['ValidCard', ...COND],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});

// Upwelling
registerStatic('UnspentMana', {
  handledParams: ['ValidPlayer', 'ManaType', ...COND],
  applies(sc, subject, extra) {
    if (typeof subject !== 'string') return false;
    if (sc.st.params.ValidPlayer !== undefined && !matchSubject(sc, 'ValidPlayer', subject)) return false;
    const t = sc.st.params.ManaType;
    return t === undefined || t.toLowerCase() === String(extra?.mana ?? '').toLowerCase();
  },
});

// River Song
registerStatic('DrawFromBottom', { handledParams: ['ValidPlayer', ...COND], applies(sc, subject) { return typeof subject === 'string' && matchSubject(sc, 'ValidPlayer', subject); } });
// read by radiation.ts
registerStatic('GainLifeRadiation', { handledParams: ['ValidPlayer', ...COND], applies(sc, subject) { return typeof subject === 'string' && matchSubject(sc, 'ValidPlayer', subject); } });
