// The type a player picked for a card ("As this enters, choose a creature type"): written down here, and read back for the table.
import type { PlayerId, ScriptAbility } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';
import { chars } from './characteristics.js';

export interface TypeChoice {
  /** the second of two types (Illusionary Terrain) */
  second?: boolean;
  secret?: boolean;
  /** goes on the card's list of noted types as well (Long List of the Ents) */
  note?: boolean;
}

/** `who` picked `type` for `o`: remembered on the card and announced to the table, unless it was picked in secret. */
export function pickType(g: G, o: GameObject | undefined, who: PlayerId, type: string, how: TypeChoice = {}): void {
  if (o) {
    if (how.note) o.chosen.noted = [...(o.chosen.noted ?? []), type];
    if (how.second) o.chosen.type2 = type;
    else {
      o.chosen.type = type;
      const sp = (o.special ??= {});
      if (how.secret) { sp.secretChoice = true; sp.secretBy = who; } else delete sp.secretChoice;
    }
    o.chosen.typeTurn = g.s.turn;
  }
  if (how.secret) g.log(`${g.pn(who)} secretly chooses a type.`);
  else announceType(g, o, who, type, 'chooses');
  g.touch();
}

export function announceType(g: G, o: GameObject | undefined, who: PlayerId, type: string, verb: 'chooses' | 'notes'): void {
  const name = o ? g.nameOf(o) : undefined;
  g.log(verb === 'notes' ? `${name} notes ${type}.` : `${g.pn(who)} chooses ${type}.`, { choice: { player: who, type, ...(name && !o!.faceDown ? { source: name } : {}) } });
}

/** Does the card go on using the type, rather than only while the ability that asked for it resolves (Mistform Wall, Karona)? */
function keepsType(g: G, o: GameObject): boolean {
  const c = chars(g, o);
  const reads = (ab: ScriptAbility) => Object.values(ab.params).some((v) => /ChosenType/.test(v));
  if ([...c.statics, ...c.triggers, ...c.replacements, ...c.abilities].some(reads)) return true;
  // picked as it entered: it is there to stay, wherever the card reads it
  return c.replacements.some((r) => {
    const seen = new Set<string>();
    for (let name: string | undefined = r.params.ReplaceWith; name && !seen.has(name);) {
      seen.add(name);
      const line: string = c.svars[name] ?? '';
      if (/^\w+\$ ChooseType\b/.test(line)) return true;
      name = /SubAbility\$ (\w+)/.exec(line)?.[1];
    }
    return false;
  });
}

/** The types picked for a card, as far as `viewer` may know them: for as long as the card uses them, otherwise for the turn they were picked. */
export function chosenTypes(g: G, o: GameObject, viewer: PlayerId | null): string[] {
  const { type, type2, noted, typeTurn } = o.chosen;
  if (!type && !type2 && !noted?.length) return [];
  if (o.zone !== 'battlefield' && o.zone !== 'stack' && o.zone !== 'command') return [];
  // a noted number (The Toymaker's Trap) is not a type
  const all = (noted ?? []).filter((t) => !/^\d+$/.test(t));
  if (type && o.special?.secretChoice) { if (viewer !== null && viewer === o.special.secretBy) all.push(type); }
  else if ((type || type2) && (typeTurn === g.s.turn || keepsType(g, o))) all.push(...[type, type2].filter((t): t is string => !!t));
  return [...new Set(all)];
}
