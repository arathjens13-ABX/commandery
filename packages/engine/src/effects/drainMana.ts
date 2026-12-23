// DrainMana (Mana Short, Drain Power): a player loses all unspent mana; with DrainMana$ True the controller gets it.
import { registerEffect } from '../registry.js';
import { playersOf } from './util.js';
import type { PlayerId } from '@commandery/shared';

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
