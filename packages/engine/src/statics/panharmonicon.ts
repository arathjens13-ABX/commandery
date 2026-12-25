// Panharmonicon (603.2d): "If a [permanent entering / creature dying / attack ...] causes a triggered ability of a permanent you control to
// trigger, that ability triggers an additional time." `ValidMode` lists the trigger modes affected; `ValidCard` is the permanent whose
// trigger is doubled, `ValidCause` the object that caused the event. The Room/Dungeon variant (ValidMode RoomEntered) is not modelled.
import { registerStatic } from '../registry.js';
import { matchesFilter } from '../filters.js';
import { staticFc } from './common.js';
import type { GameEvent, GameObject } from '../state.js';
import { zoneMatch } from '../triggers/common.js';

const MODE_EVENTS: Record<string, string[]> = {
  ChangesZone: ['ChangesZone'], ChangesZoneAll: ['ChangesZone'], Attacks: ['Attacks'], AttackersDeclared: ['AttackersDeclared'], AttackersDeclaredOneTarget: ['AttackersDeclared'],
  SpellCast: ['SpellCast'], SpellCopy: ['SpellCast'], SpellCastOrCopy: ['SpellCast'], TurnFaceUp: ['TurnFaceUp'],
  DamageDone: ['DamageDone'], DamageDoneOnce: ['DamageDone'], DamageDealtOnce: ['DamageDone'], DamageAll: ['DamageDone'],
  LifeGained: ['LifeGained'],
};

registerStatic('Panharmonicon', {
  handledParams: ['ValidMode', 'ValidCard', 'ValidCause', 'Origin', 'Destination', 'Secondary', 'ValidActivator', 'ValidTurned', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'CombatDamage', 'ValidSource', 'ValidTarget', 'ValidPlayer', 'ValidZone'],
  amount(sc, subject, extra) {
    const ev = extra?.event as GameEvent | undefined;
    if (!ev || !subject || typeof subject === 'string') return 0;
    const p = sc.st.params;
    // no ValidMode: any triggered ability of the matching permanent (Roaming Throne, Annie Joins Up)
    const modes = (p.ValidMode ?? '').split(',').map((m) => m.trim()).filter(Boolean);
    if (modes.length && !modes.some((m) => MODE_EVENTS[m]?.includes(ev.type))) return 0;
    // a "whenever" that only watches the game state would double itself for ever
    if (!modes.length && (extra?.trigger as { api?: string } | undefined)?.api === 'Always') return 0;
    const zone = (subject as GameObject).zone;
    if (p.ValidZone ? !zoneMatch(p.ValidZone, zone) : !modes.length && zone !== 'battlefield') return 0;
    const fc = staticFc(sc);
    if (p.ValidCard && !matchesFilter(fc, p.ValidCard, subject as GameObject)) return 0;
    // "a creature you control dealing combat damage to a player causes ..." (Felix Five-Boots)
    if (ev.type === 'DamageDone') {
      if (p.CombatDamage === 'True' && !ev.isCombat) return 0;
      const src = ev.source ? sc.g.obj(ev.source) ?? ev.sourceLki?.obj : undefined;
      if (p.ValidSource && !(src && matchesFilter(fc, p.ValidSource, src))) return 0;
      if (p.ValidTarget && !(ev.target && matchesFilter(fc, p.ValidTarget, ev.target.kind === 'player' ? ev.target.id : sc.g.obj(ev.target.id) as GameObject))) return 0;
    }
    if (ev.type === 'ChangesZone') {
      if (p.Origin && !zoneMatch(p.Origin, ev.from)) return 0;
      if (p.Destination && !zoneMatch(p.Destination, ev.to)) return 0;
    }
    if (p.ValidCause) {
      const cause = ev.card ? sc.g.obj(ev.card) ?? ev.cardLki?.obj : ev.cardLki?.obj;
      const o = cause ?? (ev.attackers?.[0] ? sc.g.obj(ev.attackers[0]) : undefined);
      if (!o || !matchesFilter(fc, p.ValidCause, o)) return 0;
    }
    if (p.ValidPlayer && !(ev.player && matchesFilter(fc, p.ValidPlayer, ev.player))) return 0;
    if (p.ValidActivator && ev.player && !matchesFilter(fc, p.ValidActivator, ev.player)) return 0;
    return 1;
  },
});

// Torpor Orb / Hushwing Gryff / Hushbringer (603.2e-ish): "Creatures entering [or dying] don't cause abilities to trigger."
registerStatic('DisableTriggers', {
  handledParams: ['ValidTrigger', 'ValidMode', 'ValidCard', 'ValidCause', 'Origin', 'Destination', 'Secondary', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone'],
  amount(sc, subject, extra) {
    const ev = extra?.event as GameEvent | undefined;
    const trig = extra?.trigger as { api: string; params?: Record<string, string> } | undefined;
    if (!ev || !trig || !subject || typeof subject === 'string') return 0;
    const p = sc.st.params;
    // "Ward abilities of those creatures don't trigger" (Nowhere to Run)
    if (p.ValidTrigger) return p.ValidTrigger === 'Triggered.Ward' && trig.params?.Execute === 'KWWard' && !!p.ValidCard && matchesFilter(staticFc(sc), p.ValidCard, subject as GameObject) ? 1 : 0;
    const modes = (p.ValidMode ?? '').split(',').map((m) => m.trim());
    if (!modes.includes(trig.api) || ev.type !== 'ChangesZone') return 0;
    if (p.Origin && !zoneMatch(p.Origin, ev.from)) return 0;
    if (p.Destination && !zoneMatch(p.Destination, ev.to)) return 0;
    const fc = staticFc(sc);
    if (p.ValidCard && !matchesFilter(fc, p.ValidCard, subject as GameObject)) return 0;
    if (p.ValidCause) {
      const o = (ev.card ? sc.g.obj(ev.card) : undefined) ?? ev.cardLki?.obj;
      const isType = (t: string) => (ev.cardLki?.chars.types ?? []).includes(t.toLowerCase());
      // a dying creature is matched by what it was on the battlefield
      const ok = !!o && (matchesFilter(fc, p.ValidCause, o) || (ev.from === 'battlefield' && p.ValidCause.split(',').some((x) => /^[A-Z][a-z]+$/.test(x.trim()) && isType(x.trim()))));
      if (!ok) return 0;
    }
    return 1;
  },
});
