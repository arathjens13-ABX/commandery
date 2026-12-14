// `Layer$ CantHappen` replacements: the event simply does not happen ("doesn't untap during your untap step", "can't be countered").
// Variants that substitute another effect (ReplaceWith$ on an Untap/Counter event) are not modelled and never apply.
import { registerReplacement } from '../registry.js';
import { filterCtxFor, matchesFilter, withRemembered } from '../filters.js';

registerReplacement('Untap', {
  handledParams: ['ValidCard', 'ValidStepTurnToController', 'ActiveZones', 'Layer', 'Description', 'EnduringStory'],
  applies(rc, ev) {
    const p = rc.repl.params;
    if (p.Layer !== 'CantHappen' || p.ReplaceWith) return false;
    const o = ev.card ? rc.g.obj(ev.card) : undefined;
    if (!o) return false;
    const fc = withRemembered(filterCtxFor(rc.g, rc.controller, rc.source, rc.svars), rc.remembered);
    if (p.ValidCard && !matchesFilter(fc, p.ValidCard, o)) return false;
    if (p.ValidStepTurnToController) {
      // evaluated from the untapping player's point of view ("You" = the player whose untap step it is)
      const fc2 = filterCtxFor(rc.g, o.controller, rc.source, rc.svars);
      if (!matchesFilter(fc2, p.ValidStepTurnToController, o.controller)) return false;
    }
    // "doesn't untap during your untap step unless you have an enduring story" (Storied)
    if (p.EnduringStory !== undefined && !!rc.g.player(rc.controller).enduringStory !== (p.EnduringStory === 'True')) return false;
    return true;
  },
  *apply(_rc, ev) { return { ev, prevented: true }; },
});

// Registered below (the Counter hook exists in effects/counter.ts). History: `R:Event$ Counter | Layer$ CantHappen` ("can't be countered") needs effects/counter.ts (WS-C1) to call
// `applyReplacements(g, { type: 'Counter', card: spell.id })` before moving the spell. Once that hook exists, call
// `registerCantBeCountered()` from this file's registration block (a one-line change) and the 105 affected cards become automated.
export function registerCantBeCountered(): void {
  registerReplacement('Counter', {
    handledParams: ['ValidCard', 'ValidSA', 'Layer', 'ActiveZones', 'Description'],
    applies(rc, ev) {
      const p = rc.repl.params;
      if (p.Layer !== 'CantHappen' || p.ReplaceWith) return false;
      const o = ev.card ? rc.g.obj(ev.card) : undefined;
      if (!o) return false;
      const fc = withRemembered(filterCtxFor(rc.g, rc.controller, rc.source, rc.svars), rc.remembered);
      fc.selfIds = [rc.source.id];
      if (p.ValidSA && p.ValidSA !== 'Spell') return false;
      if (p.ValidCard && !matchesFilter(fc, p.ValidCard, o)) return false;
      return true;
    },
    *apply(_rc, ev) { return { ev, prevented: true }; },
  });
}

registerCantBeCountered();

// "produces twice as much of that mana instead" (Mana Reflection, Nyxbloom Ancient) and Damping Sphere: applied where mana
// abilities resolve (cast.ts applyProduceManaReplacements); registered here so coverage knows the event is handled.
registerReplacement('ProduceMana', {
  handledParams: ['ValidCard', 'ValidActivator', 'ManaAmount', 'ActiveZones', 'Description', 'ReplaceWith'],
  applies() { return false; },
  *apply(_rc, ev) { return { ev }; },
});
