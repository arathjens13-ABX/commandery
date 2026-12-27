import { onlyOf, onlyTargetedPlayers, markExileIfDies } from './util.js';
import { registerEffect } from '../registry.js';
import { sharedKeywords } from '../sharedKeywords.js';
import { addEffect, lasting } from '../effectsUtil.js';
import { subjects, num } from './util.js';
import { resolveDefined } from '../defined.js';
import { matchesFilter, filterCtxFor, filterCtxOf } from '../filters.js';
import type { Mods } from '../state.js';
import { chars } from '../characteristics.js';
import { evalNum } from '../values.js';
import { atNextEndStep } from './combatMisc.js';

function modsFrom(ctx: Parameters<typeof num>[0], ab: Parameters<typeof num>[1]): Mods {
  const m: Mods = {};
  const p = ab.params;
  if (p.NumAtt !== undefined) m.addPower = num(ctx, ab, 'NumAtt', 0);
  if (p.NumDef !== undefined) m.addToughness = num(ctx, ab, 'NumDef', 0);
  if (p.KW) m.addKeywords = p.KW.split(/\s*&\s*/).map((s) => s.trim()).filter(Boolean);
  // DefinedKW$ ChosenPlayer: "Protection:Player.PlayerUID_ChosenPlayerUID:ChosenPlayerName" names the chosen player
  if (p.DefinedKW === 'ChosenPlayer' && m.addKeywords) {
    const cp = (ctx.source ?? ctx.sourceLki?.obj)?.chosen.player;
    if (cp) m.addKeywords = m.addKeywords.map((k) => k.replace('ChosenPlayerUID', cp).replace('ChosenPlayerName', ctx.g.pn(cp)));
  }
  // "power and toughness are switched" (Reverse the Polarity) is a layer 7e change, not a keyword
  const switched = /power and toughness are switched/i;
  if (m.addKeywords?.some((k) => switched.test(k))) {
    m.switchPT = true;
    m.addKeywords = m.addKeywords.filter((k) => !switched.test(k));
    if (!m.addKeywords.length) delete m.addKeywords;
  }
  return m;
}

// PumpZone$: the defined/targeted cards may be in another zone (Past in Flames-style grants to graveyard or exile cards); subjects() finds them.
const PUMP_PARAMS = ['RandomKeyword', 'ShowCurrentCard', 'NumAtt', 'NumDef', 'KW', 'Defined', 'ValidTgts', 'Duration', 'IsCurse', 'RememberObjects', 'PumpZone', 'KWChoice', 'TgtZone', 'CanBlockAmount', 'CanBlockAny', 'ThisDefinedAndTgts', 'LeaveBattlefield', 'SharedKeywordsZone', 'SharedRestrictions'];

registerEffect('Pump', {
  handledParams: [...PUMP_PARAMS, 'AtEOT', 'ReplaceDyingDefined', 'CounterNum', 'RememberPumped', 'DefinedLandwalk'],
  aiKind: 'pump',
  *resolve(ctx, ab) {
    // "If that creature would die this turn, exile it instead" (Bleed Dry): marked before the -X/-X can kill it
    markExileIfDies(ctx, ab.params.ReplaceDyingDefined);
    yield* pumpBody(ctx, ab);
    // remembered afterwards: "+1/+1 for each creature chosen before it" (Starlight Spectacular) doesn't count itself
    if (ab.params.RememberPumped === 'True') ctx.remembered.push(...((ctx.scratch.pumped as string[] | undefined) ?? []));
    // "If it would leave the battlefield, exile it instead" (Dreams of the Dead)
    if (ab.params.LeaveBattlefield === 'Exile') for (const o of subjects(ctx, ab, 'Self').objects) { const live = ctx.g.obj(o.id); if (live?.zone === 'battlefield') (live.special ??= {}).exileOnLeave = 1; }
    // AtEOT$ Sacrifice/Exile/...: "sacrifice it at the beginning of the next end step" (Kiki-style haste grants, Sneak Attack)
    if (ab.params.AtEOT) {
      const ids = subjects(ctx, ab, 'Self').objects.filter((o) => ctx.g.obj(o.id)?.zone === 'battlefield').map((o) => o.id);
      if (ids.length) atNextEndStep(ctx, ids, ab.params.AtEOT);
    }
  },
});

