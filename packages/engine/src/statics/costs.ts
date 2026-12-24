import { stepMatches } from '../phases.js';
import { registerStatic } from '../registry.js';
import { matchSubject, staticNum, staticFc } from './common.js';
import { matchesFilter } from '../filters.js';
import type { GameObject } from '../state.js';
import { chars } from '../characteristics.js';
import type { ScriptAbility } from '@commandery/shared';
import { saMatches } from '../triggers/abilityCast.js';


/** One coloured (or numbered) part of a cost reduction; without keepGeneric an absent colour comes off the generic mana (118.7c). */
export interface CostStrike { sym: string; keepGeneric: boolean }

const SPELL_TYPES = ['instant', 'sorcery', 'creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'battle'];
/** "Spell.Instant,Spell.Sorcery" / "Spell.Flashback" / "Spell,Activated.!ManaAbility": does the spell being cast match one alternative?
 *  Properties the cast context cannot tell (Kicked, Bargain, Buyback ...) never match, so the static changes nothing instead of hitting every spell. */
function validSpellOk(spec: string, types: string[], alt: string | undefined, bargaining = false): boolean {
  return spec.split(',').some((a) => {
    const [base, ...props] = a.trim().split(/[.+]/);
    if (base !== 'Spell') return false;
    return props.every((pr) => {
      const neg = pr.startsWith('!');
      const w = (neg ? pr.slice(1) : pr).toLowerCase();
      let v: boolean;
      if (SPELL_TYPES.includes(w)) v = types.includes(w);
      else if (w === 'flashback' || w === 'dash' || w === 'blitz' || w === 'buyback') v = alt === w;
      else if (w === 'iscastfacedown') v = alt === 'facedown';
      else if (w === 'bargain') v = bargaining;
      else return false;
      return v !== neg;
    });
  });
}
/** The card types a spell filter names (ValidSpell / ValidCard), for "the first <type> spell you cast each turn". */
function filterTypes(p: Record<string, string>): string[] {
  const spec = p.ValidSpell ?? p.ValidCard ?? '';
  const out: string[] = [];
  for (const a of spec.split(',')) for (const w of a.split(/[.+]/)) if (SPELL_TYPES.includes(w.toLowerCase())) out.push(w.toLowerCase());
  return out;
}

function costStatic(mode: 'ReduceCost' | 'RaiseCost') {
  registerStatic(mode, {
    handledParams: ['ValidCard', 'Type', 'Activator', 'Amount', 'Color', 'Cost', 'IgnoreGeneric', 'AffectedZone', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'OnlyFirstSpell', 'ValidSpell', 'FoilAmount', 'Relative', 'ForEachShard', 'MinMana', 'ValidTarget', 'Phases', 'PlayerTurn', 'Affected', 'UnlessValidTarget', 'FirstForetell'],
    amount(sc, subject, extra) {
      if (!subject || typeof subject === 'string') return 0;
      const o = subject as GameObject;
      const p = sc.st.params;
      const player = extra?.player as string | undefined;
      // ability-cost statics ("Equip abilities you activate cost {1} less", "Activated abilities of creatures cost {2} less")
      // only touch activated abilities; spell-cost statics only touch spells
      const forAbilities = p.Type === 'Ability' || /^Activated\b/.test(p.ValidSpell ?? '');
      const ab = extra?.ability as ScriptAbility | undefined;
      if (ab && p.ValidSpell === 'Static.Plotting') {
        if (ab.api !== 'KWPlot') return 0; // "plotting cards from your hand costs {2} less" (Doc Aurlock)
      } else if (ab && p.ValidSpell === 'Static.Foretelling') {
        if (ab.params.Foretold !== 'True') return 0; // Cosmos Charger
      } else if (ab && p.ValidSpell === 'Static.Unlock') {
        if (ab.api !== 'UnlockDoor') return 0; // "unlock costs you pay cost {1} less" (Inquisitive Glimmer)
      } else if (p.ValidSpell === 'Static.MorphUp') {
        if (!extra?.morphUp) return 0; // "all morph costs cost {2} more" (Exiled Doomsayer): turning face up, not casting
      } else if (ab) {
        // "the first card you foretell each turn costs {0} to foretell" (Ranar)
        const foretelling = p.Type === 'Foretell' && ab.params.Foretold === 'True';
        if (p.FirstForetell === 'True' && sc.g.s.turnInfo.tally?.[`foretell:${player}`]) return 0;
        if (!forAbilities && !foretelling) return 0;
        if (p.ValidSpell && /^Activated\b/.test(p.ValidSpell) && !saMatches(sc.g, p.ValidSpell, ab, player ?? o.controller, sc.controller)) return 0;
        if (p.ValidTarget) {
          const ts = (extra?.targets as string[] | undefined) ?? [];
          if (!ts.some((id) => { const t = sc.g.obj(id); return matchSubject(sc, 'ValidTarget', t ?? id); })) return 0;
        }
      } else {
        if (forAbilities || extra?.morphUp) return 0;
        if ((p.Type ?? 'Spell') !== 'Spell') return 0;
        if (p.ValidSpell && /^Static\b/.test(p.ValidSpell)) return 0; // plotting etc. is a special action, not a spell
        // ValidSpell on a spell cost static (Instant/Sorcery, Flashback, Dash ...)
        if (p.ValidSpell && !validSpellOk(p.ValidSpell, chars(sc.g, o).types, extra?.alt as string | undefined, !!o.special?.bargaining)) return 0;
        // "the first <type> spell you cast each turn costs less": no earlier matching spell this turn
        if (p.OnlyFirstSpell === 'True' && player) {
          const want = filterTypes(p);
          const prior = (sc.g.s.turnInfo.cast[player] ?? []).filter((c) => !want.length || want.some((w) => c.types.includes(w)));
          if (prior.length) return 0;
        }
        // "costs {1} less during your turn" (PlayerTurn$ You)
        if (p.PlayerTurn && (!player || sc.g.s.activePlayer !== player)) return 0;
        if (!stepMatches(p.Phases, sc.g.s.step)) return 0;
        // "spells that target a Merfolk you control cost {2} more" (Kopala), "costs {2} less if it targets a tapped creature":
        // only once the targets are chosen (601.2c comes before 601.2f); with no targets known (the cast list) there is no change
        if (p.ValidTarget) {
          const ts = extra?.targets as string[] | undefined;
          // UnlessValidTarget$ turns it round: "costs {8} more unless it targets a creature you control" (Mavinda)
          if (!ts || ts.some((id) => { const t = sc.g.obj(id); return matchSubject(sc, 'ValidTarget', t ?? id); }) === (p.UnlessValidTarget === 'True')) return 0;
        }
      }
      if (p.ValidCard && !matchSubject(sc, 'ValidCard', o)) return 0;
      // a few name the card with Affected$ instead (Hurkyl's Final Meditation: it made every spell cost more)
      if (p.Affected && !matchSubject(sc, 'Affected', o)) return 0;
      // who activates / casts: You, Opponent, Player, Player.Opponent, Player.EnchantedBy, You.Active ...
      if (p.Activator !== undefined && p.Activator !== 'Player' && p.Activator !== 'True') {
        if (!player) return 0;
        const act = p.Activator;
        if (act === 'You') { if (player !== sc.controller) return 0; }
        else if (act === 'Opponent') { if (player === sc.controller) return 0; }
        else if (!matchSubject(sc, 'Activator', player)) return 0;
      }
      // "cost {W}{B} less" (Edgewalker, Morophon, Eye of Ugin's cousins): handed to the caller as symbols to strike out
      if (p.Color) {
        if (mode !== 'ReduceCost' || ab) return 0;
        const n = p.Amount !== undefined ? staticNum(sc, 'Amount', 1) : 1;
        const symbols = p.Color.trim().split(/\s+/);
        const out = extra?.strike as CostStrike[] | undefined;
        for (let i = 0; i < n; i++) for (const sym of symbols) out?.push({ sym, keepGeneric: p.IgnoreGeneric === 'True' });
        return 0;
      }
      // "for each of the chosen colors it is" (Seal of the Guildpact): the spell being cast is the OriginalHost
      if (p.Amount && /^Count\$HasNumChosenColors\.OriginalHost$/.test(sc.svars?.[p.Amount] ?? '')) {
        const ch = sc.source?.chosen.colors ?? (sc.source?.chosen.color ? [sc.source.chosen.color] : []);
        const cols = chars(sc.g, o).colors;
        return ch.filter((c) => cols.includes(c)).length;
      }
      // "costs {1} less for each creature it targets" (Battlefield Thaumaturge): counted from the chosen targets
      const perTarget = p.Amount ? /^TargetedObjects(?:Distinct)?\$Valid (.+)$/.exec(sc.svars?.[p.Amount] ?? '') : null;
      if (perTarget) return new Set(((extra?.targets as string[] | undefined) ?? []).filter((id) => { const t = sc.g.obj(id); return !!t && matchesFilter(staticFc(sc), perTarget[1], t); })).size;
      // "for each card type they share with cards exiled with this" (Cemetery Prowler): counted for the spell being cast
      if (p.Amount && /^Count\$TypesSharedWith /.test(sc.svars?.[p.Amount] ?? '')) {
        const held = new Set((sc.source?.linked ?? []).map((id) => sc.g.obj(id)).filter((x) => x?.zone === 'exile').flatMap((x) => chars(sc.g, x!).types));
        return chars(sc.g, o).types.filter((t) => held.has(t)).length;
      }
      // an increase that isn't generic mana: coloured ("Green spells you cast cost {G} more": Jade Leech) or an additional cost
      // ("behold a Goblin and exile it", "costs an additional 3 life"): handed to the caller as cost text, no generic change
      if (p.Cost && (p.Amount === undefined || p.ForEachShard) && !/^\d+$/.test(p.Cost.trim())) {
        if (mode === 'RaiseCost' && !ab) {
          let times = 1;
          // "... for each black mana symbol in their mana costs" (Drought)
          if (p.ForEachShard) times = (sc.g.def(o)?.faces[0]?.manaCost ?? '').split(({ White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' } as Record<string, string>)[p.ForEachShard] ?? '?').length - 1;
          for (let i = 0; i < times; i++) (extra?.collect as string[] | undefined)?.push(p.Cost.trim());
        }
        return 0;
      }
      let amt = p.Amount !== undefined ? staticNum(sc, 'Amount', 1) : p.Cost ? parseInt(p.Cost, 10) || 0 : 1;
      // "This effect can't reduce the mana in that cost to less than one mana"
      if (p.MinMana && typeof extra?.manaCount === 'number') amt = Math.min(amt, Math.max(0, (extra.manaCount as number) - (parseInt(p.MinMana, 10) || 0)));
      return amt;
    },
  });
}
costStatic('ReduceCost');
costStatic('RaiseCost');
// Trinisphere: read by cast.ts setCostFloor
registerStatic('SetCost', { handledParams: ['ValidCard', 'Type', 'Amount', 'RaiseTo', 'IsPresent', 'PresentCompare', 'PresentZone', 'Condition', 'CheckSVar', 'SVarCompare', 'EffectZone', 'Description'], applies() { return false; } });
