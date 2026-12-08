// RemoveFromCombat (506.4): the creature stops being an attacking / blocking creature.
import { registerEffect } from '../registry.js';
import { subjects } from './util.js';

registerEffect('RemoveFromCombat', {
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt', 'UnblockCreaturesBlockedOnlyBy', 'RememberRemovedFromCombat'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const cb = g.s.combat;
    if (!cb) return;
    const ids = new Set(subjects(ctx, ab, 'Self').objects.map((o) => o.id));
    // "Creatures blocked only by it become unblocked" (the param names the removed blockers)
    const unblockBy = ab.params.UnblockCreaturesBlockedOnlyBy ? new Set(subjects(ctx, { ...ab, params: { Defined: ab.params.UnblockCreaturesBlockedOnlyBy } }, 'Self').objects.map((o) => o.id)) : undefined;
    for (const id of ids) {
      const wasIn = cb.attackers.some((a) => a.id === id) || !!cb.blocks[id];
      if (!wasIn) continue;
      cb.attackers = cb.attackers.filter((a) => a.id !== id);
      delete cb.blocks[id];
      for (const b of Object.keys(cb.blocks)) cb.blocks[b] = cb.blocks[b].filter((x) => x !== id);
      for (const a of cb.attackers) {
        if (!a.blockedBy.includes(id)) continue;
        a.blockedBy = a.blockedBy.filter((b) => b !== id);
        if (unblockBy?.has(id) && a.blockedBy.length === 0) a.blocked = false;
      }
      if (ab.params.RememberRemovedFromCombat === 'True') ctx.remembered.push(id);
      g.log(`${g.r(id)} is removed from combat.`);
    }
    g.touch();
  },
});
