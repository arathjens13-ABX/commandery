import { queryStatic } from '../statics.js';
import { bent } from '../bend.js';
import type { PlayerId } from '@commandery/shared';
import type { TargetRef } from '@commandery/shared';
import { replaceGameLoss } from '../replacements/lifeGain.js';
import { gameOutcomeBlocked } from '../replacements/cantHappen.js';
import { unlockDoor, unlockedDoors } from '../cast.js';
import { setDayNight } from '../daynight.js';
// Hardening batch 1 (2026-12): small effects that showed up as "not automated" in bot games and the card probe.
import { venture, takeInitiative } from '../dungeon.js';
import { registerEffect, registerReplacement } from '../registry.js';
import type { GameObject, DelayedTrigger } from '../state.js';
import { svarAbility } from '../abilities.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import { subjects, playersOf, num } from './util.js';
import { parseInlineScript } from '../characteristics.js';
import { EngineUnsupported, offerUnlessCost, runChain } from '../resolve.js';
import { moveObject, createToken, drawCards } from '../ops.js';
import { evalNum } from '../values.js';
import { eliminate } from '../sba.js';
import { emit, emitDiscardedAll } from '../events.js';
import { resolveDefined } from '../defined.js';
import { becomeMonarch } from '../ops.js';
import { addEffect } from '../effectsUtil.js';
import { putCountersOn } from './putCounter.js';
import { chars } from '../characteristics.js';
import type { PickAsk } from '../pickAsk.js';
import { chooseCards } from './util.js';
import type { Gen } from '../util.js';

// "DB$ Nothing": placeholder ability (the Siege cards' Khans / Dragons choices, "choose one" labels). Does nothing by design.
registerEffect('Nothing', { handledParams: [], *resolve() { /* intentionally empty */ } });

// The ReplaceWith$ ability of `R:Event$ ProduceMana` (applied in cast.ts applyProduceManaReplacements); never resolved on its own.
registerEffect('ReplaceMana', { handledParams: ['ReplaceAmount', 'ReplaceMana', 'ReplaceType', 'ReplaceColor'], *resolve() { /* see cast.ts */ } });

// Phasing (702.26): "All permanents you control phase out" (Teferi's Protection), "target creature phases out". Phased-out permanents
// are skipped by g.inZone('battlefield'); they phase in during their controller's next untap step (turn.ts untapStep). Anything
// attached to a permanent that phases out phases out with it (indirectly).
registerEffect('Phases', {
  handledParams: ['PhaseInOrOut', 'Defined', 'ValidTgts', 'TgtPrompt', 'TargetMin', 'TargetMax', 'AllValid', 'Announce', 'AnnounceTitle', 'PrecostDesc', 'UnlessCost', 'UnlessPayer', 'WontPhaseInNormal', 'AnyNumber', 'RememberAffected', 'RememberValids'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    let objs: GameObject[];
    if (ab.params.AllValid) {
      const fc = filterCtxOf(ctx);
      objs = g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.AllValid, o));
      // "Simultaneously, all phased-out creatures phase in and all creatures with phasing phase out" (Time and Tide)
      if (ab.params.PhaseInOrOut === 'True') {
        const back = g.s.battlefield.map((id) => g.s.objects[id]).filter((o) => o?.phasedOut && chars(g, o).types.includes('creature'));
        for (const o of back) for (const x of [o, ...g.s.battlefield.map((id) => g.s.objects[id]).filter((a) => a?.phasedOut && a.attachedTo === o.id)]) x.phasedOut = false;
        if (back.length) { g.touch(); g.log(`${back.map((o) => g.nameOf(o)).join(', ')} phase${back.length === 1 ? 's' : ''} in.`); }
      }
    } else objs = subjects(ctx, ab, 'Self').objects.filter((o) => g.obj(o.id)?.zone === 'battlefield');
    // "You may have any number of them phase out" (Change of Plans)
    if (ab.params.AnyNumber === 'True' && objs.length) objs = yield* chooseCards(ctx, ctx.controller, objs.map((o) => g.mustObj(o.id)), 0, objs.length, `${ctx.sourceName}: choose any number to phase out`);
    if (ab.params.RememberAffected === 'True' || ab.params.RememberValids === 'True') for (const o of objs) if (!ctx.remembered.includes(o.id)) ctx.remembered.push(o.id);
    // "phases out until CARDNAME leaves the battlefield" (Oubliette, The Moment, Out of Time): it doesn't phase in during its
    // controller's untap step; sba.ts phases it in once the source is gone (tapped, if the card says so)
    if (ab.params.WontPhaseInNormal === 'True' && ctx.source) {
      const tapped = Object.values(ctx.svars).some((v) => /PhaseInOrOut\$ True/.test(v) && /Tapped\$ True/.test(v));
      for (const o of objs) { const m = g.obj(o.id); if (m) { (m.special ??= {}).phaseLock = ctx.source.id; if (tapped) m.special.phaseInTapped = true; } }
    }
    const ids = new Set(objs.map((o) => o.id));
    for (const id of g.s.battlefield) { const a = g.s.objects[id]; if (a?.attachedTo && ids.has(a.attachedTo)) ids.add(a.id); }
    let n = 0;
    for (const id of ids) { const o = g.s.objects[id]; if (o && !o.phasedOut && !queryStatic(g, 'CantPhaseOut', o)) { emit(g, { type: 'PhasedOut', card: o.id }); o.phasedOut = true; n++; } }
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
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt', 'TargetMin', 'TargetMax', 'Duration', 'TargetUnique', 'TargetsWithDifferentControllers', 'NoLonger', 'RememberGoaded'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    // "Then each creature you control is no longer goaded." (Serene Sleuth)
    if (ab.params.NoLonger === 'True') {
      const ids = new Set(subjects(ctx, ab, 'Self').objects.map((o) => o.id));
      for (const e of g.s.effects) if (e.mods.goadedBy && e.objs) e.objs = e.objs.filter((id) => !ids.has(id));
      g.s.effects = g.s.effects.filter((e) => !(e.mods.goadedBy && e.objs && !e.objs.length));
      g.touch();
      return;
    }
    const objs = subjects(ctx, ab, 'Self').objects.filter((o) => g.obj(o.id)?.zone === 'battlefield');
    if (!objs.length) return;
    addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: ab.params.Duration === 'Permanent' ? 'forever' : 'yourNextTurn', objs: objs.map((o) => o.id), mods: { goadedBy: ctx.controller }, untilPlayer: ctx.controller });
    if (ab.params.RememberGoaded === 'True') ctx.remembered.push(...objs.map((o) => o.id));
    g.log(`${g.pn(ctx.controller)} goads ${objs.map((o) => g.r(o)).join(', ')}.`);
  },
});