const BASIC_LANDS = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
function* pumpBody(ctx: Parameters<typeof num>[0], ab: Parameters<typeof num>[1]): Generator<any, void, any> {
  {
    const subj = subjects(ctx, ab, 'Self');
    const p = ab.params;
    // "Return target creature card to the battlefield. It gains haste": Defined$ Targeted is now the permanent it became
    const objs = subj.objects.filter((o) => ctx.g.obj(o.id));
    // players gaining protection from a player until end of turn (Guardian Archon)
    const pk = (p.KW ?? '').match(/Protection:Player\.PlayerUID_ChosenPlayerUID/) && p.DefinedKW === 'ChosenPlayer' ? (ctx.source ?? ctx.sourceLki?.obj)?.chosen.player : undefined;
    if (pk) for (const who of subj.players) { const pp = (ctx.g.s.turnInfo.playerProt ??= {}); if (!(pp[who] ??= []).includes(pk)) pp[who].push(pk); ctx.g.log(`${ctx.g.pn(who)} gains protection from ${ctx.g.pn(pk)} until end of turn.`); }
    const guard = (p.KW ?? '').split(/\s*&\s*/).filter((k) => /^(Shroud|Hexproof(:.*)?)$/.test(k));
    if (guard.length) for (const who of subj.players) {
      addEffect(ctx.g, { controller: who, source: ctx.source?.id, ...lasting(p.Duration), mods: {}, untilPlayer: who });
      ctx.g.s.effects[ctx.g.s.effects.length - 1].playerKeywords = { player: who, keywords: guard };
      ctx.g.log(`${ctx.g.pn(who)} gains ${[...new Set(guard.map((k) => k.split(':')[0].toLowerCase()))].join(' and ')}.`);
    }
    if (/(^|&\s*)Protection from everything/.test(p.KW ?? '')) for (const who of subj.players) {
      addEffect(ctx.g, { controller: who, source: ctx.source?.id, ...lasting(p.Duration), mods: {}, untilPlayer: who });
      ctx.g.s.effects[ctx.g.s.effects.length - 1].protectsPlayer = who;
      ctx.g.log(`${ctx.g.pn(who)} gains protection from everything.`);
    }
    if (!objs.length) return;
    if (p.RememberPumped === 'True') ctx.scratch.pumped = objs.map((o) => o.id);
    if (p.NumAtt === 'Double' || p.NumDef === 'Double') {
      // "double target creature's power (and toughness)": +X/+X where X is its current value, fixed now
      for (const o of objs) {
        const c = chars(ctx.g, o);
        const m = modsFrom(ctx, { ...ab, params: { ...p, NumAtt: p.NumAtt === 'Double' ? String(Math.max(0, c.power ?? 0)) : p.NumAtt, NumDef: p.NumDef === 'Double' ? String(Math.max(0, c.toughness ?? 0)) : p.NumDef } } as typeof ab);
        if (p.NumAtt === undefined) delete m.addPower;
        if (p.NumDef === undefined) delete m.addToughness;
        addEffect(ctx.g, { controller: ctx.controller, source: ctx.source?.id, ...lasting(p.Duration), objs: [o.id], mods: m, untilPlayer: ctx.controller });
      }
      return;
    }
    const mods = modsFrom(ctx, ab);
    // "landwalk of each of the land types of the sacrificed land" (Excavator)
    if (p.DefinedLandwalk) mods.addKeywords = [...(mods.addKeywords ?? []), ...resolveDefined(ctx, p.DefinedLandwalk).objects.flatMap((o) => chars(ctx.g, o).subtypes).filter((t) => BASIC_LANDS.includes(t)).map((t) => `Landwalk:${t}`)];
    // "choose flying or indestructible at random" (Blitzwing)
    if (p.RandomKeyword === 'True' && mods.addKeywords?.length) mods.addKeywords = [mods.addKeywords[ctx.g.int(mods.addKeywords.length)]];
    // "gains flying if you control a creature with flying. The same is true for ..." (Majestic Myriarch)
    if (mods.addKeywords && p.SharedKeywordsZone) mods.addKeywords = sharedKeywords(ctx.g, ctx.controller, ctx.source, ctx.svars, mods.addKeywords, p.SharedKeywordsZone, p.SharedRestrictions ?? 'Card');
    // "can block an additional creature this turn" / "can block any number of creatures": carried as pseudo-keywords read by combat.ts
    if (p.CanBlockAmount !== undefined) mods.addKeywords = [...(mods.addKeywords ?? []), `CanBlockAmount:${Math.max(0, evalNum(ctx, p.CanBlockAmount))}`];
    if (p.CanBlockAny === 'True') mods.addKeywords = [...(mods.addKeywords ?? []), 'CanBlockAny'];
    // KWChoice$ Flying,Vigilance,Lifelink: "gains your choice of flying, vigilance or lifelink"
    if (p.KWChoice) {
      const opts = p.KWChoice.split(',').map((k) => k.trim()).filter(Boolean);
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, prompt: `${ctx.sourceName}: choose a keyword`, sourceId: ctx.source?.id, options: opts.map((k) => ({ id: k, label: k })), min: 1, max: 1, cancellable: false };
      const pick = resp.kind === 'options' && opts.includes(resp.ids[0]) ? resp.ids[0] : opts[0];
      if (pick) mods.addKeywords = [...(mods.addKeywords ?? []), pick];
    }
    // "HIDDEN This card doesn't untap during your next untap step." (Vorinclex, Voice of Hunger; Frost Breath-style): skip exactly one untap step
    const skip = /doesn't untap during (its controller's|your) next untap step/i;
    if (mods.addKeywords?.some((k) => skip.test(k))) {
      mods.addKeywords = mods.addKeywords.filter((k) => !skip.test(k));
      for (const o of objs) { const live = ctx.g.obj(o.id); if (live) { (live.special ??= {})['skipNextUntap'] = 1; ctx.g.log(`${ctx.g.nameOf(live)} doesn't untap during its controller's next untap step.`); } }
      if (!mods.addKeywords.length) delete mods.addKeywords;
      if (!Object.keys(mods).length) return;
    }
    addEffect(ctx.g, { controller: ctx.controller, source: ctx.source?.id, ...lasting(ab.params.Duration), objs: objs.map((o) => o.id), mods, untilPlayer: ctx.controller });
  }
}

