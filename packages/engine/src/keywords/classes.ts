// Class enchantments (716): "K:Class:<level>:<cost>:AddTrigger$ X | AddStaticAbility$ Y | AddReplacementEffect$ Z".
// The Class starts at level 1; "<cost>: Level N" is a sorcery-speed activated ability usable only at level N-1. Each level's
// granted lines (SVars of the card) apply while the Class is at that level or higher. Level is kept in obj.special.classLevel.
import type { ScriptAbility } from '@commandery/shared';
import { registerKeyword, registerEffect, registerTrigger, registerFilterPropPrefix, registerValue } from '../registry.js';
import { parseInlineScript } from '../characteristics.js';
import type { GameObject } from '../state.js';
import type { G } from '../core.js';
import { emit } from '../events.js';
import { svarClosure } from '../effects/animate.js';

export const classLevel = (o: GameObject): number => Number(o.special?.classLevel ?? 1);

interface Level { level: number; cost: string; grants: { key: string; name: string }[] }
function parseClass(arg: string): Level | null {
  const m = /^(\d+):([^:]*):(.*)$/.exec(arg);
  if (!m) return null;
  const grants: Level['grants'] = [];
  for (const part of m[3].split('|')) {
    const mm = /^\s*(AddTrigger|AddStaticAbility|AddReplacementEffect|AddAbility)\$\s*(.+?)\s*$/.exec(part);
    if (!mm) return null;
    for (const nm of mm[2].split(/\s*&\s*/)) grants.push({ key: mm[1], name: nm });
  }
  return { level: parseInt(m[1], 10), cost: m[2].trim(), grants };
}
const KIND: Record<string, 'T' | 'S' | 'R' | 'AB'> = { AddTrigger: 'T', AddStaticAbility: 'S', AddReplacementEffect: 'R', AddAbility: 'AB' };

function granted(g: G, o: GameObject, arg: string, kind: 'T' | 'S' | 'R' | 'AB'): { ab: ScriptAbility; svars: Record<string, string> }[] {
  const lv = parseClass(arg);
  if (!lv || classLevel(o) < lv.level) return [];
  const svars = g.face(o).svars;
  const out: { ab: ScriptAbility; svars: Record<string, string> }[] = [];
  for (const gr of lv.grants) {
    if (KIND[gr.key] !== kind) continue;
    const line = svars[gr.name];
    const ab = line ? parseInlineScript(line, kind) : null;
    if (ab) out.push({ ab, svars: svarClosure(svars, [gr.name]) });
  }
  return out;
}

registerKeyword('Class', {
  abilities(g, o, arg) {
    const lv = parseClass(arg);
    if (!lv) return [];
    const levelUp = parseInlineScript(`AB$ ClassLevelUp | Cost$ ${lv.cost} | SorcerySpeed$ True | ClassLevel$ ${lv.level} | IsPresent$ Card.Self+classLevelEQ${lv.level - 1} | PresentZone$ Battlefield | SpellDescription$ Level ${lv.level}`, 'AB');
    return [...(levelUp ? [levelUp] : []), ...granted(g, o, arg, 'AB').map((x) => x.ab)];
  },
  triggers(g, o, arg) { return granted(g, o, arg, 'T').map((x) => ({ trigger: x.ab, svars: x.svars })); },
  statics(g, o, arg) { return granted(g, o, arg, 'S').map((x) => ({ st: x.ab, svars: x.svars })); },
  replacements(g, o, arg) { return granted(g, o, arg, 'R').map((x) => ({ repl: x.ab, svars: x.svars })); },
});

registerEffect('ClassLevelUp', {
  handledParams: ['ClassLevel'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const me = ctx.source && g.obj(ctx.source.id);
    if (!me || me.zone !== 'battlefield') return;
    const n = parseInt(ab.params.ClassLevel ?? '2', 10);
    if (classLevel(me) >= n) return;
    (me.special ??= {}).classLevel = n;
    g.touch();
    g.log(`${g.r(me.id)} becomes level ${n}.`);
    emit(g, { type: 'ClassLevelGained', card: me.id, player: me.controller, amount: n });
  },
});

registerTrigger('ClassLevelGained', {
  handledParams: ['ClassLevel', 'ValidCard'],
  events: ['ClassLevelGained'],
  matches(tc, ev) {
    if (ev.card !== tc.source.id) return false;
    const want = tc.trig.params.ClassLevel;
    return !want || Number(want) === ev.amount;
  },
});

registerFilterPropPrefix('classLevelEQ', (_fc, c, arg) => typeof c !== 'string' && classLevel(c) === Number(arg));
registerFilterPropPrefix('classLevelGE', (_fc, c, arg) => typeof c !== 'string' && classLevel(c) >= Number(arg));
registerValue('Count$ClassLevel', (ctx) => (ctx.source ? classLevel(ctx.source) : 1));