// MustBlock: "target creature blocks CARDNAME this turn if able" (Lure-likes on one creature; combat.ts applyBlockRequirements)
registerEffect('MustBlock', {
  handledParams: ['Choices', 'Chooser', 'Defined', 'ValidTgts', 'TgtPrompt', 'DefinedAttacker', 'BlockAllDefined', 'Duration'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    let blockers = ab.params.Choices ? [] : subjects(ctx, ab, 'Self').objects.filter((o) => g.obj(o.id)?.zone === 'battlefield');
    // "defending player chooses an untapped creature they control. That creature blocks CARDNAME" (Crashing Boars)
    if (ab.params.Choices) {
      const who = resolveDefined(ctx, ab.params.Chooser ?? 'You').players[0] ?? ctx.controller;
      const fc = filterCtxOf(ctx);
      const pool = g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.Choices, o));
      if (pool.length) blockers = yield* chooseCards(ctx, who, pool, 1, 1, `${ctx.sourceName}: choose a creature that must block it`);
    }
    let attacker = ctx.source && g.obj(ctx.source.id)?.zone === 'battlefield' ? ctx.source.id : '';
    if (ab.params.DefinedAttacker) {
      const d = ab.params.DefinedAttacker.startsWith('Valid ') ? undefined : resolveDefined(ctx, ab.params.DefinedAttacker).objects[0];
      attacker = d?.id ?? '';
    }
    const req = (g.s.turnInfo.mustBlock ??= {});
    // BlockAllDefined$: "it blocks each attacking creature this turn if able" (Blaze of Glory)
    if (ab.params.BlockAllDefined === 'True') attacker = '*' as typeof attacker;
    for (const b of blockers) { req[b.id] = attacker as string; g.log(`${g.r(b)} must block${attacker === ('*' as string) ? ' each attacking creature' : attacker ? ' ' + g.r(attacker) : ''} this turn if able.`); }
    g.touch();
  },
});

// Detain (701.35): until your next turn, it can't attack or block and its activated abilities can't be activated
registerEffect('Detain', {
  handledParams: ['Defined', 'ValidTgts', 'ValidTgtsDesc', 'TgtPrompt', 'TargetMin', 'TargetMax'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const objs = subjects(ctx, ab, 'Self').objects.filter((o) => g.obj(o.id)?.zone === 'battlefield');
    if (!objs.length) return;
    addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: 'yourNextTurn', objs: objs.map((o) => o.id), mods: { addKeywords: ["CARDNAME can't attack or block.", "CARDNAME's activated abilities can't be activated."] }, untilPlayer: ctx.controller });
    g.log(`${g.pn(ctx.controller)} detains ${objs.map((o) => g.r(o)).join(', ')}.`);
  },
});

// UnlockDoor: only reached by "unlock a door" effects (the Room's own unlock is a special action in cast.ts)
registerEffect('UnlockDoor', {
  handledParams: ['Door', 'Defined', 'ValidTgts', 'Mode'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    for (const o of subjects(ctx, ab, 'Self').objects) {
      const live = g.obj(o.id);
      const d = live && g.def(live);
      if (!live || !d || live.zone !== 'battlefield' || d.faces.length !== 2) continue;
      const open = unlockedDoors(g, live);
      const want = ab.params.Door !== undefined ? parseInt(ab.params.Door, 10) : [0, 1].find((i) => !open.includes(i));
      if (want !== undefined && !open.includes(want)) unlockDoor(g, live, want, ctx.controller);
    }
  },
});

