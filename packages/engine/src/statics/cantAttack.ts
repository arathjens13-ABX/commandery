import { registerStatic } from '../registry.js';
import { matchSubject } from './common.js';
import { matchesFilter } from '../filters.js';
import { staticFc } from './common.js';
import type { GameObject } from '../state.js';

registerStatic('CantAttack', {
  handledParams: ['ValidCard', 'Target', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    if (!matchSubject(sc, 'ValidCard', subject)) return false;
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
  handledParams: ['ValidAttacker', 'ValidBlocker', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    // subject = attacker; extra.blocker = candidate blocker
    if (!subject || typeof subject === 'string') return false;
    const blocker = extra?.blocker as GameObject | undefined;
    if (!blocker) return false;
    return matchSubject(sc, 'ValidAttacker', subject) && matchSubject(sc, 'ValidBlocker', blocker);
  },
});
registerStatic('MustAttack', {
  handledParams: ['ValidCreature', 'ValidCard', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) {
    if (!subject || typeof subject === 'string') return false;
    const key = sc.st.params.ValidCreature !== undefined ? 'ValidCreature' : 'ValidCard';
    return matchSubject(sc, key, subject);
  },
});

// "Creatures can't attack you unless their controller pays {2} for each ..." (Propaganda, Ghostly Prison): combat.ts payAttackTaxes
registerStatic('CantAttackUnless', {
  handledParams: ['ValidCard', 'Target', 'Cost', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject, extra) {
    if (!subject || typeof subject === 'string') return false;
    if (!matchSubject(sc, 'ValidCard', subject)) return false;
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
  handledParams: ['Player', 'Origin', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) { return typeof subject === 'string' && matchSubject(sc, 'Player', subject); },
});

// "Untap CARDNAME during each other player's untap step" (turn.ts untapStep)
registerStatic('UntapOtherPlayer', {
  handledParams: ['ValidCard', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  applies(sc, subject) { return !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject); },
});
