// ChangeTargets (Redirect, Misdirection, Deflecting Swat): "change the target of target spell" / "you may choose new targets for it".
import type { StackItem } from '../state.js';
import { registerEffect } from '../registry.js';
import { ctxFor } from '../resolve.js';
import { collectNeeds, chooseTargetsFor, announceTargets } from '../targeting.js';
import { resolveDefined } from '../defined.js';
import { yesNo } from './util.js';

registerEffect('ChangeTargets', {
  handledParams: ['TargetType', 'ValidTgts', 'TgtPrompt', 'Defined', 'Optional', 'TgtZone'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const ids = new Set<string>();
    for (const t of ctx.targets) if (t.kind === 'object') ids.add(t.id);
    if (ab.params.Defined) {
      for (const o of resolveDefined(ctx, ab.params.Defined).objects) ids.add(o.id);
      const ev = ctx.event;
      if (ab.params.Defined === 'TriggeredSpellAbility' && ev?.card) ids.add(ev.card);
    }
    const single = /singleTarget/i.test(ab.params.TargetType ?? '');
    for (const id of ids) {
      const item: StackItem | undefined = g.s.stack.find((i) => i.id === id || (i.kind !== 'spell' && i.sourceId === id));
      if (!item) continue;
      const cur = Object.values(item.targets).flat();
      if (!cur.length || (single && cur.length !== 1)) continue;
      const src = g.obj(item.sourceId) ?? g.obj(item.id);
      const cx = ctxFor(g, { controller: item.controller, source: src, svars: item.svars, x: item.x, item });
      cx.modes = item.modes;
      const needs = collectNeeds(cx, item.ability, item.modes).filter((n) => (item.targets[n.key] ?? []).length);
      if (!needs.length || needs.every((n) => n.legal.length <= (item.targets[n.key] ?? []).length)) continue;
      if (ab.params.Optional === 'True' && !(yield* yesNo(ctx, ctx.controller, `Choose new targets for ${item.sourceName}?`))) continue;
      const r = yield* chooseTargetsFor(cx, needs, false, ctx.controller);
      if (!r || r === 'fail') continue;
      item.targets = { ...item.targets, ...r };
      g.log(`${g.pn(ctx.controller)} changes the target${cur.length > 1 ? 's' : ''} of ${item.sourceName}.`);
      g.touch();
      announceTargets(g, item, false, ctx.source ? g.nameOf(ctx.source) : ctx.item?.sourceName);
    }
  },
});