// Learn (701.48): with no sideboard in Commander, learning means "you may discard a card. If you do, draw a card" (701.48a)
registerEffect('Learn', {
  handledParams: ['Defined'],
  aiKind: 'draw',
  *resolve(ctx, ab) {
    const g = ctx.g;
    for (const who of playersOf(ctx, ab, 'You')) {
      // "As long as CARDNAME is in your graveyard, if you would learn, you may instead return it to the battlefield" (Retriever Phoenix)
      const back = g.inZone('graveyard', who).filter((o) => chars(g, o).replacements.some((r) => r.api === 'Learn'));
      if (back.length) {
        const [bird] = yield* chooseCards(ctx, who, back, 0, 1, 'Learn: you may return this card to the battlefield instead');
        if (bird) { yield* moveObject(g, bird.id, 'battlefield', { controller: who }); continue; }
      }
      const hand = g.inZone('hand', who);
      if (!hand.length) continue;
      const pick = yield* chooseCards(ctx, who, hand, 0, 1, `${ctx.sourceName}: learn — you may discard a card to draw a card`);
      if (!pick[0]) continue;
      const moved = yield* moveObject(g, pick[0].id, 'graveyard', { cause: 'discard' });
      if (!moved) continue;
      emit(g, { type: 'Discarded', card: moved.id, oldId: pick[0].id, player: who, cardLki: g.s.lki[pick[0].id] });
      emitDiscardedAll(g, who, [moved.id]);
      yield* drawCards(g, who, 1);
      g.log(`${g.pn(who)} learns: discards ${g.r(moved)} and draws a card.`);
    }
  },
});

// applied by the Learn effect above
registerReplacement('Learn', { handledParams: ['ActiveZones', 'ValidPlayer', 'Optional', 'ReplaceWith', 'IsPresent', 'PresentZone', 'Description'], applies() { return false; }, *apply(_rc, ev) { return { ev }; } });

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

// Fog: "Prevent all combat damage that would be dealt this turn."
registerEffect('Fog', {
  handledParams: ['AILogic'],
  aiKind: 'pump',
  *resolve(ctx) {
    const g = ctx.g;
    const line = parseInlineScript('Event$ DamageDone | Prevent$ True | IsCombat$ True | Description$ Prevent all combat damage this turn.', 'R');
    if (!line) return;
    addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: 'eot', mods: {} });
    g.s.effects[g.s.effects.length - 1].repl = { line, svars: {}, remembered: [], sourceName: ctx.sourceName };
    g.log(`All combat damage this turn will be prevented (${ctx.sourceName}).`);
  },
});

