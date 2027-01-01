import type { CardFace, ScriptAbility } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import type { Ctx } from '../registry.js';
import { EngineUnsupported } from '../resolve.js';
import { resolveDefined } from '../defined.js';
import { addEffect, lasting } from '../effectsUtil.js';
import { CARD_TYPES, COLOR_NAME, parseInlineScript } from '../characteristics.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import type { GameObject } from '../state.js';
import { chooseCards, num } from './util.js';

// Vesuvan Shapeshifter
const cloneLasts = (d: string) => (d === 'UntilFacedown' ? { duration: 'forever' as const, ends: { faceDown: true } } : lasting(d));

export function copiedFace(ctx: Ctx, ab: ScriptAbility, from: GameObject): CardFace {
  const g = ctx.g;
  const p = ab.params;
  const face: CardFace = structuredClone(g.copiableFace(from));
  if (p.NewName) face.name = p.NewName;
  if (p.NonLegendary === 'True') face.types.supertypes = face.types.supertypes.filter((t) => t !== 'Legendary');
  // Taskmaster, Mercenary Mimic
  if (p.RemoveCardTypes === 'True') { face.types.cardTypes = []; face.types.supertypes = []; }
  if (p.RemoveSubTypes === 'True') face.types.subtypes = [];
  if (p.AddTypes) for (const t of p.AddTypes.split(/\s*[&,]\s*/).map((x) => x.trim()).filter(Boolean)) {
    if (CARD_TYPES.has(t.toLowerCase())) { if (!face.types.cardTypes.some((c) => c.toLowerCase() === t.toLowerCase())) face.types.cardTypes.push(t); }
    else if (t === 'Legendary') { if (!face.types.supertypes.includes(t)) face.types.supertypes.push(t); }
    else if (!face.types.subtypes.includes(t)) face.types.subtypes.push(t);
  }
  if (p.AddKeywords) face.keywords.push(...p.AddKeywords.split(/\s*&\s*/).map((x) => x.trim()));
  if (p.SetPower !== undefined) face.power = String(num(ctx, ab, 'SetPower', 0));
  if (p.SetToughness !== undefined) face.toughness = String(num(ctx, ab, 'SetToughness', 0));
  const colorsOf = (v: string) => v.split(/\s*[,&]\s*/).map((c) => COLOR_NAME[c.trim().toLowerCase()]).filter(Boolean);
  if (p.SetColor) face.colors = colorsOf(p.SetColor);
  if (p.AddColors) face.colors = [...new Set([...face.colors, ...colorsOf(p.AddColors)])];
  if (p.SetCreatureTypes) face.types.subtypes = p.SetCreatureTypes.split(/[\s,&]+/).filter(Boolean);
  if (p.AddSVars) for (const n of p.AddSVars.split(',').map((x) => x.trim())) if (ctx.svars[n] !== undefined) face.svars[n] = ctx.svars[n];
  if (p.AddTriggers) for (const n of p.AddTriggers.split(',').map((x) => x.trim())) {
    const t = ctx.svars[n] ? parseInlineScript(ctx.svars[n], 'T') : null;
    if (!t) throw new EngineUnsupported(`Clone AddTriggers ${n}`);
    face.triggers.push(t);
    const ex = t.params.Execute;
    if (ex && ctx.svars[ex] !== undefined && face.svars[ex] === undefined) face.svars[ex] = ctx.svars[ex];
  }
  // Cephalid Facetaker
  if (p.AddStaticAbilities) for (const n of p.AddStaticAbilities.split(',').map((x) => x.trim())) {
    const st = ctx.svars[n] ? parseInlineScript(ctx.svars[n], 'S') : null;
    if (!st) throw new EngineUnsupported(`Clone AddStaticAbilities ${n}`);
    face.statics.push(st);
  }
  return face;
}

