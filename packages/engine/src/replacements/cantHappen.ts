// `Layer$ CantHappen` replacements: the event simply does not happen ("doesn't untap during your untap step", "can't be countered").
// Variants that substitute another effect (ReplaceWith$ on an Untap/Counter event) are not modelled and never apply.
import { registerReplacement } from '../registry.js';
import { filterCtxFor, matchesFilter, withRemembered } from '../filters.js';
import { chars } from '../characteristics.js';

registerReplacement('Untap', {
  handledParams: ['ValidCard', 'ValidStepTurnToController', 'ActiveZones', 'Layer', 'Description', 'EnduringStory', 'AddSVar'],
  applies(rc, ev) {
    const p = rc.repl.params;
    if (p.Layer !== 'CantHappen' || p.ReplaceWith) return false;
    const o = ev.card ? rc.g.obj(ev.card) : undefined;
    if (!o) return false;
    const fc = withRemembered(filterCtxFor(rc.g, rc.controller, rc.source, rc.svars), rc.remembered);
    if (p.ValidCard && !matchesFilter(fc, p.ValidCard, o)) return false;
    if (p.ValidStepTurnToController) {
      // evaluated from the untapping player's point of view ("You" = the player whose untap step it is)
      // "your next untap step" is that of the player who activated it
      if (p.ValidStepTurnToController === 'Player.Activator') { if (o.controller !== rc.controller) return false; }
      else {
        const fc2 = withRemembered(filterCtxFor(rc.g, o.controller, rc.source, rc.svars), rc.remembered);
        if (!matchesFilter(fc2, p.ValidStepTurnToController, o.controller)) return false;
      }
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
    handledParams: ['ValidCard', 'ValidSA', 'ValidCause', 'Layer', 'ActiveZones', 'Description'],
    applies(rc, ev) {
      const p = rc.repl.params;
      if (p.Layer !== 'CantHappen' || p.ReplaceWith) return false;
      const o = ev.card ? rc.g.obj(ev.card) : undefined;
      if (!o) return false;
      const fc = withRemembered(filterCtxFor(rc.g, rc.controller, rc.source, rc.svars), rc.remembered);
      fc.selfIds = [rc.source.id];
      if (p.ValidSA && p.ValidSA !== 'Spell') return false;
      if (p.ValidCard && !matchesFilter(fc, p.ValidCard, o)) return false;
      // "can't be countered by blue or black spells" (Autumn's Veil stopped every counter)
      if (p.ValidCause) {
        const by = rc.g.resolvingSource ? rc.g.obj(rc.g.resolvingSource) ?? rc.g.s.lki[rc.g.resolvingSource]?.obj : undefined;
        const colors = by ? chars(rc.g, by).colors : [];
        if (!p.ValidCause.split(',').some((v) => (v === 'Spell.Blue' && colors.includes('U')) || (v === 'Spell.Black' && colors.includes('B')))) return false;
      }
      return true;
    },
    *apply(_rc, ev) { return { ev, prevented: true }; },
  });
}

registerCantBeCountered();

// "produces twice as much of that mana instead" (Mana Reflection, Nyxbloom Ancient) and Damping Sphere: applied where mana
// abilities resolve (cast.ts applyProduceManaReplacements); registered here so coverage knows the event is handled.
// "unspent mana becomes colorless instead of being lost" (Kruphix, Horizon Stone): applied by turn.ts as pools empty
registerReplacement('LoseMana', {
  handledParams: ['ValidPlayer', 'ActiveZones', 'Description', 'ReplaceWith', 'Secondary', 'ReplacementResult'],
  applies() { return false; },
  *apply(_rc, ev) { return { ev }; },
});

registerReplacement('ProduceMana', {
  handledParams: ['ValidCard', 'ValidActivator', 'ManaAmount', 'ActiveZones', 'Description', 'ReplaceWith'],
  applies() { return false; },
  *apply(_rc, ev) { return { ev }; },
});

// "You can't lose the game and your opponents can't win the game" (Platinum Angel, Abyssal Persecutor, Darksteel Angel):
// read by sba.ts / WinsGame through gameOutcomeBlocked rather than as a replacement of an event.
for (const ev of ['GameLoss', 'GameWin']) {
  registerReplacement(ev, {
    handledParams: ['ValidPlayer', 'ValidLoseReason', 'ActiveZones', 'Layer', 'Description', 'Secondary'],
    applies() { return false; },
    *apply(_rc, e) { return { ev: e }; },
  });
}
/** Does a permanent say `pid` can't lose (GameLoss) / can't win (GameWin) the game? */
export function gameOutcomeBlocked(g: import('../core.js').G, kind: 'GameLoss' | 'GameWin', pid: string, reason?: 'LifeReachedZero' | 'Milled' | 'Other'): boolean {
  for (const o of g.inZone('battlefield')) {
    const c = chars(g, o);
    for (const r of c.replacements) {
      if (r.api !== kind || r.params.Layer !== 'CantHappen') continue;
      // "you don't lose for having 0 or less life" says nothing about poison or commander damage
      if (r.params.ValidLoseReason && r.params.ValidLoseReason !== reason) continue;
      const vp = r.params.ValidPlayer ?? 'You';
      const ok = vp === 'You' ? o.controller === pid : vp === 'Opponent' ? o.controller !== pid : vp === 'Player';
      if (ok) return true;
    }
  }
  return false;
}

// "Skip your draw step" / "skips that extra turn": read by turn.ts skipReplacement
registerReplacement('BeginPhase', { handledParams: ['ValidPlayer', 'Phase', 'Skip', 'ActiveZones', 'Description', 'Hellbent'], applies() { return false; }, *apply(_rc, e) { return { ev: e }; } });
registerReplacement('BeginTurn', { handledParams: ['ValidPlayer', 'ExtraTurn', 'Skip', 'ActiveZones', 'Description'], applies() { return false; }, *apply(_rc, e) { return { ev: e }; } });
