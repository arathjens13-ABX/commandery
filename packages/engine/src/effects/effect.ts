import { atNextEndStep } from './combatMisc.js';
import type { PlayerId } from '@commandery/shared';
import { parseCosts } from '../costs.js';
import { counterKey } from '../values.js';
// `Effect` (basic): creates short-lived continuous effects / delayed triggered abilities.
import type { Gen } from '../util.js';
import type { ScriptAbility } from '@commandery/shared';
import { getReplacement, registerEffect, getStatic } from '../registry.js';
import type { Ctx } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { addEffect, durationFromForge } from '../effectsUtil.js';
import { evalNum } from '../values.js';
import { chars, parseInlineScript } from '../characteristics.js';
import type { Mods, DelayedTrigger } from '../state.js';
import { EngineUnsupported } from '../resolve.js';
import { resolveDefined } from '../defined.js';
import { matchesFilter, filterCtxFor, filterCtxOf } from '../filters.js';

/** Params of an `Effect`'s embedded static (`StaticAbilities$ Foo` -> `SVar:Foo:Mode$ Continuous | ...`) that the handler understands. Shared with cardSupport. */
export const EFFECT_STATIC_PARAMS = ['RemoveLandTypes', 'Mode', 'Affected', 'AffectedDefined', 'AddPower', 'AddToughness', 'SetPower', 'SetToughness', 'AddKeyword', 'RemoveKeyword', 'RemoveAllAbilities', 'Description', 'EffectZone', 'AdjustLandPlays', 'AffectedZone', 'AddHiddenKeyword', 'SetMaxHandSize', 'RaiseMaxHandSize', 'AddType', 'RemoveCardTypes', 'Goad', 'AddTrigger', 'AddAbility', 'AddStaticAbility', 'AddSVar', 'GainControl', 'ControlVote', 'RemoveCreatureTypes', 'SetColor'];

/** What an Effect's Abilities$ may do (effectAbilities.ts). DealDamage and GainLife are an emblem's abilities: they use the stack. */
export const EFFECT_ABILITY_APIS = ['Mana', 'PreventDamage', 'ChangeZone', 'DealDamage', 'GainLife'];

registerEffect('Effect', {
  handledParams: ['ExileOnLost', 'OneOff', 'Stackable', 'StaticAbilities', 'Triggers', 'Duration', 'Name', 'RememberObjects', 'ImprintCards', 'EffectOwner', 'AILogic', 'Image', 'ValidTgts', 'Defined', 'SVars', 'Abilities', 'ReplacementEffects', 'Boon', 'RememberLKI', 'ExileOnMoved', 'SetChosenNumber', 'ForgetOnPhasedIn', 'ForgetOnMoved', 'AtEOT', 'sVars', 'Unique', 'AddSVar', 'CounterType', 'CounterNum'],
  *resolve(ctx, ab) {
    // Oubliette-style "until CARDNAME leaves" phasing: the Phases effect locks it and sba.ts phases it back in
    if (ab.params.ForgetOnPhasedIn === 'True') return;
    // "... Exile CARDNAME at the beginning of the next end step" (Dark Maze)
    if (ab.params.AtEOT && ctx.source?.zone === 'battlefield') atNextEndStep(ctx, [ctx.source.id], ab.params.AtEOT);
    const g = ctx.g;
    const p = ab.params;
    // the effect's "chosen number" (Droning Bureaucrats: "each creature with mana value X") lives on its source here
    if (p.SetChosenNumber !== undefined && ctx.source) ctx.source.chosen.number = evalNum(ctx, p.SetChosenNumber);
    // abilities the effect gives a player ("you may pay 1 life: add {C}"): parsed up front so an unknown one is reported before anything happens
    const given = (p.Abilities ?? '').split(',').map((x) => x.trim()).filter(Boolean).map((nm) => {
      const parsed = ctx.svars[nm] ? parseInlineScript(ctx.svars[nm].replace(/^ST\$/, 'AB$'), 'AB') : null;
      if (!parsed || !EFFECT_ABILITY_APIS.includes(parsed.api) || parseCosts(parsed.params.Cost).unsupported.length) throw new EngineUnsupported('Effect with abilities');
      return parsed;
    });
    const delayedBefore = new Set(g.s.delayed.map((d) => d.id));
    // "Stackable$ False": a second copy of the same named effect (an emblem you already have) adds nothing
    if (p.Stackable === 'False' && p.Name && g.s.effects.some((e) => e.name === p.Name && e.controller === ctx.controller)) return;
    // Unique$ True: a mark on a player ("damaged by Gollum"), one each, read back by name
    if (p.Unique === 'True' && p.Name) {
      const owner = p.EffectOwner ? resolveDefined(ctx, p.EffectOwner).players[0] ?? ctx.controller : ctx.controller;
      if (!g.s.effects.some((e) => e.name === p.Name && e.controller === owner)) {
        addEffect(g, { controller: owner, source: ctx.source?.id, duration: durationFromForge(p.Duration), mods: {}, untilPlayer: owner });
        g.s.effects[g.s.effects.length - 1].name = p.Name;
      }
      if (!p.StaticAbilities && !p.Triggers && !p.ReplacementEffects) return;
    }
    const before = new Set(g.s.effects.map((e) => e.id));
    try {
      yield* resolveEffectBody(ctx, ab);
      if (given.length) {
        addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: durationFromForge(p.Duration), mods: {}, untilPlayer: ctx.controller });
        const e = g.s.effects[g.s.effects.length - 1];
        e.abilities = { list: given, svars: { ...ctx.svars }, remembered: [...ctx.remembered, ...rememberedObjects(ctx, p)], sourceName: ctx.sourceName, delayed: g.s.delayed.filter((d) => !delayedBefore.has(d.id)).map((d) => d.id), ...(p.ForgetOnMoved === 'Exile' ? { forgetMoved: 'exile' as const } : {}) };
      }
    } finally {
      if (p.Name) for (const e of g.s.effects) if (!before.has(e.id)) e.name = p.Name;
    }
  },
});