registerEffect('Clone', {
  handledParams: ['IntoPlayTapped', 'RemoveCardTypes', 'RemoveSubTypes', 'Choices', 'ChoiceZone', 'ChoiceTitle', 'Defined', 'ValidTgts', 'TgtPrompt', 'ValidTgtsDesc', 'TargetMin', 'TargetMax', 'TgtZone', 'CloneTarget', 'Duration',
    'AddTypes', 'AddKeywords', 'SetPower', 'SetToughness', 'NewName', 'NonLegendary', 'AddTriggers', 'AddSVars', 'Optional', 'AILogic', 'SetColor', 'AddColors', 'SetCreatureTypes', 'GainThisAbility', 'ChoiceOptional', 'ExcludeChosen', 'AddStaticAbilities', 'CloneZone', 'RememberCloneOrigin'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    // what to copy
    let from: GameObject | undefined;
    if (p.Choices) {
      const fc = filterCtxOf(ctx);
      const zones = (p.ChoiceZone ?? 'Battlefield').toLowerCase().split(',').map((z) => z.trim());
      const pool = zones.flatMap((z) => g.inZone(z as 'battlefield')).filter((o) => o.id !== ctx.source?.id && !o.faceDown && matchesFilter(fc, p.Choices, o));
      if (!pool.length) { g.log(`${ctx.sourceName}: there is nothing to copy.`); return; }
      from = (yield* chooseCards(ctx, ctx.controller, pool, p.Optional === 'True' || p.ChoiceOptional === 'True' ? 0 : 1, 1, p.ChoiceTitle ?? `${ctx.sourceName}: choose what to copy`, 'other', undefined, false, { does: 'copy' }))[0];
    } else if (p.ValidTgts !== undefined) {
      const t = ctx.targets.find((x) => x.kind === 'object');
      from = t ? g.obj(t.id) : undefined;
    } else if (p.Defined) from = resolveDefined(ctx, p.Defined).objects[0];
    if (!from) return;
    // Brudiclad, Telchor Engineer
    if (p.CloneTarget && p.ExcludeChosen === 'True') {
      const others = resolveDefined(ctx, p.CloneTarget).objects.filter((o) => o.id !== from!.id && g.obj(o.id));
      for (const o of others) {
        const f2 = copiedFace(ctx, ab, from);
        if (p.Duration && p.Duration !== 'Permanent') addEffect(g, { controller: ctx.controller, source: ctx.source?.id, ...cloneLasts(p.Duration), objs: [o.id], mods: { copyFace: f2 }, untilPlayer: ctx.controller });
        else { g.obj(o.id)!.copyFace = f2; g.touch(); }
      }
      if (others.length) g.log(`${ctx.sourceName}: ${others.length} permanent${others.length > 1 ? 's become copies' : ' becomes a copy'} of ${g.nameOf(from)}.`);
      return;
    }
    // Infinite Reflection
    const tgts = p.CloneTarget ? resolveDefined(ctx, p.CloneTarget).objects : [(ctx.scratch.replacedCard as GameObject | undefined) ?? ctx.source];
    for (const tgt of p.CloneTarget?.startsWith('Valid ') ? tgts : tgts.slice(0, 1)) {
    const live = tgt ? g.obj(tgt.id) ?? (tgt === ctx.scratch.replacedCard ? tgt : undefined) : undefined;
    if (!live) continue;
    // Superior Spider-Man, Undercover Operative
    if (p.RememberCloneOrigin === 'True') ctx.remembered.push(from.id);
    const face = copiedFace(ctx, ab, from);
    if (p.GainThisAbility === 'True') {
      const own = ab.kind === 'AB' ? ab : ctx.trigger;
      if (own) {
        if (own.kind === 'AB') face.abilities.push(own); else face.triggers.push(own);
        for (const [k, v] of Object.entries(ctx.svars)) if (face.svars[k] === undefined) face.svars[k] = v;
      }
    }
    const name = g.nameOf(from);
    const was = !p.CloneTarget || live.id === ctx.source?.id ? ctx.sourceName : g.nameOf(live);
    if (p.Duration && p.Duration !== 'Permanent') {
      addEffect(g, { controller: ctx.controller, source: ctx.source?.id, ...cloneLasts(p.Duration), objs: [live.id], mods: { copyFace: face }, untilPlayer: ctx.controller });
    } else {
      live.copyFace = face;
      g.touch();
    }
    // "may enter tapped as a copy" (Vesuva)
    if (p.IntoPlayTapped === 'True') { live.tapped = true; const rx = ctx.scratch.replacedEvent as Record<string, unknown> | undefined; if (rx) rx.tapped = true; }
    g.log(`${was} ${live.zone === 'battlefield' ? 'becomes' : 'enters as'} a copy of ${name}.`);
    }
  },
});