// PreventDamage: "Prevent the next N damage that would be dealt to any target this turn." (a shield per target)
registerEffect('PreventDamage', {
  handledParams: ['Amount', 'ValidTgts', 'Defined', 'TgtPrompt', 'TargetMin', 'TargetMax', 'AILogic', 'PrecostDesc', 'DividedAsYouChoose', 'PreventionSubAbility', 'ShieldEffectTarget', 'CombatDamage'],
  aiKind: 'pump',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.PreventionEffect || (p.ShieldEffectTarget && !['Targeted', 'ParentTarget', 'You'].includes(p.ShieldEffectTarget))) throw new EngineUnsupported('PreventDamage variant');
    const n = p.Amount === 'All' ? 1e9 : num(ctx, ab, 'Amount', 1);
    const refs: TargetRef[] = p.ValidTgts !== undefined ? ctx.targets : (() => { const r = resolveDefined(ctx, p.Defined ?? 'Self'); return [...r.players.map((id) => ({ kind: 'player' as const, id })), ...r.objects.map((o) => ({ kind: 'object' as const, id: o.id }))]; })();
    // "prevent the next N damage, divided as you choose": each target gets its own part of the shield
    const amounts = new Map<TargetRef, number>(refs.map((t) => [t, n]));
    if (p.DividedAsYouChoose !== undefined && refs.length > n) refs.forEach((t, i) => amounts.set(t, i < n ? 1 : 0));
    else if (p.DividedAsYouChoose !== undefined && refs.length > 1) {
      const resp = yield { kind: 'distribute', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: divide ${n} prevention`, total: n, targets: refs.map((ref) => ({ ref, min: Math.min(1, n) })) } as never;
      const r = resp as { kind: string; amounts?: { ref: TargetRef; amount: number }[] };
      refs.forEach((t, i) => amounts.set(t, r.kind === 'distribute' && r.amounts ? Math.max(0, r.amounts.find((x) => x.ref.kind === t.kind && x.ref.id === t.id)?.amount ?? 0) : i === 0 ? n - refs.length + 1 : 1));
    }
    for (const t of refs) {
      const part = amounts.get(t) ?? n;
      if (part <= 0) continue;
      const on: TargetRef = p.ShieldEffectTarget === 'You' ? { kind: 'player', id: ctx.controller } : t;
      addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: 'eot', mods: {} });
      g.s.effects[g.s.effects.length - 1].shield = { target: t, remaining: part, sourceName: ctx.sourceName, ...(p.CombatDamage === 'True' ? { combatOnly: true } : {}), ...(p.PreventionSubAbility ? { then: { sub: p.PreventionSubAbility, svars: { ...ctx.svars }, on } } : {}) };
      g.log(`${ctx.sourceName}: the next ${part >= 1e9 ? 'all' : part} damage to ${t.kind === 'player' ? g.pn(t.id) : g.r(t.id)} this turn will be prevented.`);
    }
  },
});

// AddPhase: additional combat phases (Relentless Assault, Aurelia, Moraug, Hellkite Charger)
registerEffect('AddPhase', {
  handledParams: ['ExtraPhase', 'NumPhases', 'AfterPhase', 'FollowedBy', 'ConditionPhases', 'ConditionPlayerTurn', 'ConditionFirstCombat', 'ExtraPhaseDelayedTrigger', 'ExtraPhaseDelayedTriggerExecute', 'BeforeFirstPostCombatMainEnd'],
  aiKind: 'pump',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    // besides combat phases: additional beginning phases and upkeep / end steps (Sphinx of the Second Sun, Obeka, Y'shtola)
    const kind = p.ExtraPhase ?? 'Combat';
    const steps = ({ Combat: undefined, Beginning: ['untap', 'upkeep', 'draw'], Upkeep: ['upkeep'], 'End of Turn': ['end'] } as Record<string, import('@commandery/shared').Step[] | undefined>)[kind];
    if (kind !== 'Combat' && !steps) throw new EngineUnsupported(`AddPhase ${kind}`);
    const times = p.NumPhases ? num(ctx, ab, 'NumPhases', 1) : 1;
    if (p.ConditionPlayerTurn === 'True' && g.s.activePlayer !== ctx.controller) return;
    // "If it's the first combat phase of the turn, there is an additional combat phase" (Tifa, Martial Artist): later combats add none, or it never ends
    if (p.ConditionFirstCombat === 'True' && (g.s.turnInfo.tally?.combats ?? 1) > 1) { g.log(`${ctx.sourceName}: no additional combat (not the first combat phase).`); return; }
    if (p.ConditionPhases) {
      const ok = p.ConditionPhases.split(',').map((x) => x.trim().toLowerCase()).some((x) => x === g.s.step.toLowerCase());
      if (!ok) { g.log(`${ctx.sourceName}: no additional combat (not during a main phase).`); return; }
    }
    const after = p.AfterPhase ? (/combat/i.test(p.AfterPhase) ? 'endCombat' : p.AfterPhase === 'End of Turn' ? 'end' : p.AfterPhase.toLowerCase())
      : steps || g.s.step === 'main1' || g.s.step === 'main2' ? g.s.step : 'endCombat';
    // "At the beginning of that combat, untap all creatures you control" (Moraug, World at War): a delayed trigger armed when
    // the extra combat is queued, so it fires at that combat's beginning
    let delayed: DelayedTrigger | undefined;
    if (p.ExtraPhaseDelayedTrigger) {
      const trig = ctx.svars[p.ExtraPhaseDelayedTrigger] ? parseInlineScript(ctx.svars[p.ExtraPhaseDelayedTrigger], 'T') : null;
      const exec = svarAbility(ctx.svars, p.ExtraPhaseDelayedTriggerExecute);
      if (!trig || !exec) throw new EngineUnsupported('AddPhase delayed trigger');
      delayed = { id: 0, controller: ctx.controller, source: ctx.source?.id, sourceName: ctx.sourceName, mode: 'Phase', params: { ...trig.params }, execute: exec, svars: { ...ctx.svars }, remembered: [...ctx.remembered], oneShot: true, turn: g.s.turn };
    }
    for (let i = 0; i < times; i++) (g.s.extraPhases ??= []).push({ after, followedByMain: (p.FollowedBy ?? '').toLowerCase().startsWith('main'), ...(steps ? { steps } : {}), ...(delayed ? { delayed } : {}) });
    g.touch();
    const what = kind === 'Combat' ? 'combat phase' : kind === 'Beginning' ? 'beginning phase' : `${kind === 'Upkeep' ? 'upkeep' : 'end'} step`;
    g.log(`${ctx.sourceName}: there will be ${times === 1 ? `an additional ${what}` : `${times} additional ${what}s`}${p.FollowedBy ? ' followed by an additional main phase' : ''}.`);
  },
});

// Protection: "target creature gains protection from the color of your choice until end of turn" (Gains$ Choice | Choices$ AnyColor)
registerEffect('SkipTurn', {
  handledParams: ['NumTurns', 'Defined'],
  *resolve(ctx, ab) {
    const n = num(ctx, ab, 'NumTurns', 1);
    for (const pl of playersOf(ctx, ab, 'You')) {
      ctx.g.s.skipTurn[pl] = (ctx.g.s.skipTurn[pl] ?? 0) + n;
      ctx.g.log(`${ctx.g.pn(pl)} will skip ${n === 1 ? 'their next turn' : `their next ${n} turns`}.`);
    }
  },
});

/** The protection colors an effect gives: chosen, from a chosen color, or from a targeted card's colors. */
function* protectionGains(ctx: import('../registry.js').Ctx, p: Record<string, string>): Gen<string[]> {
  const COLORS = ['white', 'blue', 'black', 'red', 'green'];
  if (p.Gains === 'Choice') {
    // whatever the card is called, this is about being safe from something
    const ask: PickAsk = { pick: 'color', logic: 'Protection', text: 'protection', next: '', targets: [] };
    const extra = (p.Choices ?? 'AnyColor').split(',').map((x) => x.trim()).filter((x) => x !== 'AnyColor').map((x) => (x.toLowerCase() === 'artifact' ? 'artifacts' : x.toLowerCase()));
    // "protection from the card type of your choice" (Pippin)
    if (p.Choices === 'CardType') {
      const types = ['artifact', 'creature', 'enchantment', 'instant', 'land', 'planeswalker', 'sorcery'];
      const r = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a card type for protection`, options: types.map((t) => ({ id: t, label: t[0].toUpperCase() + t.slice(1) })), min: 1, max: 1, cancellable: false, aux: { ...ask, pick: 'cardType' } satisfies PickAsk };
      return [r.kind === 'options' && types.includes(r.ids[0]) ? r.ids[0] : 'creature'];
    }
    if (!(p.Choices ?? 'AnyColor').includes('AnyColor') || extra.some((x) => !['artifacts', 'colorless'].includes(x))) throw new EngineUnsupported(`Protection choices ${p.Choices}`);
    const offered = [...COLORS, ...extra];
    const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a color for protection`, options: offered.map((c) => ({ id: c, label: c[0].toUpperCase() + c.slice(1) })), min: 1, max: 1, cancellable: false, aux: ask };
    return [resp.kind === 'options' && offered.includes(resp.ids[0]) ? resp.ids[0] : 'black'];
  }
  if (p.Gains === 'ChosenColor') {
    const raw = ((ctx.source ?? ctx.sourceLki?.obj)?.chosen.color ?? (ctx.scratch.chosenColor as string | undefined) ?? '').toString();
    const c = (({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' } as Record<string, string>)[raw] ?? raw).toLowerCase();
    if (!COLORS.includes(c)) throw new EngineUnsupported('Protection from ChosenColor without a chosen color');
    return [c];
  }
  // "protection from each of that card's colors" (Opal Titan)
  if (p.Gains === 'Defined TriggeredCard') {
    const names: Record<string, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };
    return resolveDefined(ctx, 'TriggeredCard').objects.flatMap((o) => chars(ctx.g, o).colors.map((c) => names[c])).filter(Boolean);
  }
  if (p.Gains === 'TargetedCardColor') {
    const t = ctx.allTargets ? Object.values(ctx.allTargets).flat().find((x) => x.kind === 'object') : undefined;
    const o = t ? ctx.g.obj(t.id) ?? ctx.g.s.lki[t.id]?.obj : undefined;
    return o ? chars(ctx.g, o).colors.map((c) => ({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' } as Record<string, string>)[c]).filter(Boolean) : [];
  }
  const gains = (p.Gains ?? '').split(',').map((x) => x.trim().toLowerCase()).map((x) => (x === 'artifact' ? 'artifacts' : x)).filter((x) => COLORS.includes(x) || ['artifacts', 'creatures', 'everything', 'colorless'].includes(x));
  if (!gains.length) throw new EngineUnsupported(`Protection from ${p.Gains}`);
  return gains;
}

registerEffect('ProtectionAll', {
  handledParams: ['ValidCards', 'ValidPlayers', 'Gains', 'Choices', 'Duration'],
  aiKind: 'pump',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.ValidPlayers && p.ValidPlayers !== 'You') throw new EngineUnsupported('player protection');
    const gains = yield* protectionGains(ctx, p as Record<string, string>);
    if (!gains.length) return;
    // "You and permanents you control gain protection from that color" (Seht's Tiger)
    if (p.ValidPlayers) {
      addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: p.Duration === 'Permanent' ? 'forever' : 'eot', mods: {} });
      const e = g.s.effects[g.s.effects.length - 1];
      e.protectsPlayer = ctx.controller;
      e.protectsFrom = gains;
      g.log(`${g.pn(ctx.controller)} gains protection from ${gains.join(' and ')} until end of turn.`);
      if (!p.ValidCards) return;
    }
    const fc = filterCtxOf(ctx);
    const objs = g.inZone('battlefield').filter((o) => matchesFilter(fc, p.ValidCards ?? 'Creature', o)).map((o) => o.id);
    if (!objs.length) return;
    addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: p.Duration === 'Permanent' ? 'forever' : 'eot', objs, mods: { addKeywords: gains.map((c) => `Protection from ${c}`) } });
    g.log(`${objs.length} permanent${objs.length === 1 ? '' : 's'} gain protection from ${gains.join(' and ')} until end of turn.`);
  },
});

registerEffect('Protection', {
  handledParams: ['ValidTgts', 'Defined', 'Gains', 'Choices', 'TgtPrompt', 'TargetMin', 'TargetMax', 'Duration', 'AILogic', 'Choser'],
  aiKind: 'pump',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const objs = p.ValidTgts !== undefined ? ctx.targets.filter((t) => t.kind === 'object').map((t) => t.id) : resolveDefined(ctx, p.Defined ?? 'Self').objects.map((o) => o.id);
    if (!objs.length) return;
    // "protection from the color of its controller's choice" (Wishmonger): the creature's controller picks
    const picker = p.Choser === 'Controller' ? g.obj(objs[0])?.controller : undefined;
    const gains = yield* protectionGains(picker ? { ...ctx, controller: picker } : ctx, p as Record<string, string>);
    if (!gains.length) return;
    const dur = p.Duration === 'Permanent' ? 'forever' : p.Duration === 'UntilYourNextTurn' ? 'yourNextTurn' : 'eot';
    addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: dur, objs, mods: { addKeywords: gains.map((c) => `Protection from ${c}`) }, untilPlayer: ctx.controller });
    g.log(`${objs.map((id) => g.r(id)).join(', ')} gain${objs.length > 1 ? '' : 's'} protection from ${gains.join(' and ')}${dur === 'eot' ? ' until end of turn' : ''}.`);
  },
});

/** "1 1" x3 / "PayLife<1>" x3 / "Sac<1/Land>" x3: a cost paid once for each age counter (cumulative upkeep). */
function multiplyCost(cost: string, n: number): string {
  const c = cost.trim();
  // "B PayLife<2>" (Infernal Darkness): the mana and each other part are repeated on their own
  const parts = c.match(/\w+<[^>]*>/g) ?? [];
  const mana = c.replace(/\w+<[^>]*>/g, ' ').trim();
  if (mana && !/^[WUBRGCS\d\s/]+$/.test(mana)) throw new EngineUnsupported(`cumulative upkeep cost ${c}`);
  const out: string[] = [];
  // mana: hybrid pairs like "WU" are single symbols in Forge cost syntax
  if (mana) out.push(...Array.from({ length: n }, () => mana));
  for (const part of parts) {
    const m = /^(\w+)<(\d+)(\/.*)?>$/.exec(part);
    if (!m) throw new EngineUnsupported(`cumulative upkeep cost ${c}`);
    out.push(`${m[1]}<${parseInt(m[2], 10) * n}${m[3] ?? ''}>`);
  }
  return out.join(' ');
}

registerEffect('KWUpkeepCost', {
  handledParams: ['Mode', 'UpkeepCost'],
  aiKind: 'pump',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const src = ctx.source;
    if (!src || src.zone !== 'battlefield') return;
    let cost = ab.params.UpkeepCost ?? '0';
    if (ab.params.Mode === 'Echo') {
      if (src.echoDone) return;
      src.echoDone = true;
    } else {
      src.counters.AGE = (src.counters.AGE ?? 0) + 1;
      g.log(`${g.r(src)} gets an age counter (${src.counters.AGE}).`);
      cost = multiplyCost(cost, src.counters.AGE);
    }
    g.touch();
    delete ctx.scratch.manaByColor;
    const paid = yield* offerUnlessCost(ctx, ctx.controller, cost, true);
    if (ab.params.Mode !== 'Echo') emit(g, { type: 'PayCumulativeUpkeep', card: src.id, player: ctx.controller, extra: { paid: !!paid, byColor: ctx.scratch.manaByColor } } as never);
    if (paid && ab.params.Mode === 'Echo') emit(g, { type: 'PaidEcho', card: src.id, player: ctx.controller });
    if (paid) { g.log(`${g.pn(ctx.controller)} pays ${ab.params.Mode === 'Echo' ? 'echo' : 'cumulative upkeep'} for ${g.r(src)}.`); return; }
    const cur = g.obj(src.id);
    if (!cur || cur.zone !== 'battlefield') return;
    g.log(`${g.pn(ctx.controller)} doesn't pay; ${g.r(cur)} is sacrificed.`);
    const moved = yield* moveObject(g, cur.id, 'graveyard', { cause: 'sacrifice' });
    emit(g, { type: 'Sacrificed', card: moved?.id, oldId: cur.id, player: ctx.controller, cardLki: g.s.lki[cur.id] });
  },
});