function* resolveEffectBody(ctx: Ctx, ab: ScriptAbility): Gen<void> {
  {
    const g = ctx.g;
    const p = ab.params;
    // "for as long as CARDNAME remains tapped" (Immovable Rod): over when the source untaps or leaves (cleanupEffects)
    const dur = p.Duration?.trim() === 'UntilUntaps' ? 'whileSource' : durationFromForge(p.Duration);
    if (p.ReplacementEffects) {
      const rem: string[] = [...ctx.remembered, ...chosenMarks(ctx)];
      for (const n of (p.RememberObjects ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
        if (n === 'Remembered' || n === 'RememberedCard' || n === 'RememberedLKI' || n === 'DirectRemembered') continue;
        const r = resolveDefined(ctx, n); rem.push(...r.objects.map((o) => o.id), ...r.players.map((x) => 'p:' + x));
      }
      const owner = p.EffectOwner ? resolveDefined(ctx, p.EffectOwner).players[0] ?? ctx.controller : ctx.controller;
      for (const nm of p.ReplacementEffects.split(',').map((x) => x.trim())) {
        const line = ctx.svars[nm];
        const r = line ? parseInlineScript(line, 'R') : null;
        if (!r || !getReplacement(r.api)) throw new EngineUnsupported(`Effect replacement ${nm}`);
        addEffect(g, { controller: owner, source: ctx.source?.id, duration: dur, mods: {}, untilPlayer: owner });
        const imprinted = (p.ImprintCards ?? '').split(',').map((x) => x.trim()).filter(Boolean).flatMap((n) => resolveDefined(ctx, n).objects.map((o) => o.id));
        g.s.effects[g.s.effects.length - 1].repl = { line: r, svars: { ...ctx.svars }, remembered: rem, sourceName: ctx.sourceName, ...(imprinted.length ? { imprinted } : {}) };
      }
    }
    const effectsBefore = g.s.effects.length;
    let spellGrantOnly = false;
    if (p.StaticAbilities) {
      for (const nm of p.StaticAbilities.split(',').map((x) => x.trim())) {
        const line = ctx.svars[nm];
        const st = line ? parseInlineScript(line, 'S') : null;
        if (!st) throw new EngineUnsupported(`Effect static ${nm}`);
        if (st.api !== 'Continuous') {
          // a rules-modifying static (CantBlockBy, CantAttack, MustAttack, ReduceCost, ...): keep the line itself; statics.ts queries it
          if (!st.api.split(',').every((m) => getStatic(m))) throw new EngineUnsupported(`Effect static mode ${st.api}`);
          const rem: string[] = [...ctx.remembered, ...chosenMarks(ctx)];
          for (const n of (p.RememberObjects ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
            if (n === 'Remembered' || n === 'RememberedCard' || n === 'RememberedLKI' || n === 'DirectRemembered') continue;
            const r = resolveDefined(ctx, n); rem.push(...r.objects.map((o) => o.id), ...r.players.map((x) => 'p:' + x));
          }
          const owner = p.EffectOwner ? resolveDefined(ctx, p.EffectOwner).players[0] ?? ctx.controller : ctx.controller;
          addEffect(g, { controller: owner, source: ctx.source?.id, duration: dur, mods: {}, untilPlayer: owner });
          g.s.effects[g.s.effects.length - 1].st = { line: st, svars: { ...ctx.svars }, remembered: rem, sourceName: ctx.sourceName };
          const later = ctx.scratch.nextTurnOf as PlayerId | undefined;
          if (later) Object.assign(g.s.effects[g.s.effects.length - 1], { onlyTurnOf: later, duration: 'forever' });
          continue;
        }
        const sp = st.params;
        // "The next red or green creature spell you cast this turn can be cast without paying its mana cost." (World War Hulk):
        // one spell only, whichever matching card it is, and casting any matching spell uses it up
        if (sp.MayPlay === 'True' && p.ForgetOnCast && sp.MayPlayWithoutManaCost === 'True' && (!sp.ValidSA || sp.ValidSA === 'Spell') && dur === 'eot') {
          (g.s.nextSpellGrants ??= []).push({ id: ++g.s.nextMisc, controller: ctx.controller, filter: p.ForgetOnCast, keywords: [], turn: g.s.turn, source: ctx.source?.id, free: (sp.AffectedZone ?? 'Hand').toLowerCase().split(',').map((z) => z.trim()).filter((z) => z !== 'stack') });
          g.touch();
          g.log(`${g.pn(ctx.controller)}'s next such spell this turn can be cast without paying its mana cost.`);
          continue;
        }
        // hands and library tops: "plays with their hand revealed", "you may play cards from that player's hand / the top
        // of their library" (Sen Triplets, Xanathar, Stromgald Spy) cover whatever is there at the time, so they stay live
        const liveZones = (sp.AffectedZone ?? '').toLowerCase().split(',').map((z) => z.trim()).every((z) => z === 'hand' || z === 'library');
        if (liveZones && Object.keys(sp).every((k) => LIVE_LOOK_PLAY.includes(k)) && (sp.MayLookAt || (sp.MayPlay === 'True' && /RememberedPlayer/.test(sp.Affected ?? '')))) {
          addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: dur, mods: {} });
          g.s.effects[g.s.effects.length - 1].st = { line: st, svars: { ...ctx.svars }, remembered: [...ctx.remembered, ...rememberedObjects(ctx, p)], sourceName: ctx.sourceName };
          continue;
        }
        if (sp.MayPlay === 'True') { grantPlay(ctx, p, sp); continue; }
        // "If you do, it has affinity for artifacts." (Chiss-Goria): goes with the permission this effect just gave
        if (sp.Affected === 'Card.CastSa Spell.MayPlaySource' && /^Affinity:/.test(sp.AddKeyword ?? '')) {
          for (const gr of g.s.playGrants ?? []) if (gr.source === ctx.source?.id && gr.turn === g.s.turn) gr.affinity = sp.AddKeyword.slice('Affinity:'.length);
          continue;
        }
        // "You choose which creatures block this combat and how those creatures block" (Odric, Brutal Hordechief)
        if ((sp.DeclaresBlockers === 'You' || sp.DeclaresAttackers === 'You') && Object.keys(sp).every((k) => ['Mode', 'Affected', 'DeclaresBlockers', 'DeclaresAttackers', 'Description', 'EffectZone'].includes(k))) {
          if (sp.DeclaresBlockers) (g.s.blockDeciders ??= []).push({ by: ctx.controller, affected: sp.Affected ?? 'Player', turn: g.s.turn });
          if (sp.DeclaresAttackers) (g.s.attackDeciders ??= []).push({ by: ctx.controller, turn: g.s.turn });
          g.touch();
          continue;
        }
        // "Until end of turn, you may look at face-down creatures you don't control" (Lumbering Laundry)
        if (sp.MayLookAt === 'You' && sp.Affected === 'Creature.faceDown+YouDontCtrl' && dur === 'eot') {
          g.s.turnInfo.lookFaceDown = [...(g.s.turnInfo.lookFaceDown ?? []), ctx.controller];
          g.touch();
          continue;
        }
        // "You may look at that card for as long as it remains exiled" (Intet, Ugin the Ineffable): a face-down exiled card's viewer
        if (sp.MayLookAt && Object.keys(sp).every((k) => ['Mode', 'Affected', 'AffectedZone', 'MayLookAt', 'Description', 'EffectZone'].includes(k)) && (sp.AffectedZone ?? 'Exile') === 'Exile') {
          const rem: string[] = [...ctx.remembered];
          for (const n of (p.RememberObjects ?? '').split(',').map((x) => x.trim()).filter(Boolean)) if (!['Remembered', 'RememberedCard', 'DirectRemembered'].includes(n)) rem.push(...resolveDefined(ctx, n).objects.map((o) => o.id));
          const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
          fc.remembered = rem;
          const viewer = sp.MayLookAt === 'You' ? ctx.controller : undefined;
          if (viewer) for (const o of g.inZone('exile')) if (matchesFilter(fc, sp.Affected ?? 'Card.IsRemembered', o)) (o.special ??= {}).lookBy = viewer;
          g.touch();
          continue;
        }
        // player-only continuous statics ("you have no maximum hand size", "you may play an additional land on each of your turns"):
        // kept as a static line, read by statics/continuous.ts (effectiveMaxHandSize, extraLandPlays)
        const PLAYER_ONLY = ['SetMaxHandSize', 'RaiseMaxHandSize', 'AdjustLandPlays'];
        if (Object.keys(sp).some((k) => PLAYER_ONLY.includes(k)) && Object.keys(sp).every((k) => PLAYER_ONLY.includes(k) || ['Mode', 'Affected', 'Description', 'EffectZone'].includes(k)) && (sp.AdjustLandPlays === undefined || dur !== 'eot')) {
          const owner = p.EffectOwner ? resolveDefined(ctx, p.EffectOwner).players[0] ?? ctx.controller : ctx.controller;
          addEffect(g, { controller: owner, source: ctx.source?.id, duration: dur, mods: {}, untilPlayer: owner });
          g.s.effects[g.s.effects.length - 1].st = { line: st, svars: { ...ctx.svars }, remembered: [...ctx.remembered], sourceName: ctx.sourceName };
          continue;
        }
        if (sp.AdjustLandPlays !== undefined) {
          // "You may play an additional land this turn." (Explore, Exploration-style one-shots): the extra drop lasts until end of turn
          if (!['You', undefined].includes(sp.Affected)) throw new EngineUnsupported(`Effect static AdjustLandPlays ${sp.Affected ?? ''}`);
          const n = evalNum(ctx, sp.AdjustLandPlays);
          g.player(ctx.controller).landsPlayableExtra += n;
          g.touch();
          g.log(`${g.pn(ctx.controller)} may play ${n === 1 ? 'an additional land' : `${n} additional lands`} this turn.`);
          continue;
        }
        // "The next noncreature spell you cast this turn has cascade" (Dark Apostle, Sloppity Bilepiper, Crackling Spellslinger, Vox): a one-shot
        // keyword grant, consumed by the next matching spell this player casts (castSpell reads g.s.nextSpellGrants)
        const stackZone = (sp.AffectedZone ?? '').toLowerCase().split(',').map((z) => z.trim()).includes('stack');
        if (stackZone && sp.AddKeyword && Object.keys(sp).every((k) => ['Mode', 'Affected', 'AffectedZone', 'AddKeyword', 'Description', 'EffectZone'].includes(k))) {
          const kws = sp.AddKeyword.split(/\s*&\s*/).map((x) => x.trim());
          // "prevent all damage target instant or sorcery spell would deal" (Dromoka's Command): that spell, already on the stack
          if (/\bIsRemembered\b/.test(sp.Affected ?? '') && !p.ForgetOnCast) {
            const ids = rememberedObjects(ctx, p).filter((id) => !id.startsWith('p:'));
            if (ids.length) addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: dur, objs: ids, mods: { addKeywords: kws } });
            continue;
          }
          // "the next spell ..." is used up by that spell; "as you cast spells this turn, they gain ..." is not (Yidris, Ral's emblem)
          const nextOnly = !!p.ForgetOnCast || (p.Triggers ?? '').split(',').some((nm) => /^Mode\$ SpellCast\b/.test(ctx.svars[nm.trim()] ?? ''));
          const who = p.EffectOwner ? resolveDefined(ctx, p.EffectOwner).players[0] ?? ctx.controller : ctx.controller;
          const filter = p.ForgetOnCast ?? sp.Affected ?? 'Card.YouCtrl';
          (g.s.nextSpellGrants ??= []).push({ id: ++g.s.nextMisc, controller: who, filter, keywords: kws, turn: g.s.turn, source: ctx.source?.id, ...(nextOnly ? {} : { every: true }), ...(dur === 'forever' ? { forever: true } : {}) });
          g.touch();
          g.log(`${g.pn(who)}'s ${nextOnly ? 'next such spell this turn has' : `spells like that have`} ${kws.join(', ').toLowerCase()}${nextOnly ? '' : dur === 'forever' ? '' : ' this turn'}.`);
          if (nextOnly) spellGrantOnly = true;
          continue;
        }
        // "doesn't untap during your next untap step" (Exhaustion, Icebreaker Kraken): mark the matching permanents
        if (sp.AddHiddenKeyword && /^(This card|CARDNAME) doesn't untap during (your|its controller's) next untap step\.?$/i.test(sp.AddHiddenKeyword.trim())) {
          const fc = filterCtxOf(ctx);
          fc.remembered = [...ctx.remembered, ...rememberedObjects(ctx, p)];
          const hit = g.inZone('battlefield').filter((o) => matchesFilter(fc, sp.Affected ?? 'Permanent', o));
          for (const o of hit) (o.special ??= {}).skipNextUntap = 1;
          g.log(hit.length ? `${hit.map((o) => g.r(o)).join(', ')} won't untap during the next untap step.` : `${ctx.sourceName}: nothing is affected.`);
          continue;
        }
        // "gains all activated abilities of target creature / artifact" (Quicksilver Elemental, Grell Philosopher): the target's
        // abilities as they are now, given to the source or to the imprinted set
        if (sp.GainsAbilitiesOfDefined === 'RememberedLKI' && (p.RememberLKI ?? p.RememberObjects) && Object.keys(sp).every((k) => ['Mode', 'Affected', 'AffectedDefined', 'GainsAbilitiesOfDefined', 'ManaConversion', 'Description', 'EffectZone'].includes(k))) {
          const abilities: ScriptAbility[] = [];
          const svars: Record<string, string> = {};
          for (const ref of resolveDefined(ctx, (p.RememberLKI ?? p.RememberObjects)!).objects) {
            const o = g.obj(ref.id) ?? g.s.lki[ref.id]?.obj;
            if (!o) continue;
            const c = chars(g, o);
            for (const a of c.abilities) if (a.kind === 'AB' && !abilities.some((x) => x.raw === a.raw)) abilities.push(a);
            for (const [k, v] of Object.entries(c.svars)) if (!(k in svars)) svars[k] = v as string;
          }
          const objs = sp.Affected === 'Card.EffectSource' || sp.AffectedDefined === 'EffectSource' ? (ctx.source ? [ctx.source.id] : [])
            : sp.Affected === 'Card.IsImprinted' ? (p.ImprintCards ?? '').split(',').flatMap((n) => resolveDefined(ctx, n.trim()).objects.map((o) => o.id)) : null;
          if (!objs) throw new EngineUnsupported('Effect static param GainsAbilitiesOfDefined');
          if (objs.length && abilities.length) {
            addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: dur, objs, mods: { gainedAbilities: { abilities, svars } }, untilPlayer: ctx.controller });
            g.log(`${objs.map((id) => g.r(g.obj(id)!)).join(', ')} ${objs.length > 1 ? 'gain' : 'gains'} those abilities.`);
          }
          continue;
        }
        if (sp.ControlVote === 'True') { g.s.voteControl = { by: ctx.controller, turn: g.s.turn }; g.log(`${g.pn(ctx.controller)} chooses how each player votes this turn.`); g.touch(); continue; }
        // "You gain control of that creature for as long as it has a shield counter on it." (Shield Broker; the counter limit is ForgetCounter$)
        if (sp.GainControl) {
          if (sp.GainControl !== 'You' || sp.CheckSVar) throw new EngineUnsupported('Effect static param GainControl');
          const fc = filterCtxOf(ctx);
          fc.remembered = [...ctx.remembered, ...rememberedObjects(ctx, p)];
          for (const o of g.inZone('battlefield').filter((x) => x.controller !== ctx.controller && matchesFilter(fc, sp.Affected ?? 'Card.IsRemembered', x))) {
            const prevControl = { [o.id]: o.controller };
            o.controller = ctx.controller;
            o.ctrlTs = g.ts();
            addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: dur, objs: [o.id], mods: { control: ctx.controller, prevControl }, untilPlayer: ctx.controller });
            g.log(`${g.pn(ctx.controller)} gains control of ${g.r(o)}.`);
          }
          g.touch();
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
        // "that creature is goaded" for as long as the effect lasts (Immortal Obligation, Hot Pursuit, Kang)
        if (sp.Goad === 'True') mods.goadedBy = ctx.controller;
        // "it's an artifact creature in addition to its other types" (AddType$ A & B), "loses all other card types"
        const CT = ['artifact', 'battle', 'creature', 'enchantment', 'instant', 'kindred', 'land', 'planeswalker', 'sorcery'];
        if (sp.AddType) {
          const items = sp.AddType.split(/\s*&\s*/).map((x) => x.trim()).filter(Boolean);
          if (items.includes('ChosenType')) throw new EngineUnsupported('Effect static AddType ChosenType');
          mods.addTypes = items.filter((t) => CT.includes(t.toLowerCase())).map((t) => t.toLowerCase());
          mods.addSubtypes = items.filter((t) => !CT.includes(t.toLowerCase()));
        }
        // "it becomes a Swamp": a land loses its old land types (CR 305.7)
        if (sp.RemoveLandTypes === 'True') mods.removeSubtypes = [...(mods.removeSubtypes ?? []), 'Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Power-Plant', 'Tower', "Urza's", 'Cave', 'Sphere', 'Town'];
        // "each of those lands is an 8/8 green Elemental creature" (Liege of the Tangle, Sauron): new creature types and a new colour
        if (sp.RemoveCreatureTypes === 'True') mods.removeCreatureTypes = true;
        if (sp.SetColor) {
          const COLOR: Record<string, 'W' | 'U' | 'B' | 'R' | 'G'> = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' };
          const names = sp.SetColor.split(/\s*[,&]\s*/).map((x) => x.trim()).filter((x) => x !== 'Colorless');
          if (!names.every((x) => COLOR[x])) throw new EngineUnsupported(`Effect static SetColor ${sp.SetColor}`);
          mods.setColors = names.map((x) => COLOR[x]);
        }
        if (sp.RemoveCardTypes === 'True') mods.removeTypes = CT.filter((t) => !(mods.addTypes ?? []).includes(t));
        // only the hidden keywords combat.ts enforces ("CARDNAME can't block.", "CARDNAME can't attack or block.")
        if (sp.AddHiddenKeyword) {
          const hk = sp.AddHiddenKeyword.split(/\s*&\s*/).map((x) => x.trim());
          if (!hk.every((k) => /^CARDNAME can't (attack or block|block|attack)\.?$/.test(k))) throw new EngineUnsupported(`Effect hidden keyword ${sp.AddHiddenKeyword}`);
          mods.addKeywords = [...(mods.addKeywords ?? []), ...hk];
        }
        // "creatures you control gain '<triggered ability>' until end of turn" (Mathas, Hellish Rebuke): abilities named by SVar
        for (const [key, kind] of [['AddTrigger', 'T'], ['AddAbility', 'AB'], ['AddStaticAbility', 'S']] as const) {
          for (const nm of (sp[key] ?? '').split(/\s*[,&]\s*/).filter(Boolean)) {
            const parsed = ctx.svars[nm] ? parseInlineScript(ctx.svars[nm], kind) : null;
            if (!parsed) throw new EngineUnsupported(`Effect static ${key} ${nm}`);
            (mods.addScripts ??= []).push({ kind, ab: parsed, svars: { ...ctx.svars } });
          }
        }
        for (const k of Object.keys(sp)) if (!EFFECT_STATIC_PARAMS.includes(k)) throw new EngineUnsupported(`Effect static param ${k}`);
        let objs: string[] | undefined;
        let filter: string | undefined;
        if (sp.AffectedDefined) objs = resolveDefined(ctx, sp.AffectedDefined).objects.map((o) => o.id);
        else filter = sp.Affected ?? 'Creature';
        if (!objs && filter) {
          // freeze the affected set at resolution time (rule 611.2c: continuous effects from resolving spells affect only objects at that time)
          const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
          fc.x = ctx.x; fc.scratch = ctx.scratch;
          if (!fc.targets) fc.targets = ctx.targets;
          fc.imprinted ??= ctx.imprinted;
          if (!fc.remembered) fc.remembered = ctx.remembered;
          // Card.IsRemembered here means the effect's own RememberObjects$ (Aquitect's Will: "That land is an Island ...")
          if (p.RememberObjects) {
            const rem = [...ctx.remembered];
            for (const n of p.RememberObjects.split(',').map((x) => x.trim()).filter(Boolean)) {
              if (n === 'Remembered' || n === 'RememberedCard' || n === 'DirectRemembered') continue;
              const r = resolveDefined(ctx, n); rem.push(...r.objects.map((o) => o.id), ...r.players.map((x) => 'p:' + x));
            }
            fc.remembered = rem;
          }
          // AffectedZone$ Graveyard: "each instant and sorcery card in your graveyard gains flashback until end of turn" (Past in Flames)
          const zones = (sp.AffectedZone ?? 'Battlefield').split(',').map((z) => z.trim().toLowerCase());
          if (zones.some((z) => !['battlefield', 'graveyard', 'hand', 'exile', 'library'].includes(z))) throw new EngineUnsupported(`Effect static AffectedZone ${sp.AffectedZone}`);
          objs = zones.flatMap((z) => g.inZone(z as 'battlefield')).filter((o) => matchesFilter(fc, filter!, o)).map((o) => o.id);
          filter = undefined;
        }
        addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: dur, objs, filter, mods, untilPlayer: ctx.controller, ...(p.Duration?.trim() === 'UntilUntaps' ? { ends: { untap: true } } : {}) });
      }
    }
    if (p.Duration?.trim() === 'UntilHostLeavesPlayOrEOT') for (const e of g.s.effects.slice(effectsBefore)) e.ends = { ...e.ends, leaves: true };
    // ForgetCounter$ FLOOD: "for as long as it has a flood counter on it" (the SBA pass drops objects without one)
    if (p.ForgetCounter) for (const e of g.s.effects.slice(effectsBefore)) e.whileCounter = counterKey(p.ForgetCounter);
    if (p.Triggers && !spellGrantOnly) {
      for (const nm of p.Triggers.split(',').map((x) => x.trim())) {
        const line = ctx.svars[nm];
        const trig = line ? parseInlineScript(line, 'T') : null;
        if (!trig) throw new EngineUnsupported(`Effect trigger ${nm}`);
        const exec = svarAbility(ctx.svars, trig.params.Execute) as ScriptAbility | undefined;
        if (!exec) throw new EngineUnsupported('Effect trigger without Execute');
        const dt: DelayedTrigger = {
          id: ++g.s.nextMisc, controller: ctx.controller, source: ctx.source?.id, sourceName: ctx.sourceName, mode: trig.api, params: trig.params, execute: exec, svars: ctx.svars,
          remembered: [...ctx.remembered, ...rememberedObjects(ctx, p)], oneShot: trig.params.OneOff === 'True' || /Origin\$ Command\b/.test(Object.values(ctx.svars).join('\n')), turn: g.s.turn, expireEndOfTurn: dur === 'eot',
        };
        g.s.delayed.push(dt);
      }
    }
  }
}

