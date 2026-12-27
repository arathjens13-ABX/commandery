import { registerEffect } from '../registry.js';
import { emit } from '../events.js';
import { addEffect, removeEffects, lasting } from '../effectsUtil.js';
import { subjects, num, onlyTargetedPlayers } from './util.js';
import { CARD_TYPES, COLOR_NAME, parseInlineScript } from '../characteristics.js';
import { EngineUnsupported } from '../resolve.js';
import { atNextEndStep } from './combatMisc.js';

const LAND_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Power-Plant', 'Tower', 'Urza\'s', 'Cave', 'Sphere', 'Town'];
const ENCHANTMENT_TYPES = ['Aura', 'Background', 'Cartouche', 'Case', 'Class', 'Curse', 'Role', 'Room', 'Rune', 'Saga', 'Shard', 'Shrine'];

/** The named SVars plus every SVar they mention, transitively (Execute$, SubAbility$, values ...). */
export function svarClosure(all: Record<string, string>, names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const todo = [...names];
  while (todo.length) {
    const n = todo.pop()!;
    if (out[n] !== undefined || all[n] === undefined) continue;
    out[n] = all[n];
    for (const w of all[n].match(/[A-Za-z][A-Za-z0-9_]*/g) ?? []) if (all[w] !== undefined && out[w] === undefined) todo.push(w);
  }
  return out;
}
import type { Mods } from '../state.js';
import type { Color } from '@commandery/shared';
import { matchesFilter, filterCtxFor, filterCtxOf } from '../filters.js';