// Earthbend N (Avatar: The Last Airbender): target land you control becomes a 0/0 creature with haste that's still a land; put N +1/+1
// counters on it; when it dies or is exiled, return it to the battlefield tapped. (The target is implied: see targeting.ts IMPLICIT_TARGETS.)
const EARTHBEND_RETURN = parseInlineScript('Mode$ ChangesZone | Origin$ Battlefield | Destination$ Graveyard,Exile | ValidCard$ Card.Self | Execute$ EarthbendReturn | TriggerDescription$ When this land dies or is exiled, return it to the battlefield tapped.', 'T')!;
registerEffect('Earthbend', {
  handledParams: ['Num', 'ValidTgts', 'TgtPrompt', 'RememberObjects'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const n = num(ctx, ab, 'Num', 0);
    for (const t of ctx.targets) {
      if (t.kind !== 'object') continue;
      const o = g.obj(t.id);
      if (!o || o.zone !== 'battlefield') continue;
      addEffect(g, {
        controller: ctx.controller, source: ctx.source?.id, duration: 'forever', objs: [o.id], untilPlayer: ctx.controller,
        mods: { addTypes: ['creature'], setPower: 0, setToughness: 0, addKeywords: ['Haste'], addScripts: [{ kind: 'T', ab: EARTHBEND_RETURN, svars: { EarthbendReturn: 'DB$ ChangeZone | Defined$ TriggeredNewCardLKICopy | Origin$ Graveyard,Exile | Destination$ Battlefield | Tapped$ True' } }] },
      });
      g.log(`${ctx.sourceName} earthbends ${g.nameOf(o)}: it's a 0/0 creature with haste.`);
      if (n > 0) yield* putCountersOn(ctx, { kind: 'object', id: o.id }, 'P1P1', n);
      if (ab.params.RememberObjects) ctx.remembered.push(o.id);
    }
    bent(g, ctx.controller, 'earth');
  },
});

