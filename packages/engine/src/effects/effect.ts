// `Effect` (basic): creates short-lived continuous effects / delayed triggered abilities.
import type { ScriptAbility } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { addEffect, durationFromForge } from '../effectsUtil.js';
import { evalNum } from '../values.js';
import { parseInlineScript } from '../characteristics.js';
import type { Mods, DelayedTrigger } from '../state.js';
import { EngineUnsupported } from '../resolve.js';
import { resolveDefined } from '../defined.js';
import { matchesFilter, filterCtxFor } from '../filters.js';

/** Params of an `Effect`'s embedded static (`StaticAbilities$ Foo` -> `SVar:Foo:Mode$ Continuous | ...`) that the handler understands. Shared with cardSupport. */
export const EFFECT_STATIC_PARAMS = ['Mode', 'Affected', 'AffectedDefined', 'AddPower', 'AddToughness', 'SetPower', 'SetToughness', 'AddKeyword', 'RemoveKeyword', 'RemoveAllAbilities', 'Description', 'EffectZone', 'AdjustLandPlays'];

registerEffect('Effect', {
  handledParams: ['StaticAbilities', 'Triggers', 'Duration', 'Name', 'RememberObjects', 'ImprintCards', 'EffectOwner', 'AILogic', 'Image', 'ValidTgts', 'Defined', 'SVars', 'Abilities', 'ReplacementEffects', 'Boon', 'ExileOnMoved'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.ReplacementEffects || p.Abilities) throw new EngineUnsupported('Effect with replacement effects / abilities');
    const dur = durationFromForge(p.Duration);
    if (p.StaticAbilities) {
      for (const nm of p.StaticAbilities.split(',').map((x) => x.trim())) {
        const line = ctx.svars[nm];
        const st = line ? parseInlineScript(line, 'S') : null;
        if (!st) throw new EngineUnsupported(`Effect static ${nm}`);
        if (st.api !== 'Continuous') throw new EngineUnsupported(`Effect static mode ${st.api}`);
        const sp = st.params;
        if (sp.AdjustLandPlays !== undefined) {
          // "You may play an additional land this turn." (Explore, Exploration-style one-shots): the extra drop lasts until end of turn
          if (!['You', undefined].includes(sp.Affected) || (dur !== 'eot')) throw new EngineUnsupported(`Effect static AdjustLandPlays ${sp.Affected ?? ''}`);
          const n = evalNum(ctx, sp.AdjustLandPlays);
          g.player(ctx.controller).landsPlayableExtra += n;
          g.touch();
          g.log(`${g.pn(ctx.controller)} may play ${n === 1 ? 'an additional land' : `${n} additional lands`} this turn.`);
          continue;
        }
        const ev = (k: string): number | undefined => (sp[k] !== undefined ? evalNum(ctx, sp[k]) : undefined);
        const mods: Mods = {};
        if (sp.AddPower !== undefined) mods.addPower = ev('AddPower');
        if (sp.AddToughness !== undefined) mods.addToughness = ev('AddToughness');
        if (sp.SetPower !== undefined) mods.setPower = ev('SetPower');
        if (sp.SetToughness !== undefined) mods.setToughness = ev('SetToughness');
        if (sp.AddKeyword) mods.addKeywords = sp.AddKeyword.split(/\s*&\s*/).map((x) => x.trim());
        if (sp.RemoveKeyword) mods.removeKeywords = sp.RemoveKeyword.split(/\s*&\s*/).map((x) => x.trim());
        if (sp.RemoveAllAbilities === 'True') mods.removeAllAbilities = true;
        for (const k of Object.keys(sp)) if (!EFFECT_STATIC_PARAMS.includes(k)) throw new EngineUnsupported(`Effect static param ${k}`);
        let objs: string[] | undefined;
        let filter: string | undefined;
        if (sp.AffectedDefined) objs = resolveDefined(ctx, sp.AffectedDefined).objects.map((o) => o.id);
        else filter = sp.Affected ?? 'Creature';
        if (!objs && filter) {
          // freeze the affected set at resolution time (rule 611.2c: continuous effects from resolving spells affect only objects at that time)
          const fc = filterCtxFor(g, ctx.controller, ctx.source, ctx.svars);
          objs = g.inZone('battlefield').filter((o) => matchesFilter(fc, filter!, o)).map((o) => o.id);
          filter = undefined;
        }
        addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: dur, objs, filter, mods, untilPlayer: ctx.controller });
      }
    }
    if (p.Triggers) {
      for (const nm of p.Triggers.split(',').map((x) => x.trim())) {
        const line = ctx.svars[nm];
        const trig = line ? parseInlineScript(line, 'T') : null;
        if (!trig) throw new EngineUnsupported(`Effect trigger ${nm}`);
        const exec = svarAbility(ctx.svars, trig.params.Execute) as ScriptAbility | undefined;
        if (!exec) throw new EngineUnsupported('Effect trigger without Execute');
        const dt: DelayedTrigger = {
          id: ++g.s.nextMisc, controller: ctx.controller, source: ctx.source?.id, sourceName: ctx.sourceName, mode: trig.api, params: trig.params, execute: exec, svars: ctx.svars,
          remembered: [...ctx.remembered], oneShot: false, turn: g.s.turn, expireEndOfTurn: dur === 'eot',
        };
        g.s.delayed.push(dt);
      }
    }
  },
});

registerEffect('DelayedTrigger', {
  handledParams: ['Mode', 'Phase', 'Execute', 'RememberObjects', 'ThisTurn', 'TriggerDescription', 'DelayedTriggerDefinedPlayer', 'CopyTriggeringObjects', 'ValidPlayer', 'ValidCard', 'Origin', 'Destination', 'TriggerZones', 'Static', 'ValidSpell'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const exec = svarAbility(ctx.svars, p.Execute);
    if (!exec) throw new EngineUnsupported('DelayedTrigger without Execute');
    const rem: string[] = [];
    if (p.RememberObjects) {
      const names = p.RememberObjects.split(',').map((x) => x.trim());
      for (const n of names) {
        if (n === 'RememberedLKI' || n === 'Remembered') rem.push(...ctx.remembered);
        else { const r = resolveDefined(ctx, n); rem.push(...r.objects.map((o) => o.id), ...r.players.map((x) => 'p:' + x)); }
      }
    }
    const params = { ...p };
    delete params.Mode; delete params.Execute; delete params.RememberObjects;
    const dt: DelayedTrigger = {
      id: ++g.s.nextMisc, controller: ctx.controller, source: ctx.source?.id, sourceName: ctx.sourceName, mode: p.Mode ?? 'Phase', params, execute: exec, svars: ctx.svars,
      remembered: rem, oneShot: true, turn: g.s.turn, expireEndOfTurn: p.ThisTurn === 'True',
    };
    g.s.delayed.push(dt);
  },
});
