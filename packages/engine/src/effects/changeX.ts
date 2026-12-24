import { registerEffect } from '../registry.js';
import { evalNum } from '../values.js';

// "double the value of X" of a spell that is still on the stack (Unbound Flourishing).
registerEffect('ChangeX', {
  handledParams: ['Defined', 'Value'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    if (ab.params.Defined !== 'TriggeredSpellAbility' || !ctx.event?.card) return;
    const id = ctx.event.card;
    const item = g.s.stack.find((i) => i.kind === 'spell' && i.sourceId === id);
    if (!item) return;
    const v = /\/Twice$/.test(ab.params.Value ?? '') ? item.x * 2 : evalNum(ctx, ab.params.Value);
    item.x = v;
    const o = g.obj(id);
    if (o?.cast) o.cast.x = v;
    g.log(`${ctx.sourceName}: X is now ${v} for ${g.r(id)}.`);
    g.touch();
  },
});