// The Ring tempts you (701.54): your Ring gains its next ability (up to four), then you choose a creature you control as your Ring-bearer.
// The Ring-bearer's abilities come from the synthetic "Ring-bearer:N" keyword (characteristics.ts, keywords/synth.ts).
registerEffect('RingTemptsYou', {
  handledParams: ['Defined'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    for (const who of playersOf(ctx, ab, 'You')) {
      const pl = g.player(who);
      pl.ringTempted = (pl.ringTempted ?? 0) + 1;
      const creatures = g.battlefieldOf(who).filter((o) => chars(g, o).types.includes('creature'));
      const cur = pl.ringBearer && creatures.some((o) => o.id === pl.ringBearer) ? pl.ringBearer : undefined;
      let bearer: GameObject | undefined;
      if (creatures.length) {
        const picked = yield* chooseCards(ctx, who, creatures, 1, 1, 'The Ring tempts you: choose your Ring-bearer');
        bearer = picked[0] ?? creatures.find((o) => o.id === cur) ?? creatures[0];
      }
      pl.ringBearer = bearer?.id;
      g.touch();
      const lvl = Math.min(4, pl.ringTempted);
      g.log(`The Ring tempts ${g.pn(who)} (level ${lvl})${bearer ? `: ${g.r(bearer)} is their Ring-bearer` : ''}.`);
      emit(g, { type: 'RingTemptsYou', card: bearer?.id, player: who });
    }
  },
});

