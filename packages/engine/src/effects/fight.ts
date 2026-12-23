import { markExileIfDies } from './util.js';
// Fight (CR 701.14): each creature deals damage equal to its power to the other. Worked example in REGISTRY.md.
import { registerEffect } from '../registry.js';
import { dealDamage } from '../ops.js';
import { chars } from '../characteristics.js';
import { resolveDefined } from '../defined.js';
import { emit } from '../events.js';

registerEffect('Fight', {
  handledParams: ['Defined', 'ValidTgts', 'TargetMin', 'TargetMax', 'TargetUnique', 'ValidTgtsDesc', 'ExcessSVar', 'ExcessSVarCondition', 'ReplaceDyingDefined', 'ReplaceDyingExiledWith'],
  aiKind: 'damage',
  *resolve(ctx, ab) {
    const g = ctx.g;
    // "Target creature fights another target creature" (Blood Feud): the two targets are the fighters, not the source
    const pair = ab.params.Defined === undefined ? ctx.targets.filter((t) => t.kind === 'object') : [];
    const defined = pair.length >= 2 ? pair.slice(0, 1).flatMap((t) => g.obj(t.id) ?? []) : resolveDefined(ctx, ab.params.Defined ?? 'Self').objects;
    const first = defined[0];
    const secondRef = pair.length >= 2 ? pair[1] : ctx.targets.find((t) => t.kind === 'object');
    if (ab.params.TargetMin === '2' && pair.length < 2) return; // one of the two is gone: no damage (701.14b)
    // "Defined$ A & B" names both fighters (Grothama's "you may have it fight ORIGINALHOST")
    const second = secondRef ? g.obj(secondRef.id) : ab.params.Defined && defined[1] ? g.obj(defined[1].id) : undefined;
    const a = first ? g.obj(first.id) : undefined;
    // 701.14b: if either creature is gone or no longer a creature, no damage is dealt
    if (!a || !second || a.id === second.id) return;
    if (a.zone !== 'battlefield' || second.zone !== 'battlefield') return;
    if (!chars(g, a).types.includes('creature') || !chars(g, second).types.includes('creature')) return;
    const pa = Math.max(0, chars(g, a).power ?? 0);
    const pb = Math.max(0, chars(g, second).power ?? 0);
    g.log(`${g.r(a)} fights ${g.r(second)}.`);
    markExileIfDies(ctx, ab.params.ReplaceDyingDefined);
    yield* dealDamage(g, a, { kind: 'object', id: second.id }, pa);
    yield* dealDamage(g, second, { kind: 'object', id: a.id }, pb);
    // "Whenever a creature you control fights" (Fight per creature, FightOnce once for the pair)
    for (const o of [a, second]) (g.s.turnInfo.tally ??= {})[`fought:${o.id}`] = 1;
    for (const o of [a, second]) emit(g, { type: 'Fought', card: o.id, player: o.controller });
    emit(g, { type: 'FoughtOnce', player: a.controller, extra: { cards: [a.id, second.id] } });
  },
});