/** RememberObjects$ "You & Targeted": players as "p:<id>", cards as ids (cards that changed zone this turn are followed). */
function rememberedObjects(ctx: Ctx, p: Record<string, string>): string[] {
  const out: string[] = [];
  for (const n of (p.RememberObjects ?? '').split(/\s*[,&]\s*/).map((x) => x.trim()).filter(Boolean)) {
    if (n === 'Remembered' || n === 'RememberedCard' || n === 'RememberedLKI' || n === 'DirectRemembered') continue;
    const r = resolveDefined(ctx, n);
    // a card exiled earlier in this chain is a new object now: remember the card where it is
    const follow = (id: string): string => { let cur = id; for (let hop = 0; hop < 6; hop++) { const e = ctx.g.s.turnInfo.entered.find((x) => x.oldId === cur); if (!e) break; cur = e.id; } return cur; };
    out.push(...r.objects.map((o) => follow(o.id)), ...r.players.map((x) => 'p:' + x));
  }
  return out;
}

export const LIVE_LOOK_PLAY = ['Mode', 'Affected', 'AffectedZone', 'MayLookAt', 'MayPlay', 'MayPlayIgnoreType', 'MayPlayIgnoreColor', 'MayPlayWithoutManaCost', 'Description', 'EffectZone'];
export const EFFECT_PLAY_PARAMS = ['Mode', 'MayPlay', 'Affected', 'AffectedZone', 'EffectZone', 'MayPlayWithoutManaCost', 'MayPlayLimit', 'MayPlayIgnoreType', 'MayPlayIgnoreColor', 'MayLookAt', 'Description', 'Secondary', 'MayPlayDontGrantZonePermissions', 'MayPlayText', 'CheckSVar', 'SVarCompare', 'MayPlayAltManaCost', 'MayPlayPlayer', 'Condition', 'Duration', 'AddKeyword', 'ValidAfterStack'];
const PLAY_OK = new Set(EFFECT_PLAY_PARAMS);