// "You win the game" (Triskaidekaphile, Simic Ascendancy, Thassa's Oracle) / "you lose the game" (104.2a, 104.3a)
registerEffect('WinsGame', {
  handledParams: ['Defined'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const winners = playersOf(ctx, ab, 'You').filter((p) => g.player(p).status === 'playing' && !gameOutcomeBlocked(g, 'GameWin', p));
    if (!winners.length) { g.log(`${ctx.sourceName}: that player can't win the game.`); return; }
    const losers = g.alivePlayers().map((p) => p.id).filter((p) => !winners.includes(p) && !gameOutcomeBlocked(g, 'GameLoss', p));
    g.log(`${winners.map((p) => g.pn(p)).join(', ')} wins the game (${ctx.sourceName}).`, { kind: 'game' });
    if (losers.length) eliminate(g, losers, 'lost', `${g.pn(winners[0])} won with ${ctx.sourceName}`);
  },
});
registerEffect('LosesGame', {
  handledParams: ['Defined'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const losers: PlayerId[] = [];
    for (const p of playersOf(ctx, ab, 'You')) {
      if (g.player(p).status !== 'playing' || gameOutcomeBlocked(g, 'GameLoss', p) || (yield* replaceGameLoss(g, p))) continue;
      losers.push(p);
    }
    if (losers.length) eliminate(g, losers, 'lost', ctx.sourceName);
  },
});

// Empower <Type> N (Marvel/Jace cards): put N loyalty counters on a <Type> token you control; if you control none, first
// create the "empower" planeswalker token for that type (tokenscripts u_empower_jace: "[-1]: Surveil 1", "[-3]: Draw a card").
registerEffect('Empower', {
  handledParams: ['Type', 'Num'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const type = ab.params.Type ?? 'Jace';
    const n = ab.params.Num !== undefined ? Math.max(0, evalNum(ctx, ab.params.Num)) : 1;
    let tok = g.battlefieldOf(ctx.controller).find((o) => o.isToken && chars(g, o).types.includes('planeswalker') && chars(g, o).subtypes.includes(type));
    if (!tok) {
      const td = [...g.db.tokens.values()].find((t) => t.id.startsWith('u_empower_') && t.face.types.subtypes.includes(type)) ?? g.db.tokens.get(`u_empower_${type.toLowerCase()}`);
      if (!td) throw new EngineUnsupported(`Empower ${type}: no token script`);
      // created with no loyalty, then given N right away (still mid-resolution, so no state check in between; 122.6 counts it as "put")
      const made = yield* createToken(g, td.face, td.id, ctx.controller);
      if (!made) return;
      g.log(`${g.pn(ctx.controller)} creates a ${type} planeswalker token.`);
      tok = made;
    }
    yield* putCountersOn(ctx, { kind: 'object', id: tok.id }, 'LOYALTY', n);
    g.log(`${g.pn(ctx.controller)} empowers ${g.r(tok)} (${n}).`);
  },
});