function build(ctx: Parameters<typeof num>[0], ab: Parameters<typeof num>[1]): Mods {
  const p = ab.params;
  const m: Mods = {};
  if (p.Power !== undefined) m.setPower = num(ctx, ab, 'Power', 0);
  if (p.Toughness !== undefined) m.setToughness = num(ctx, ab, 'Toughness', 0);
  if (p.Types) {
    const items = p.Types.split(',').map((x) => x.trim());
    m.addTypes = items.filter((t) => CARD_TYPES.has(t.toLowerCase())).map((t) => t.toLowerCase());
    m.addSubtypes = items.filter((t) => !CARD_TYPES.has(t.toLowerCase()));
  }
  if (p.RemoveTypes) m.removeTypes = p.RemoveTypes.split(',').map((x) => x.trim().toLowerCase());
  if (p.RemoveCreatureTypes === 'True') m.removeCreatureTypes = true;
  if (p.Colors) {
    const cols = p.Colors.split(',').map((x) => COLOR_NAME[x.trim().toLowerCase()]).filter((x): x is Color => !!x);
    if (p.OverwriteColors === 'True') m.setColors = cols; else m.addColors = cols;
  }
  if (p.RemoveAllAbilities === 'True') m.removeAllAbilities = true;
  if (p.Name) m.setName = p.Name.replace(/; /g, ', ');
  if (p.AddAllCreatureTypes === 'True') m.allCreatureTypes = true;
  // "loses all other card types" (Kenrith's Transformation-likes): every card type it doesn't gain
  if (p.RemoveCardTypes === 'True') m.removeTypes = [...CARD_TYPES].filter((t) => !(m.addTypes ?? []).includes(t));
  if (p.RemoveLandTypes === 'True') m.removeSubtypes = [...(m.removeSubtypes ?? []), ...LAND_TYPES];
  if (p.RemoveEnchantmentTypes === 'True') m.removeSubtypes = [...(m.removeSubtypes ?? []), ...ENCHANTMENT_TYPES];
  // granted script lines: Triggers$ / Abilities$ / staticAbilities$ / Replacements$ name SVars of the source
  const scripts: NonNullable<Mods['addScripts']> = [];
  const grant = (key: string, kind: 'T' | 'AB' | 'S' | 'R') => {
    if (!p[key]) return;
    for (const nm of p[key].split(/\s*[,&]\s*/).map((x) => x.trim()).filter(Boolean)) {
      const line = ctx.svars[nm];
      const parsed = line ? parseInlineScript(line, kind) : null;
      if (!parsed) throw new EngineUnsupported(`Animate ${key} ${nm}`);
      scripts.push({ kind, ab: parsed, svars: svarClosure(ctx.svars, [nm, ...(p.sVars ?? '').split(',').map((x) => x.trim()).filter(Boolean)]) });
    }
  };
  grant('Triggers', 'T'); grant('Abilities', 'AB'); grant('staticAbilities', 'S'); grant('StaticAbilities', 'S'); grant('Replacements', 'R');
  if (scripts.length) m.addScripts = scripts;
  if (p.Keywords) m.addKeywords = p.Keywords.split(/\s*&\s*/).map((x) => x.trim());
  // "HiddenKeywords$ CARDNAME can't attack or block." (Opportunistic Dragon): only the ones combat.ts enforces
  if (p.HiddenKeywords) {
    const hk = p.HiddenKeywords.split(/\s*&\s*/).map((x) => x.trim());
    if (!hk.every((k) => /^CARDNAME (can't (attack or block|block|attack)|must be blocked if able)\.?$/.test(k))) throw new EngineUnsupported(`Animate hidden keyword ${p.HiddenKeywords}`);
    m.addKeywords = [...(m.addKeywords ?? []), ...hk];
  }
  // Licids: "loses this ability" and "you may pay {cost} to end this effect"
  if (p.RemoveThisAbility === 'True') m.removeAbilityRaw = [ab.raw];
  if (p.RevertCost) {
    const rv = parseInlineScript(`AB$ KWLicidRevert | Cost$ ${p.RevertCost} | SpellDescription$ Pay ${p.RevertCost} to end this effect.`, 'AB');
    if (rv) { m.licid = true; m.addScripts = [...(m.addScripts ?? []), { kind: 'AB', ab: rv, svars: {} }]; }
  }
  if (p.RemoveKeywords) m.removeKeywords = p.RemoveKeywords.split(/\s*&\s*/).map((x) => x.trim());
  if (p.CantHaveKeyword) m.cantHaveKeywords = p.CantHaveKeyword.split(/\s*&\s*/).map((x) => x.trim());
  return m;
}
const PARAMS = ['Name', 'AtEOT', 'AddAllCreatureTypes', 'RemoveAllAbilities', 'RemoveCardTypes', 'RemoveLandTypes', 'RemoveEnchantmentTypes', 'LeaveBattlefield', 'Triggers', 'Abilities', 'staticAbilities', 'StaticAbilities', 'Replacements', 'sVars', 'Power', 'Toughness', 'Types', 'RemoveTypes', 'RemoveCreatureTypes', 'Colors', 'OverwriteColors', 'Keywords', 'RemoveKeywords', 'CantHaveKeyword', 'HiddenKeywords', 'Duration', 'Defined', 'ValidTgts', 'RememberAnimated', 'Permanent', 'Crew', 'RemoveThisAbility', 'RevertCost'];

registerEffect('Animate', {
  handledParams: PARAMS,
  *resolve(ctx, ab) {
    // "Whenever CARDNAME becomes crewed" (Ghost Ark, Mobilizer Mech)
    if (ab.params.Crew === 'True' && ctx.source) emit(ctx.g, { type: 'BecomesCrewed', card: ctx.source.id, player: ctx.controller, extra: { crew: ctx.g.obj(ctx.source.id)?.special?.crewedBy } });
    const objs = subjects(ctx, ab, 'Self').objects.filter((o) => ctx.g.obj(o.id));
    if (!objs.length) return;
    const dur = ab.params.Permanent === 'True' ? { duration: 'forever' as const } : lasting(ab.params.Duration);
    addEffect(ctx.g, { controller: ctx.controller, source: ctx.source?.id, ...dur, objs: objs.map((o) => o.id), mods: build(ctx, ab), untilPlayer: ctx.controller });
    if (ab.params.LeaveBattlefield === 'Exile') for (const o of objs) { const live = ctx.g.obj(o.id); if (live?.zone === 'battlefield') (live.special ??= {}).exileOnLeave = 1; }
    if (ab.params.AtEOT) atNextEndStep(ctx, objs.map((o) => o.id), ab.params.AtEOT);
  },
});
registerEffect('AnimateAll', {
  handledParams: [...PARAMS, 'ValidCards'],
  *resolve(ctx, ab) {
    const fc = filterCtxOf(ctx);
    fc.x = ctx.x; fc.scratch = ctx.scratch;
    if (!fc.targets) fc.targets = ctx.targets;
    fc.imprinted ??= ctx.imprinted;
    if (!fc.remembered) fc.remembered = ctx.remembered;
    const objs = onlyTargetedPlayers(ctx, ab, ctx.g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.ValidCards ?? 'Creature', o)));
    if (!objs.length) return;
    addEffect(ctx.g, { controller: ctx.controller, source: ctx.source?.id, ...lasting(ab.params.Duration), objs: objs.map((o) => o.id), mods: build(ctx, ab), untilPlayer: ctx.controller });
    if (ab.params.AtEOT) atNextEndStep(ctx, objs.map((o) => o.id), ab.params.AtEOT);
  },
});

// Licid (and friends): pay the revert cost to end the Animate effect; it stops being an Aura and becomes a creature again, unattached.
registerEffect('KWLicidRevert', {
  handledParams: [],
  *resolve(ctx) {
    const me = ctx.source && ctx.g.obj(ctx.source.id);
    if (!me) return;
    removeEffects(ctx.g, (e) => !!e.mods.licid && e.source === me.id);
    me.attachedTo = undefined;
    ctx.g.log(`${ctx.g.nameOf(me)} stops being an Aura and becomes a creature again.`);
    ctx.g.touch();
  },
});