/**
 * `Effect | StaticAbilities$ Play` with `SVar:Play:Mode$ Continuous | MayPlay$ True | Affected$ Card.IsRemembered | AffectedZone$ Exile`:
 * "exile the top card of your library; until end of turn (until the end of your next turn, ...) you may play it". The affected cards are
 * fixed now; the permission is checked by mayPlayGrants (cast.ts) and ends when the card changes zones or the duration runs out.
 */
function grantPlay(ctx: Ctx, p: Record<string, string>, sp: Record<string, string>): void {
  const g = ctx.g;
  for (const k of Object.keys(sp)) if (!PLAY_OK.has(k)) throw new EngineUnsupported(`Effect static param ${k}`);
  const rem: string[] = [];
  for (const n of (p.RememberObjects ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
    if (n === 'Remembered' || n === 'RememberedCard' || n === 'RememberedLKI' || n === 'DirectRemembered') rem.push(...ctx.remembered);
    else { const r = resolveDefined(ctx, n); rem.push(...r.objects.map((o) => o.id)); }
  }
  if (p.ImprintCards) for (const n of p.ImprintCards.split(',')) rem.push(...resolveDefined(ctx, n.trim()).objects.map((o) => o.id));
  const zones = (sp.AffectedZone ?? 'Exile').toLowerCase().split(',').map((z) => z.trim());
  const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
  fc.x = ctx.x; fc.scratch = ctx.scratch;
  if (!fc.targets) fc.targets = ctx.targets;
  fc.imprinted ??= ctx.imprinted;
  if (!fc.remembered) fc.remembered = ctx.remembered;
  fc.remembered = [...rem, ...ctx.remembered];
  const objs: string[] = [];
  for (const z of zones) {
    if (z === 'battlefield' || z === 'stack') continue;
    for (const o of g.inZone(z as 'exile')) if (matchesFilter(fc, sp.Affected ?? 'Card.IsRemembered', o)) objs.push(o.id);
  }
  // "until you exile another card with this" (Furious Rise, Unstable Amulet): the earlier permission ends
  if (p.ImprintOnHost === 'True' && ctx.source && g.s.playGrants) g.s.playGrants = g.s.playGrants.filter((x) => !(x.source === ctx.source!.id && x.until === 'forever'));
  if (!objs.length) return;
  const who = p.EffectOwner ? resolveDefined(ctx, p.EffectOwner).players[0] ?? ctx.controller : ctx.controller;
  const d = (p.Duration ?? 'EndOfTurn').trim();
  const until = d === 'Permanent' || d === 'Perpetual' ? 'forever'
    : d === 'UntilYourNextTurn' || d === 'UntilYourNextUpkeep' ? 'yourNextTurn'
      : d === 'UntilTheEndOfYourNextTurn' || d === 'UntilYourNextEndStep' || d === 'UntilEndOfCombatYourNextTurn' ? (d === 'UntilYourNextEndStep' && g.s.activePlayer === who ? 'eot' : 'endOfYourNextTurn')
        : d === 'AsLongAsControl' || d === 'UntilHostLeavesPlay' ? 'whileSource' : 'eot';
  if (sp.Condition && sp.Condition !== 'PlayerTurn') throw new EngineUnsupported('Effect static param Condition');
  const limit = sp.MayPlayLimit !== undefined ? parseInt(sp.MayPlayLimit, 10) || 1 : undefined;
  // "its owner may play it" (MayPlayPlayer$ CardOwner): one permission per owner, still timed by the effect's controller
  if (sp.MayPlayPlayer && sp.MayPlayPlayer !== 'CardOwner') throw new EngineUnsupported(`Effect static param MayPlayPlayer ${sp.MayPlayPlayer}`);
  const byPlayer = new Map<PlayerId, string[]>();
  for (const id of objs) {
    const pid = sp.MayPlayPlayer ? g.s.objects[id].owner : who;
    byPlayer.set(pid, [...(byPlayer.get(pid) ?? []), id]);
  }
  for (const [player, mine] of byPlayer) {
    (g.s.playGrants ??= []).push({
      id: ++g.s.nextMisc, player, objs: mine, free: sp.MayPlayWithoutManaCost === 'True', limit, until, turn: g.s.turn, taken: g.s.turnsTaken[who] ?? 0,
      ...(player !== who ? { timer: who } : {}),
      source: ctx.source?.id, sourceName: ctx.sourceName,
      ...(/^Affinity:/.test(sp.AddKeyword ?? '') ? { affinity: sp.AddKeyword.slice('Affinity:'.length) } : sp.AddKeyword === 'Undaunted' ? { undaunted: true } : {}),
      ...(sp.MayPlayAltManaCost ? { altCost: sp.MayPlayAltManaCost } : {}),
      ...(sp.Condition === 'PlayerTurn' ? { ownTurn: true } : {}),
      ...(sp.MayPlayIgnoreType === 'True' ? { anyMana: 'type' as const } : sp.MayPlayIgnoreColor === 'True' ? { anyMana: 'color' as const } : {}),
      ...(sp.CheckSVar ? { check: { svar: sp.CheckSVar, cmp: sp.SVarCompare, svars: { ...ctx.svars } } } : {}),
    });
  }
  g.touch();
  const when = until === 'eot' ? 'this turn' : until === 'forever' ? 'for as long as they remain there' : until === 'yourNextTurn' ? 'until their next turn' : until === 'whileSource' ? `while ${ctx.sourceName} remains` : 'until the end of their next turn';
  g.log(`${sp.MayPlayPlayer ? 'Each owner' : g.pn(who)} may play ${objs.length === 1 ? 'that card' : (limit ? `${limit === 1 ? 'one' : limit} of those cards` : 'those cards')}${sp.MayPlayWithoutManaCost === 'True' ? ' without paying its mana cost' : ''} ${when}.`);
}

registerEffect('DelayedTrigger', {
  handledParams: ['CombatDamage', 'Mode', 'Phase', 'Execute', 'RememberObjects', 'ThisTurn', 'TriggerDescription', 'DelayedTriggerDefinedPlayer', 'CopyTriggeringObjects', 'ValidPlayer', 'ValidCard', 'Origin', 'Destination', 'TriggerZones', 'Static', 'ValidSpell', 'NextTurn', 'RememberNumber', 'UpcomingTurn', 'AttackingPlayer', 'Stackable'],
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
    } else if (/Defined\$ Remembered\b/.test(exec.raw)) {
      // nothing named: "return that card" means what the card remembers now (Turn to Mist), in the place it has moved to
      const follow = (id: string): string => { let cur = id; for (let hop = 0; hop < 6; hop++) { const e = g.s.turnInfo.entered.find((x) => x.oldId === cur); if (!e) break; cur = e.id; } return cur; };
      rem.push(...ctx.remembered.map(follow));
    }
    const params = { ...p };
    delete params.Mode; delete params.Execute; delete params.RememberObjects;
    // "during target player's next turn" (Taunt, Gideon Jura): the phase trigger waits for that player's turn
    if (p.DelayedTriggerDefinedPlayer && (p.Mode ?? 'Phase') === 'Phase') {
      const who = resolveDefined(ctx, p.DelayedTriggerDefinedPlayer).players[0];
      if (who) params.ValidPlayer = `Player.PlayerUID_${who}`;
    }
    // "Defined$ Spawner>TriggeredAttackerLKICopy" reads the trigger that set this one up: look it up now, while that trigger is at hand
    const spawned: Record<string, string> = {};
    for (const v of Object.values(ctx.svars)) {
      for (const m of v.matchAll(/Spawner>(Triggered\w+)/g)) {
        try { const r = resolveDefined(ctx, m[1]); spawned[`__spawner:${m[1]}`] = [...r.objects.map((o) => o.id), ...r.players.map((x) => 'p:' + x)].join(','); } catch { /* not readable here: left to the trigger */ }
      }
    }
    const dt: DelayedTrigger = {
      id: ++g.s.nextMisc, controller: ctx.controller, sourceName: ctx.sourceName, mode: p.Mode ?? 'Phase', params, execute: exec,
      // a source sacrificed to pay for this (Mishra's Bauble) is remembered as it last was
      source: ctx.source?.id ?? ctx.sourceLki?.obj.id, ...(ctx.source ? {} : { lki: ctx.sourceLki }),
      // RememberNumber$ True (Mana Drain, Pygmy Hippo, Scattering Stroke): the number remembered now is read back by Count$TriggerRememberAmount when it fires
      svars: p.RememberNumber === 'True' ? { ...ctx.svars, ...spawned, __TriggerRememberAmount: String(Number(ctx.scratch.rememberedNumber) || 0) } : Object.keys(spawned).length ? { ...ctx.svars, ...spawned } : ctx.svars,
      remembered: rem, oneShot: true, turn: g.s.turn, expireEndOfTurn: p.ThisTurn === 'True',
    };
    g.s.delayed.push(dt);
    g.touch();
  },
});

/** The source's chosen card(s) when the effect is created, kept as 'ch:<id>' marks: a later Cleanup (ClearChosenCard) must not
 *  change what the effect refers to ("the chosen source" of Circle of Protection). */
function chosenMarks(ctx: Ctx): string[] {
  const c = ctx.source?.chosen;
  if (!c) return [];
  return [...(c.card ? [c.card] : []), ...(c.cards ?? [])].map((id) => 'ch:' + id);
}