// "SP$ PermanentCreature | Cost$ ..." only carries the permanent spell's additional costs: cast.ts spellRoot casts it as a plain
// permanent spell, so these never resolve as effects themselves.
for (const api of ['PermanentCreature', 'PermanentNoncreature']) registerEffect(api, { handledParams: ['Cost'], *resolve() { /* see spellRoot */ } });

registerEffect('ChampionExile', {
  handledParams: ['Type'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const src = ctx.source;
    if (!src || src.zone !== 'battlefield') return;
    const types = (ab.params.Type ?? 'Creature').split(',').map((x) => x.trim());
    const fc = filterCtxOf(ctx);
    const cands = g.battlefieldOf(src.controller).filter((o) => o.id !== src.id && types.some((t) => matchesFilter(fc, `${t}.YouCtrl`, o)));
    const pick = cands.length ? (yield* chooseCards(ctx, src.controller, cands, 0, 1, `Champion: exile another ${types.join(' or ')} you control, or sacrifice ${g.nameOf(src)}`))[0] : undefined;
    if (pick) {
      const ex = yield* moveObject(g, pick.id, 'exile', {});
      if (ex) { (src.special ??= {}).championed = ex.id; g.log(`${g.r(src)} champions ${g.r(ex)}.`); emit(g, { type: 'Championed', card: ex.id, source: src.id, player: src.controller }); return; }
    }
    const moved = yield* moveObject(g, src.id, 'graveyard', { cause: 'sacrifice' });
    emit(g, { type: 'Sacrificed', card: moved?.id, oldId: src.id, player: src.controller, cardLki: g.s.lki[src.id] });
    g.log(`${g.pn(src.controller)} sacrifices ${g.r(moved ?? src.id)} (nothing championed).`);
  },
});

registerEffect('ChampionReturn', {
  handledParams: [],
  *resolve(ctx) {
    const g = ctx.g;
    const src = ctx.sourceLki?.obj ?? ctx.source;
    const id = src?.special?.championed as string | undefined;
    const o = id ? g.obj(id) : undefined;
    if (!o || o.zone !== 'exile') return;
    const back = yield* moveObject(g, o.id, 'battlefield', { controller: o.owner });
    if (back) g.log(`${g.r(back)} returns to the battlefield.`);
  },
});

registerEffect('TributeOffer', {
  handledParams: ['Num'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const src = ctx.source;
    if (!src) return;
    const n = num(ctx, ab, 'Num', 1);
    const opps = g.opponents(src.controller).filter((p) => g.player(p).status === 'playing');
    if (!opps.length) return;
    let opp = opps[0];
    if (opps.length > 1) {
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: src.controller, sourceId: src.id, prompt: `Tribute: choose an opponent`, options: opps.map((p) => ({ id: p, label: g.pn(p) })), min: 1, max: 1, cancellable: false };
      if (resp.kind === 'options' && opps.includes(resp.ids[0])) opp = resp.ids[0];
    }
    const resp = yield { kind: 'chooseOption', purpose: 'other', player: opp, sourceId: src.id, prompt: `Tribute ${n}: put ${n} +1/+1 counter${n === 1 ? '' : 's'} on ${g.nameOf(src)}?`, options: [{ id: 'yes', label: 'Pay tribute' }, { id: 'no', label: 'Refuse' }], min: 1, max: 1, cancellable: false };
    if (resp.kind === 'options' && resp.ids[0] === 'yes') {
      src.counters.P1P1 = (src.counters.P1P1 ?? 0) + n;
      src.chosen.mode = 'tributePaid';
      g.log(`${g.pn(opp)} pays tribute: ${g.nameOf(src)} enters with ${n} +1/+1 counter${n === 1 ? '' : 's'}.`);
    } else g.log(`${g.pn(opp)} refuses tribute.`);
  },
});

registerEffect('TributeCheck', {
  handledParams: [],
  *resolve(ctx) {
    const src = ctx.source ?? ctx.sourceLki?.obj;
    if (!src || src.chosen.mode === 'tributePaid') return;
    const sub = svarAbility(ctx.svars, 'TrigNotTribute');
    if (sub) yield* runChain(ctx, sub);
  },
});

// "If two or more players are tied for highest life total, the game is a draw" (Celestial Convergence)
registerEffect('GameDrawn', {
  handledParams: [],
  *resolve(ctx) {
    const g = ctx.g;
    g.log(`The game is a draw (${ctx.sourceName}).`, { kind: 'game' });
    eliminate(g, g.alivePlayers().map((p) => p.id), 'draw', 'The game is a draw');
  },
});
