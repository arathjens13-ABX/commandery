// Clone (CR 707): "You may have CARDNAME enter as a copy of any creature on the battlefield" (as an ETB replacement), and
// "CARDNAME becomes a copy of target creature [until end of turn]". Copiable values are the copied object's face (its own
// copy effects included), plus the listed exceptions (AddTypes / AddKeywords / SetPower / NonLegendary / NewName / AddTriggers).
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

// "until CARDNAME is turned face down" (Vesuvan Shapeshifter): lasts until setState turns it over, not until end of turn
const cloneLasts = (d: string) => (d === 'UntilFacedown' ? { duration: 'forever' as const, ends: { faceDown: true } } : lasting(d));

export function copiedFace(ctx: Ctx, ab: ScriptAbility, from: GameObject): CardFace {
  const g = ctx.g;
  const p = ab.params;
  const face: CardFace = structuredClone(g.copiableFace(from));
  if (p.NewName) face.name = p.NewName;
  if (p.NonLegendary === 'True') face.types.supertypes = face.types.supertypes.filter((t) => t !== 'Legendary');
  // "he's a legendary Human Mercenary Villain creature" (Taskmaster): the copied types are replaced, not added to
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
  // "except it's a blue Bird / it's black in addition to its other colors"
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
  // "except it's 1/4 and has 'This creature can't be blocked'" (Cephalid Facetaker)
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
      from = (yield* chooseCards(ctx, ctx.controller, pool, p.Optional === 'True' || p.ChoiceOptional === 'True' ? 0 : 1, 1, p.ChoiceTitle ?? `${ctx.sourceName}: choose what to copy`))[0];
    } else if (p.ValidTgts !== undefined) {
      const t = ctx.targets.find((x) => x.kind === 'object');
      from = t ? g.obj(t.id) : undefined;
    } else if (p.Defined) from = resolveDefined(ctx, p.Defined).objects[0];
    if (!from) return;
    // what becomes the copy
    // "each other token you control becomes a copy of that token" (Brudiclad): CloneTarget can name several; ExcludeChosen skips the original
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
    // "each other nontoken creature you control becomes a copy" (Infinite Reflection): CloneTarget$ Valid ... names several
    const tgts = p.CloneTarget ? resolveDefined(ctx, p.CloneTarget).objects : [(ctx.scratch.replacedCard as GameObject | undefined) ?? ctx.source];
    for (const tgt of p.CloneTarget?.startsWith('Valid ') ? tgts : tgts.slice(0, 1)) {
    const live = tgt ? g.obj(tgt.id) ?? (tgt === ctx.scratch.replacedCard ? tgt : undefined) : undefined;
    if (!live) continue;
    // "when you do, exile that card" (Superior Spider-Man), "if you control that creature" (Undercover Operative)
    if (p.RememberCloneOrigin === 'True') ctx.remembered.push(from.id);
    const face = copiedFace(ctx, ab, from);
    // "except it has this ability": the activated ability (or the trigger) that made the copy carries over, with its SVars
    if (p.GainThisAbility === 'True') {
      const own = ab.kind === 'AB' ? ab : ctx.trigger;
      if (own) {
        if (own.kind === 'AB') face.abilities.push(own); else face.triggers.push(own);
        for (const [k, v] of Object.entries(ctx.svars)) if (face.svars[k] === undefined) face.svars[k] = v;
      }
    }
    const name = g.nameOf(from);
    if (p.Duration && p.Duration !== 'Permanent') {
      addEffect(g, { controller: ctx.controller, source: ctx.source?.id, ...cloneLasts(p.Duration), objs: [live.id], mods: { copyFace: face }, untilPlayer: ctx.controller });
    } else {
      live.copyFace = face;
      g.touch();
    }
    // "may enter tapped as a copy" (Vesuva)
    if (p.IntoPlayTapped === 'True') { live.tapped = true; const rx = ctx.scratch.replacedEvent as Record<string, unknown> | undefined; if (rx) rx.tapped = true; }
    g.log(`${ctx.sourceName} ${live.zone === 'battlefield' ? 'becomes' : 'enters as'} a copy of ${name}.`);
    }
  },
});
