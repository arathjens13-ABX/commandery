// ChangeTargets (Redirect, Misdirection, Deflecting Swat): "change the target of target spell" / "you may choose new targets for it".
import type { StackItem } from '../state.js';
import { registerEffect } from '../registry.js';
import { ctxFor } from '../resolve.js';
import { collectNeeds, chooseTargetsFor, announceTargets, targetingOk } from '../targeting.js';
import { filterCtxFor, matchesFilter } from '../filters.js';
import { resolveDefined } from '../defined.js';
import { yesNo, chooserOf } from './util.js';

registerEffect('ChangeTargets', {
  handledParams: ['TargetType', 'ValidTgts', 'TgtPrompt', 'Defined', 'Optional', 'TgtZone', 'DefinedMagnet', 'ChangeSingleTarget', 'RandomTarget', 'RandomTargetRestriction', 'Chooser'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const ids = new Set<string>();
    for (const t of ctx.targets) if (t.kind === 'object') ids.add(t.id);
    // "any number of other spells and abilities" (Boltbender): everything else on the stack
    if (ab.params.Defined?.startsWith('ValidStack ')) {
      for (const i of g.s.stack) if (i.id !== ctx.item?.id) ids.add(i.id);
    } else if (ab.params.Defined) {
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
      // "if target spell has only one target and that target is a creature, ..."
      if (ab.params.ConditionTargetsSingleTarget === 'True' && cur.length !== 1) continue;
      if (ab.params.ConditionTargetValidTargeting && !targetingOk(ctx, item, { TargetValidTargeting: ab.params.ConditionTargetValidTargeting })) continue;
      const src = g.obj(item.sourceId) ?? g.obj(item.id);
      const cx = ctxFor(g, { controller: item.controller, source: src, svars: item.svars, x: item.x, item });
      cx.modes = item.modes;
      let needs = collectNeeds(cx, item.ability, item.modes).filter((n) => (item.targets[n.key] ?? []).length);
      // "the new target must be another creature / a player"
      const only = ab.params.TargetRestriction;
      if (only) {
        const fc = filterCtxFor(g, ctx.controller, ctx.source, ctx.svars); fc.event = ctx.event;
        needs = needs.map((n) => ({ ...n, legal: n.legal.filter((t) => { const c = t.kind === 'player' ? t.id : g.obj(t.id); return !!c && matchesFilter(fc, only, c); }) }));
        if (needs.some((n) => !n.legal.length)) continue;
      }
      if (!needs.length || needs.every((n) => n.legal.every((t) => (item.targets[n.key] ?? []).some((c) => c.id === t.id)))) continue;
      // "change a target of that spell to CARDNAME" (Spellskite): the new target is fixed, and only one of them changes
      if (ab.params.DefinedMagnet) {
        const magnet = resolveDefined(ctx, ab.params.DefinedMagnet).objects[0]?.id;
        const slots = needs.flatMap((n) => (n.legal.some((t) => t.id === magnet) && !(item.targets[n.key] ?? []).some((t) => t.id === magnet) ? (item.targets[n.key] ?? []).map((t, i) => ({ key: n.key, i, t })) : []));
        if (!magnet || !slots.length) continue;
        let pick = 0;
        if (slots.length > 1) {
          const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `Which target of ${item.sourceName} changes?`, options: slots.map((s, j) => ({ id: String(j), label: s.t.kind === 'player' ? g.pn(s.t.id as never) : g.nameOf(g.obj(s.t.id)!) })), min: 1, max: 1, cancellable: false };
          if (resp.kind === 'options') pick = Math.max(0, Number(resp.ids[0]) || 0);
        }
        const s = slots[pick] ?? slots[0];
        item.targets = { ...item.targets, [s.key]: item.targets[s.key].map((t, i) => (i === s.i ? { kind: 'object' as const, id: magnet } : t)) };
        g.log(`${g.pn(ctx.controller)} changes a target of ${item.sourceName} to ${g.r(magnet)}.`);
        g.touch();
        announceTargets(g, item, false, ctx.source ? g.nameOf(ctx.source) : ctx.item?.sourceName);
        continue;
      }
      // "change the target of each to another target chosen at random" (Grip of Chaos, Chef's Kiss)
      if (ab.params.RandomTarget === 'True') {
        const only2 = ab.params.RandomTargetRestriction;
        const fc = filterCtxFor(g, ctx.controller, ctx.source, ctx.svars); fc.event = ctx.event;
        const next = { ...item.targets };
        for (const nd of needs) {
          next[nd.key] = (item.targets[nd.key] ?? []).map((was) => {
            const pool = nd.legal.filter((t) => t.id !== was.id && (!only2 || (() => { const c = t.kind === 'player' ? t.id : g.obj(t.id); return !!c && matchesFilter(fc, only2, c); })()));
            return pool.length ? pool[g.int(pool.length)] : was;
          });
        }
        item.targets = next;
        g.log(`The target${cur.length > 1 ? 's' : ''} of ${item.sourceName} change${cur.length > 1 ? '' : 's'} at random.`);
        g.touch();
        announceTargets(g, item, false, ctx.source ? g.nameOf(ctx.source) : ctx.item?.sourceName);
        continue;
      }
      if (ab.params.Optional === 'True' && !(yield* yesNo(ctx, chooserOf(ctx, ab), `Choose new targets for ${item.sourceName}?`))) continue;
      const r = yield* chooseTargetsFor(cx, needs, false, chooserOf(ctx, ab));
      if (!r || r === 'fail') continue;
      item.targets = { ...item.targets, ...r };
      g.log(`${g.pn(ctx.controller)} changes the target${cur.length > 1 ? 's' : ''} of ${item.sourceName}.`);
      g.touch();
      announceTargets(g, item, false, ctx.source ? g.nameOf(ctx.source) : ctx.item?.sourceName);
    }
  },
});