registerEffect('PumpAll', {
  handledParams: ['AtEOT', 'ShowCurrentCard', 'NumAtt', 'NumDef', 'KW', 'ValidCards', 'Duration', 'IsCurse', 'ValidDescription', 'PumpZone', 'SharedKeywordsZone', 'SharedRestrictions', 'Defined'],
  aiKind: 'pump',
  *resolve(ctx, ab) {
    const fc = filterCtxOf(ctx);
    fc.x = ctx.x; fc.scratch = ctx.scratch;
    if (!fc.targets) fc.targets = ctx.targets;
    fc.imprinted ??= ctx.imprinted;
    if (!fc.remembered) fc.remembered = ctx.remembered;
    fc.remembered = ctx.remembered;
    // PumpZone$ Graveyard: "each instant and sorcery card in your graveyard gains flashback until end of turn" (Past in Flames)
    const zones = (ab.params.PumpZone ?? 'Battlefield').split(',').map((z) => z.trim().toLowerCase()) as 'battlefield'[];
    // Defined$ names the player whose creatures these are (Sleep, Concussive Bolt)
    const objs = onlyOf(ctx, ab.params.Defined, onlyTargetedPlayers(ctx, ab, zones.flatMap((z) => ctx.g.inZone(z)).filter((o) => matchesFilter(fc, ab.params.ValidCards ?? 'Creature', o))));
    if (!objs.length) return;
    // "Sacrifice those creatures at the beginning of the next end step" (Tears of Rage)
    if (ab.params.AtEOT) atNextEndStep(ctx, objs.map((o) => o.id), ab.params.AtEOT);
    const mods = modsFrom(ctx, ab);
    // "HIDDEN This card doesn't untap during your next untap step." (Sleep): skip exactly one untap step of each
    const skipRe = /doesn't untap during (its controller's|your) next untap step/i;
    if (mods.addKeywords?.some((k) => skipRe.test(k))) {
      mods.addKeywords = mods.addKeywords.filter((k) => !skipRe.test(k));
      for (const o of objs) { const live = ctx.g.obj(o.id); if (live) (live.special ??= {})['skipNextUntap'] = 1; }
      ctx.g.log(`${ctx.sourceName}: ${objs.length} permanent${objs.length === 1 ? '' : 's'} won't untap during their controller's next untap step.`);
      if (!mods.addKeywords.length) delete mods.addKeywords;
      if (!Object.keys(mods).length) return;
    }
    // "gain each of these abilities that a creature you control has" (Odric, Concerted Effort): fixed as it resolves
    if (mods.addKeywords && ab.params.SharedKeywordsZone) mods.addKeywords = sharedKeywords(ctx.g, ctx.controller, ctx.source, ctx.svars, mods.addKeywords, ab.params.SharedKeywordsZone, ab.params.SharedRestrictions ?? 'Card');
    addEffect(ctx.g, { controller: ctx.controller, source: ctx.source?.id, ...lasting(ab.params.Duration), objs: objs.map((o) => o.id), mods, untilPlayer: ctx.controller });
  },
});
