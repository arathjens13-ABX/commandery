import { setDayNight } from '../daynight.js';
// Hardening batch 1 (2026-12): small effects that showed up as "not automated" in bot games and the card probe.
import { venture, takeInitiative } from '../dungeon.js';
import { registerEffect } from '../registry.js';
import type { GameObject } from '../state.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import { subjects, playersOf } from './util.js';
import { becomeMonarch } from '../ops.js';
import { addEffect } from '../effectsUtil.js';

// "DB$ Nothing": placeholder ability (the Siege cards' Khans / Dragons choices, "choose one" labels). Does nothing by design.
registerEffect('Nothing', { handledParams: [], *resolve() { /* intentionally empty */ } });

// The ReplaceWith$ ability of `R:Event$ ProduceMana` (applied in cast.ts applyProduceManaReplacements); never resolved on its own.
registerEffect('ReplaceMana', { handledParams: ['ReplaceAmount', 'ReplaceMana', 'ReplaceType', 'ReplaceColor'], *resolve() { /* see cast.ts */ } });

// Phasing (702.26): "All permanents you control phase out" (Teferi's Protection), "target creature phases out". Phased-out permanents
// are skipped by g.inZone('battlefield'); they phase in during their controller's next untap step (turn.ts untapStep). Anything
// attached to a permanent that phases out phases out with it (indirectly).
registerEffect('Phases', {
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt', 'TargetMin', 'TargetMax', 'AllValid', 'Announce', 'AnnounceTitle', 'PrecostDesc', 'UnlessCost', 'UnlessPayer'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    let objs: GameObject[];
    if (ab.params.AllValid) {
      const fc = filterCtxOf(ctx);
      objs = g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.AllValid, o));
    } else objs = subjects(ctx, ab, 'Self').objects.filter((o) => g.obj(o.id)?.zone === 'battlefield');
    const ids = new Set(objs.map((o) => o.id));
    for (const id of g.s.battlefield) { const a = g.s.objects[id]; if (a?.attachedTo && ids.has(a.attachedTo)) ids.add(a.id); }
    let n = 0;
    for (const id of ids) { const o = g.s.objects[id]; if (o && !o.phasedOut) { o.phasedOut = true; n++; } }
    if (n) { g.touch(); g.log(n === 1 ? `${g.r(g.s.objects[[...ids][0]])} phases out.` : `${n} permanents phase out.`); }
  },
});

// "You become the monarch" (724)
registerEffect('BecomeMonarch', {
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt'],
  *resolve(ctx, ab) {
    const who = playersOf(ctx, ab, 'You')[0];
    if (who) becomeMonarch(ctx.g, who);
  },
});

// Goad (701.15): until your next turn, the creature attacks each combat if able and attacks a player other than you if able (combat.ts goaders)
registerEffect('Goad', {
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt', 'TargetMin', 'TargetMax', 'Duration', 'TargetUnique', 'TargetsWithDifferentControllers'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const objs = subjects(ctx, ab, 'Self').objects.filter((o) => g.obj(o.id)?.zone === 'battlefield' && o.controller !== ctx.controller);
    if (!objs.length) return;
    addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: ab.params.Duration === 'Permanent' ? 'forever' : 'yourNextTurn', objs: objs.map((o) => o.id), mods: { goadedBy: ctx.controller }, untilPlayer: ctx.controller });
    g.log(`${g.pn(ctx.controller)} goads ${objs.map((o) => g.r(o)).join(', ')}.`);
  },
});

// Venture into the dungeon (701.49) / take the initiative (725): dungeon.ts
registerEffect('Venture', {
  handledParams: ['Defined', 'Dungeon'],
  aiKind: 'draw',
  *resolve(ctx, ab) {
    for (const who of playersOf(ctx, ab, 'You')) yield* venture(ctx.g, who, ab.params.Dungeon === 'Undercity');
  },
});
registerEffect('TakeInitiative', {
  handledParams: ['Defined'],
  aiKind: 'draw',
  *resolve(ctx, ab) {
    const who = playersOf(ctx, ab, 'You')[0];
    if (who) yield* takeInitiative(ctx.g, who);
  },
});

// It becomes day / night (726)
registerEffect('DayTime', {
  handledParams: ['Value'],
  *resolve(ctx, ab) {
    const v = ab.params.Value;
    if (v === 'Day' || v === 'Night') setDayNight(ctx.g, v === 'Day' ? 'day' : 'night');
    else if (v === 'Switch' && ctx.g.s.dayNight) setDayNight(ctx.g, ctx.g.s.dayNight === 'day' ? 'night' : 'day');
  },
});
