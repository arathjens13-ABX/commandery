import { registerEffect } from '../registry.js';
import { moveObject } from '../ops.js';
import { offerUnlessCost } from '../resolve.js';

registerEffect('WardCounter', {
  handledParams: ['WardCost'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const itemId = ctx.event?.extra?.itemId as string | undefined;
    const item = g.s.stack.find((i) => i.id === itemId);
    if (!item) return;
    // Titania, Rugged Rumbler
    const costs = (ab.params.WardCost ?? '1').split(':');
    let paid = false;
    for (const [i, cost] of costs.entries()) {
      paid = yield* offerUnlessCost(ctx, item.controller, cost, false, i < costs.length - 1);
      if (paid) break;
    }
    if (paid) return;
    g.log(`${item.sourceName} is countered by ward.`);
    if (item.kind === 'spell') yield* moveObject(g, item.id, 'graveyard', {});
    else { g.s.stack = g.s.stack.filter((i) => i.id !== item.id); g.leftStack(item); }
    g.touch();
  },
});
