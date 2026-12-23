import { onlyTargetedPlayers, markExileIfDies } from './util.js';
import { registerEffect } from '../registry.js';
import { sharedKeywords } from '../sharedKeywords.js';
import { addEffect, durationFromForge } from '../effectsUtil.js';
import { subjects, num } from './util.js';
import { matchesFilter, filterCtxFor, filterCtxOf } from '../filters.js';
import type { Mods } from '../state.js';
import { chars } from '../characteristics.js';
import { evalNum } from '../values.js';
import { atNextEndStep } from './combatMisc.js';

/** The permanent that a card (by its earlier id) became when it entered the battlefield this turn. */
function enteredAs(ctx: Parameters<typeof num>[0], oldId: string) {
  const e = ctx.g.s.turnInfo.entered.find((x) => x.oldId === oldId);
  const o = e ? ctx.g.obj(e.id) : undefined;
  return o?.zone === 'battlefield' ? o : undefined;
}

/** Defined$ Targeted targets that changed zones into the battlefield since they were targeted. */
function movedTargets(ctx: Parameters<typeof num>[0], ab: Parameters<typeof num>[1]) {
  if (ab.params.Defined !== 'Targeted' && ab.params.Defined !== 'ParentTarget') return [];
  return ctx.targets.flatMap((t) => (t.kind === 'object' && !ctx.g.obj(t.id) ? enteredAs(ctx, t.id) ?? [] : []));
}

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
  return m;
}

// PumpZone$: the defined/targeted cards may be in another zone (Past in Flames-style grants to graveyard or exile cards); subjects() finds them.
const PUMP_PARAMS = ['NumAtt', 'NumDef', 'KW', 'Defined', 'ValidTgts', 'Duration', 'IsCurse', 'RememberObjects', 'PumpZone', 'KWChoice', 'TgtZone', 'CanBlockAmount', 'CanBlockAny', 'ThisDefinedAndTgts', 'LeaveBattlefield'];

registerEffect('Pump', {
  handledParams: [...PUMP_PARAMS, 'AtEOT', 'ReplaceDyingDefined'],
  aiKind: 'pump',
  *resolve(ctx, ab) {
    // "If that creature would die this turn, exile it instead" (Bleed Dry): marked before the -X/-X can kill it
    markExileIfDies(ctx, ab.params.ReplaceDyingDefined);
    yield* pumpBody(ctx, ab);
    // "If it would leave the battlefield, exile it instead" (Dreams of the Dead)
    if (ab.params.LeaveBattlefield === 'Exile') for (const o of [...subjects(ctx, ab, 'Self').objects, ...movedTargets(ctx, ab)]) { const live = ctx.g.obj(o.id); if (live?.zone === 'battlefield') (live.special ??= {}).exileOnLeave = 1; }
    // AtEOT$ Sacrifice/Exile/...: "sacrifice it at the beginning of the next end step" (Kiki-style haste grants, Sneak Attack)
    if (ab.params.AtEOT) {
      const ids = [...subjects(ctx, ab, 'Self').objects, ...movedTargets(ctx, ab)].filter((o) => ctx.g.obj(o.id)?.zone === 'battlefield').map((o) => o.id);
      if (ids.length) atNextEndStep(ctx, ids, ab.params.AtEOT);
    }
  },
});

function* pumpBody(ctx: Parameters<typeof num>[0], ab: Parameters<typeof num>[1]): Generator<any, void, any> {
  {
    const subj = subjects(ctx, ab, 'Self');
    const p = ab.params;
    // "Return target creature card to the battlefield. It gains haste": Defined$ Targeted is now the permanent it became
    for (const o of movedTargets(ctx, ab)) if (!subj.objects.some((x) => x.id === o.id)) subj.objects.push(o);
    const objs = subj.objects.filter((o) => ctx.g.obj(o.id));
    // players gaining protection from a player until end of turn (Guardian Archon)
    const pk = (p.KW ?? '').match(/Protection:Player\.PlayerUID_ChosenPlayerUID/) && p.DefinedKW === 'ChosenPlayer' ? (ctx.source ?? ctx.sourceLki?.obj)?.chosen.player : undefined;
    if (pk) for (const who of subj.players) { const pp = (ctx.g.s.turnInfo.playerProt ??= {}); if (!(pp[who] ??= []).includes(pk)) pp[who].push(pk); ctx.g.log(`${ctx.g.pn(who)} gains protection from ${ctx.g.pn(pk)} until end of turn.`); }
    if (/(^|&\s*)Protection from everything/.test(p.KW ?? '')) for (const who of subj.players) {
      addEffect(ctx.g, { controller: who, source: ctx.source?.id, duration: durationFromForge(p.Duration), mods: {}, untilPlayer: who });
      ctx.g.s.effects[ctx.g.s.effects.length - 1].protectsPlayer = who;
      ctx.g.log(`${ctx.g.pn(who)} gains protection from everything.`);
    }
    if (!objs.length) return;
    if (p.NumAtt === 'Double' || p.NumDef === 'Double') {
      // "double target creature's power (and toughness)": +X/+X where X is its current value, fixed now
      for (const o of objs) {
        const c = chars(ctx.g, o);
        const m = modsFrom(ctx, { ...ab, params: { ...p, NumAtt: p.NumAtt === 'Double' ? String(Math.max(0, c.power ?? 0)) : p.NumAtt, NumDef: p.NumDef === 'Double' ? String(Math.max(0, c.toughness ?? 0)) : p.NumDef } } as typeof ab);
        if (p.NumAtt === undefined) delete m.addPower;
        if (p.NumDef === undefined) delete m.addToughness;
        addEffect(ctx.g, { controller: ctx.controller, source: ctx.source?.id, duration: durationFromForge(p.Duration), objs: [o.id], mods: m, untilPlayer: ctx.controller });
      }
      return;
    }
    const mods = modsFrom(ctx, ab);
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
    addEffect(ctx.g, { controller: ctx.controller, source: ctx.source?.id, duration: durationFromForge(ab.params.Duration), objs: objs.map((o) => o.id), mods, untilPlayer: ctx.controller });
  }
}

registerEffect('PumpAll', {
  handledParams: ['NumAtt', 'NumDef', 'KW', 'ValidCards', 'Duration', 'IsCurse', 'ValidDescription', 'PumpZone', 'SharedKeywordsZone', 'SharedRestrictions'],
  aiKind: 'pump',
  *resolve(ctx, ab) {
    const fc = filterCtxOf(ctx);
    fc.x = ctx.x;
    if (!fc.targets) fc.targets = ctx.targets;
    if (!fc.remembered) fc.remembered = ctx.remembered;
    fc.remembered = ctx.remembered;
    // PumpZone$ Graveyard: "each instant and sorcery card in your graveyard gains flashback until end of turn" (Past in Flames)
    const zones = (ab.params.PumpZone ?? 'Battlefield').split(',').map((z) => z.trim().toLowerCase()) as 'battlefield'[];
    const objs = onlyTargetedPlayers(ctx, ab, zones.flatMap((z) => ctx.g.inZone(z)).filter((o) => matchesFilter(fc, ab.params.ValidCards ?? 'Creature', o)));
    if (!objs.length) return;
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
    addEffect(ctx.g, { controller: ctx.controller, source: ctx.source?.id, duration: durationFromForge(ab.params.Duration), objs: objs.map((o) => o.id), mods, untilPlayer: ctx.controller });
  },
});
