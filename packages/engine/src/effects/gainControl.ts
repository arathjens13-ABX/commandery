import { registerEffect } from '../registry.js';
import { addEffect, durationFromForge } from '../effectsUtil.js';
import { subjects } from './util.js';
import { resolveDefined } from '../defined.js';

registerEffect('GainControl', {
  handledParams: ['Defined', 'ValidTgts', 'NewController', 'LoseControl', 'Untap', 'AddKWs', 'Duration', 'Tap'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const newCtrl = ab.params.NewController ? resolveDefined(ctx, ab.params.NewController).players[0] ?? ctx.controller : ctx.controller;
    const objs = subjects(ctx, ab, 'Self').objects.map((o) => g.obj(o.id)).filter((o): o is NonNullable<typeof o> => !!o && o.zone === 'battlefield');
    if (!objs.length) return;
    const prev: Record<string, string> = {};
    for (const o of objs) {
      prev[o.id] = o.controller;
      o.controller = newCtrl;
      o.ctrlTs = g.ts();
      if (ab.params.Untap === 'True') o.tapped = false;
      g.log(`${g.pn(newCtrl)} gains control of ${g.r(o)}.`);
    }
    g.touch();
    const dur = ab.params.LoseControl ? durationFromForge(ab.params.LoseControl === 'EOT' ? 'EndOfTurn' : ab.params.LoseControl === 'Untap' ? 'UntilYourNextTurn' : 'Permanent') : durationFromForge(ab.params.Duration ?? 'Permanent');
    addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: dur, objs: objs.map((o) => o.id), mods: { control: newCtrl, prevControl: prev }, untilPlayer: ctx.controller });
  },
});
