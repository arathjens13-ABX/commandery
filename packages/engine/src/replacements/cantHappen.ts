import { ctxFor, runChain } from '../resolve.js';
import { svarAbility } from '../abilities.js';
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
      if (p.ValidStepTurnToController === 'Player.Activator') { if (o.controller !== rc.controller) return false; }
      else {
        const fc2 = withRemembered(filterCtxFor(rc.g, o.controller, rc.source, rc.svars), rc.remembered);
        if (!matchesFilter(fc2, p.ValidStepTurnToController, o.controller)) return false;
      }
    }
    if (p.EnduringStory !== undefined && !!rc.g.player(rc.controller).enduringStory !== (p.EnduringStory === 'True')) return false;
    return true;
  },
  *apply(_rc, ev) { return { ev, prevented: true }; },
});

export function registerCantBeCountered(): void {
  registerReplacement('Counter', {
    handledParams: ['ValidCard', 'ValidSA', 'ValidCause', 'Layer', 'ActiveZones', 'Description', 'ReplaceWith'],
    applies(rc, ev) {
      const p = rc.repl.params;
      // Guile
      if (p.ReplaceWith) return p.ValidCause === 'SpellAbility.YouCtrl' && ev.extra?.by === rc.controller && !!svarAbility(rc.svars, p.ReplaceWith);
      if (p.Layer !== 'CantHappen') return false;
      const o = ev.card ? rc.g.obj(ev.card) : undefined;
      if (!o) return false;
      const fc = withRemembered(filterCtxFor(rc.g, rc.controller, rc.source, rc.svars), rc.remembered);
      fc.selfIds = [rc.source.id];
      // Destiny Spinner
      if (p.ValidSA && !p.ValidSA.split(',').some((v) => v === 'Spell' || (v.startsWith('Spell.') && matchesFilter(fc, `Card.${v.slice(6)}`, o)))) return false;
      if (p.ValidCard && !matchesFilter(fc, p.ValidCard, o)) return false;
      // Autumn's Veil
      if (p.ValidCause) {
        const by = rc.g.resolvingSource ? rc.g.obj(rc.g.resolvingSource) ?? rc.g.s.lki[rc.g.resolvingSource]?.obj : undefined;
        const colors = by ? chars(rc.g, by).colors : [];
        if (!p.ValidCause.split(',').some((v) => (v === 'Spell.Blue' && colors.includes('U')) || (v === 'Spell.Black' && colors.includes('B')))) return false;
      }
      return true;
    },
    *apply(rc, ev) {
      const { ReplaceWith } = rc.repl.params;
      if (!ReplaceWith) return { ev, prevented: true };
      const ctx = ctxFor(rc.g, { controller: rc.controller, source: rc.source, svars: rc.svars, event: ev });
      ctx.scratch.replacedCard = rc.g.obj(ev.card!);
      yield* runChain(ctx, svarAbility(rc.svars, ReplaceWith)!, ReplaceWith);
      return { ev: { ...ev, extra: { ...ev.extra, replaced: true } } };
    },
  });
}

registerCantBeCountered();

// Mana Reflection, Nyxbloom Ancient, Damping Sphere, Kruphix, God of Horizons, Horizon Stone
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

// Platinum Angel, Abyssal Persecutor, Darksteel Angel
for (const ev of ['GameLoss', 'GameWin']) {
  registerReplacement(ev, {
    handledParams: ['ValidPlayer', 'ValidLoseReason', 'ActiveZones', 'Layer', 'Description', 'Secondary'],
    applies() { return false; },
    *apply(_rc, e) { return { ev: e }; },
  });
}
export function gameOutcomeBlocked(g: import('../core.js').G, kind: 'GameLoss' | 'GameWin', pid: string, reason?: 'LifeReachedZero' | 'Milled' | 'Other'): boolean {
  for (const o of g.inZone('battlefield')) {
    const c = chars(g, o);
    for (const r of c.replacements) {
      if (r.api !== kind || r.params.Layer !== 'CantHappen') continue;
      if (r.params.ValidLoseReason && r.params.ValidLoseReason !== reason) continue;
      const vp = r.params.ValidPlayer ?? 'You';
      const ok = vp === 'You' ? o.controller === pid : vp === 'Opponent' ? o.controller !== pid : vp === 'Player';
      if (ok) return true;
    }
  }
  return false;
}

registerReplacement('BeginPhase', { handledParams: ['ValidPlayer', 'Phase', 'Skip', 'ActiveZones', 'Description', 'Hellbent'], applies() { return false; }, *apply(_rc, e) { return { ev: e }; } });
registerReplacement('BeginTurn', { handledParams: ['ValidPlayer', 'ExtraTurn', 'Skip', 'ActiveZones', 'Description'], applies() { return false; }, *apply(_rc, e) { return { ev: e }; } });
