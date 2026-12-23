import { registerStatic } from '../registry.js';
import { matchSubject, staticNum } from './common.js';
import type { GameObject } from '../state.js';
import { chars } from '../characteristics.js';
import type { ScriptAbility } from '@commandery/shared';
import { saMatches } from '../triggers/abilityCast.js';


const SPELL_TYPES = ['instant', 'sorcery', 'creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'battle'];
/** "Spell.Instant,Spell.Sorcery" / "Spell.Flashback" / "Spell,Activated.!ManaAbility": does the spell being cast match one alternative?
 *  Properties the cast context cannot tell (Kicked, Bargain, Buyback ...) never match, so the static changes nothing instead of hitting every spell. */
function validSpellOk(spec: string, types: string[], alt: string | undefined): boolean {
  return spec.split(',').some((a) => {
    const [base, ...props] = a.trim().split(/[.+]/);
    if (base !== 'Spell') return false;
    return props.every((pr) => {
      const neg = pr.startsWith('!');
      const w = (neg ? pr.slice(1) : pr).toLowerCase();
      let v: boolean;
      if (SPELL_TYPES.includes(w)) v = types.includes(w);
      else if (w === 'flashback' || w === 'dash' || w === 'blitz') v = alt === w;
      else if (w === 'iscastfacedown') v = alt === 'facedown';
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
    handledParams: ['ValidCard', 'Type', 'Activator', 'Amount', 'Color', 'Cost', 'AffectedZone', 'EffectZone', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'OnlyFirstSpell', 'ValidSpell', 'FoilAmount', 'Relative', 'ForEachShard', 'MinMana', 'ValidTarget'],
    amount(sc, subject, extra) {
      if (!subject || typeof subject === 'string') return 0;
      const o = subject as GameObject;
      const p = sc.st.params;
      const player = extra?.player as string | undefined;
      // ability-cost statics ("Equip abilities you activate cost {1} less", "Activated abilities of creatures cost {2} less")
      // only touch activated abilities; spell-cost statics only touch spells
      const forAbilities = p.Type === 'Ability' || /^Activated\b/.test(p.ValidSpell ?? '');
      const ab = extra?.ability as ScriptAbility | undefined;
      if (ab) {
        if (!forAbilities) return 0;
        if (p.ValidSpell && /^Activated\b/.test(p.ValidSpell) && !saMatches(sc.g, p.ValidSpell, ab, player ?? o.controller, sc.controller)) return 0;
        if (p.ValidTarget) {
          const ts = (extra?.targets as string[] | undefined) ?? [];
          if (!ts.some((id) => { const t = sc.g.obj(id); return matchSubject(sc, 'ValidTarget', t ?? id); })) return 0;
        }
      } else {
        if (forAbilities) return 0;
        if ((p.Type ?? 'Spell') !== 'Spell') return 0;
        if (p.ValidSpell && /^Static\b/.test(p.ValidSpell)) return 0; // plotting etc. is a special action, not a spell
        // ValidSpell on a spell cost static (Instant/Sorcery, Flashback, Dash ...)
        if (p.ValidSpell && !validSpellOk(p.ValidSpell, chars(sc.g, o).types, extra?.alt as string | undefined)) return 0;
        // "the first <type> spell you cast each turn costs less": no earlier matching spell this turn
        if (p.OnlyFirstSpell === 'True' && player) {
          const want = filterTypes(p);
          const prior = (sc.g.s.turnInfo.cast[player] ?? []).filter((c) => !want.length || want.some((w) => c.types.includes(w)));
          if (prior.length) return 0;
        }
        // "costs {1} less during your turn" (PlayerTurn$ You)
        if (p.PlayerTurn && (!player || sc.g.s.activePlayer !== player)) return 0;
        if (p.Phases && !p.Phases.split(',').some((ph) => ({ 'upkeep': 'upkeep', 'draw': 'draw', 'main1': 'main1', 'main2': 'main2', 'end of turn': 'end', 'beginning of combat': 'beginCombat' } as Record<string, string>)[ph.trim().toLowerCase()] === sc.g.s.step)) return 0;
        // "spells that target a Merfolk you control cost {2} more" (Kopala), "costs {2} less if it targets a tapped creature":
        // only once the targets are chosen (601.2c comes before 601.2f); with no targets known (the cast list) there is no change
        if (p.ValidTarget) {
          const ts = extra?.targets as string[] | undefined;
          if (!ts || !ts.some((id) => { const t = sc.g.obj(id); return matchSubject(sc, 'ValidTarget', t ?? id); })) return 0;
        }
      }
      if (p.ValidCard && !matchSubject(sc, 'ValidCard', o)) return 0;
      // who activates / casts: You, Opponent, Player, Player.Opponent, Player.EnchantedBy, You.Active ...
      if (p.Activator !== undefined && p.Activator !== 'Player' && p.Activator !== 'True') {
        if (!player) return 0;
        const act = p.Activator;
        if (act === 'You') { if (player !== sc.controller) return 0; }
        else if (act === 'Opponent') { if (player === sc.controller) return 0; }
        else if (!matchSubject(sc, 'Activator', player)) return 0;
      }
      if (p.Color) return 0; // colour-specific reductions are not modelled (generic only) -> treated as no change
      // "for each of the chosen colors it is" (Seal of the Guildpact): the spell being cast is the OriginalHost
      if (p.Amount && /^Count\$HasNumChosenColors\.OriginalHost$/.test(sc.svars?.[p.Amount] ?? '')) {
        const ch = sc.source?.chosen.colors ?? (sc.source?.chosen.color ? [sc.source.chosen.color] : []);
        const cols = chars(sc.g, o).colors;
        return ch.filter((c) => cols.includes(c)).length;
      }
      // a coloured increase ("Green spells you cast cost {G} more": Jade Leech): handed to the caller as mana text, no generic change
      if (p.Amount === undefined && p.Cost && !/^\d+$/.test(p.Cost.trim()) && /^[WUBRGCXP/\d]+$/.test(p.Cost.trim())) {
          if (mode === 'RaiseCost') (extra?.collect as string[] | undefined)?.push(p.Cost.trim());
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
