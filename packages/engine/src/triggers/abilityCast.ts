import { matchesFilter } from '../filters.js';
import { trigFc } from './common.js';
import type { ScriptAbility } from '@commandery/shared';
import { registerTrigger } from '../registry.js';
import { validCard, validPlayer } from './common.js';
import { parseCosts } from '../costs.js';
import type { G } from '../core.js';
import type { StackItem } from '../state.js';

/** ValidSA$ for an activated ability */
export function saMatches(g: G, spec: string, ab: ScriptAbility, abCtrl: string, viewer: string, manaSpent = 0, paid?: { sacrificed?: boolean; countersRemoved?: number; kinds?: Record<string, number> }): boolean {
  const isMana = (ab.api === 'Mana' || ab.api === 'ManaReflected') && !ab.params.ValidTgts;
  return spec.split(',').some((alt) => {
    const [base, ...props] = alt.trim().split(/[.+]/);
    if (base !== 'Activated' && base !== 'SpellAbility' && base !== 'Ability') return false;
    for (const raw of props) {
      const neg = raw.startsWith('!');
      const pr = neg ? raw.slice(1) : raw;
      let v: boolean;
      const pc = () => parseCosts(ab.params.Cost);
      switch (pr) {
        case 'ManaAbility': v = isMana; break;
        case 'Loyalty': v = pc().parts.some((x) => (x.t === 'subCounter' || x.t === 'addCounter') && x.counter === 'LOYALTY'); break;
        case 'hasTapCost': v = pc().tap; break;
        case 'Ninjutsu': v = ab.params.Ninjutsu === 'True'; break;
        case 'Exhaust': v = ab.params.Exhaust === 'True'; break;
        case 'PowerUp': v = ab.params.PowerUp === 'True'; break;
        case 'Equip': v = ab.params.Equip === 'True'; break;
        case 'Cycling': v = ab.params.Cycling === 'True'; break;
        case 'Crew': v = ab.params.Crew === 'True'; break;
        case 'Outlast': case 'Embalm': case 'Eternalize': v = ab.params.OfKeyword === pr; break;
        case 'Boast': v = ab.params.Boast === 'True'; break;
        // Ashnod the Uncaring
        case 'ManaFromTreasure': v = (paid?.kinds?.Treasure ?? 0) > 0; break;
        case 'SacrificedToPay': v = !!paid?.sacrificed; break;
        case 'YouCtrl': v = abCtrl === viewer; break;
        case 'OppCtrl': v = g.opponents(viewer).includes(abCtrl); break;
        default: {
          // Way of the Mind Sculptor
          const rm = /^CountersRemovedToPayGE(\d+)$/.exec(pr);
          if (rm) { v = (paid?.countersRemoved ?? 0) >= +rm[1]; break; }
          const m = /^ManaSpent ?(GE|LE|EQ)(\d+)$/.exec(pr);
          if (!m) return false;
          v = m[1] === 'GE' ? manaSpent >= +m[2] : m[1] === 'LE' ? manaSpent <= +m[2] : manaSpent === +m[2];
        }
      }
      if (v === neg) return false;
    }
    return true;
  });
}
export function validSA(g: G, spec: string, item: StackItem, controller: string): boolean {
  const scr = item.scratch as { sacrificed?: unknown[]; costCountersRemoved?: number } | undefined;
  const sac = scr?.sacrificed;
  return saMatches(g, spec, item.ability, item.controller, controller, item.manaSpent?.total ?? 0, { sacrificed: Array.isArray(sac) && sac.length > 0, countersRemoved: scr?.costCountersRemoved, kinds: item.manaSpent?.kinds });
}

registerTrigger('AbilityCast', {
  handledParams: ['ValidCard', 'ValidActivatingPlayer', 'ValidSA', 'ActivationLimit'],
  events: ['AbilityCast', 'TapsForMana'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (p.ValidCard && !validCard(tc, ev)) return false;
    if (!validPlayer(tc, ev, 'ValidActivatingPlayer', ev.player)) return false;
    // Avalanche of Sector 7
    if (ev.type === 'TapsForMana') return p.ValidSA === 'Activated.OppCtrl' && ev.player !== tc.controller;
    if (p.ValidSA) {
      const id = (ev.extra as { stackId?: string } | undefined)?.stackId;
      const item = id ? tc.g.s.stack.find((i) => i.id === id) : undefined;
      if (!item || !validSA(tc.g, p.ValidSA.replace(/ManaSpent (GE|LE|EQ)/g, 'ManaSpent$1'), item, tc.controller)) return false;
    }
    return true;
  },
});

// Strict Proctor, Aboleth Spawn, Firebender Ascension, Historian's Boon
registerTrigger('AbilityTriggered', {
  handledParams: ['ValidMode', 'ValidSource', 'ValidDestination', 'TriggeredOwnAbility', 'ValidSpellAbility'],
  events: ['AbilityTriggered'],
  matches(tc, ev) {
    const p = tc.trig.params;
    const x = ev.extra ?? {};
    if (p.ValidMode && !p.ValidMode.split(',').includes(String(x.mode))) return false;
    if (p.ValidDestination && ev.to !== p.ValidDestination.toLowerCase()) return false;
    if (p.TriggeredOwnAbility === 'True' && x.causeCard !== ev.card) return false;
    if (p.ValidSpellAbility === 'Triggered.LastChapter' && !x.lastChapter) return false;
    if (p.ValidSource) {
      const o = ev.card ? tc.g.obj(ev.card) : undefined;
      if (!o || !matchesFilter(trigFc(tc, ev), p.ValidSource, o)) return false;
    }
    return true;
  },
});
