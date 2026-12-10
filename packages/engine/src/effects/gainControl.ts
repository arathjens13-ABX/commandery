import { registerEffect } from '../registry.js';
import { addEffect, durationFromForge } from '../effectsUtil.js';
import { subjects } from './util.js';
import { resolveDefined } from '../defined.js';
import { matchesFilter, filterCtxOf } from '../filters.js';

registerEffect('GainControl', {
  handledParams: ['AllValid', 'Defined', 'ValidTgts', 'NewController', 'LoseControl', 'Untap', 'AddKWs', 'Duration', 'Tap'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const newCtrl = ab.params.NewController ? resolveDefined(ctx, ab.params.NewController).players[0] ?? ctx.controller : ctx.controller;
    // "Gain control of all artifacts your opponents control" (AllValid$): every matching permanent, no targets
    const objs = (ab.params.AllValid
      ? g.inZone('battlefield').filter((o) => matchesFilter(filterCtxOf(ctx), ab.params.AllValid, o))
      : subjects(ctx, ab, 'Self').objects.map((o) => g.obj(o.id))
    ).filter((o): o is NonNullable<typeof o> => !!o && o.zone === 'battlefield' && o.controller !== newCtrl);
    if (!objs.length) return;
    const prev: Record<string, string> = {};
    for (const o of objs) {
      prev[o.id] = o.controller;
      o.controller = newCtrl;
      o.ctrlTs = g.ts();
      if (ab.params.Untap === 'True') o.tapped = false;
      if (ab.params.Tap === 'True') o.tapped = true;
      g.log(`${g.pn(newCtrl)} gains control of ${g.r(o)}.`);
    }
    g.touch();
    const dur = ab.params.LoseControl ? durationFromForge(ab.params.LoseControl === 'EOT' ? 'EndOfTurn' : ab.params.LoseControl === 'Untap' ? 'UntilYourNextTurn' : 'Permanent') : durationFromForge(ab.params.Duration ?? 'Permanent');
    addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: dur, objs: objs.map((o) => o.id), mods: { control: newCtrl, prevControl: prev, ...(ab.params.AddKWs ? { addKeywords: ab.params.AddKWs.split(/\s*&\s*/).map((x) => x.trim()) } : {}) }, untilPlayer: ctx.controller });
  },
});
