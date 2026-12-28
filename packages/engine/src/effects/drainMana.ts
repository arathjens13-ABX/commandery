// DrainMana (Mana Short, Drain Power): a player loses all unspent mana; with DrainMana$ True the controller gets it.
import { activateManaAbility, activatedAbilities } from '../cast.js';
import { chars } from '../characteristics.js';
import { registerEffect } from '../registry.js';
import { playersOf } from './util.js';
import type { PlayerId } from '@commandery/shared';

// "Target player activates a mana ability of each land they control" (Drain Power, Pygmy Hippo): every untapped land with a
// plain "tap for mana" ability is tapped; its controller picks the colour where there is one to pick.
registerEffect('ActivateAbility', {
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt', 'Type', 'ManaAbility'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    if (ab.params.ManaAbility !== 'True' || ab.params.Type !== 'Land') return;
    for (const pid of playersOf(ctx, ab, 'You') as PlayerId[]) {
      for (const land of g.battlefieldOf(pid).filter((o) => !o.tapped && chars(g, o).types.includes('land'))) {
        const idx = activatedAbilities(chars(g, land)).findIndex((a) => (a.api === 'Mana' || a.api === 'ManaReflected') && (a.params.Cost ?? '').trim() === 'T');
        if (idx >= 0 && g.obj(land.id)) yield* activateManaAbility(g, pid, land, idx, -1);
      }
    }
  },
});

registerEffect('DrainMana', {
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt', 'DrainMana', 'RememberDrainedMana'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const gained = g.player(ctx.controller).mana;
    for (const pid of playersOf(ctx, ab, 'You') as PlayerId[]) {
      const p = g.player(pid);
      let total = 0;
      for (const k of ['W', 'U', 'B', 'R', 'G', 'C'] as const) {
        const n = p.mana[k];
        total += n;
        p.mana[k] = 0;
        if (ab.params.DrainMana === 'True') gained[k] += n;
      }
      delete p.persistentMana;
      delete p.combatMana;
      if (ab.params.RememberDrainedMana === 'True') ctx.scratch.rememberedNumber = total;
      if (total) g.log(`${g.pn(pid)} loses ${total} unspent mana${ab.params.DrainMana === 'True' && pid !== ctx.controller ? `, and ${g.pn(ctx.controller)} adds it` : ''}.`);
    }
    g.touch();
  },
});
