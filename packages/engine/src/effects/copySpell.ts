// `CopySpellAbility`: copy a spell on the stack (Twincast, Reverberate, Dualcaster Mage, magecraft "copy that spell", Storm, Double Vision...).
// A copy is a new stack object controlled by the copier with the same characteristics, choices and targets (707.10); its controller may
// choose new targets when the effect says so. Spell copies are tokens of a sort: they cease to exist when they leave the stack, and a
// copy of a permanent spell becomes a token permanent (707.10f / 111.12).
import { topSlice } from '../util.js';
import { applyReplacements } from '../replace.js';
import { applyVarReplacements } from '../replacements/lifeGain.js';
import { evalNum } from '../values.js';
import type { PlayerId, TargetRef, Color } from '@commandery/shared';
import type { G } from '../core.js';
import { registerEffect, registerReplacement, registerStatic } from '../registry.js';
import { queryStatic } from '../statics.js';
import { matchSubject } from '../statics/common.js';
import type { Ctx } from '../registry.js';
import type { GameObject, StackItem } from '../state.js';
import type { Gen } from '../util.js';
import { resolveDefined } from '../defined.js';
import { newObject, moveObject } from '../ops.js';
import { chars } from '../characteristics.js';
import { getEffect } from '../registry.js';
import { collectNeeds, chooseTargetsFor, announceTargets } from '../targeting.js';
import { ctxFor } from '../resolve.js';
import { emit } from '../events.js';
import { num, yesNo, chooseCards } from './util.js';
import { matchesFilter, filterCtxOf } from '../filters.js';
import { EngineUnsupported } from '../resolve.js';

/** Put a copy of the spell `item` on the stack under `controller`. Returns the new stack item (or null). */
export function* copySpellOnStack(g: G, item: StackItem, controller: PlayerId, opts: { mayChooseTargets?: boolean; ctx?: Ctx; targets?: Record<string, TargetRef[]>; nonLegendary?: boolean; edit?: Record<string, string | undefined> } = {}): Gen<StackItem | null> {
  const orig = g.obj(item.id);
  if (!orig || item.kind !== 'spell') return null;
  // "This spell can't be copied" (Display of Power, See Double)
  if (queryStatic(g, 'CantBeCopied', orig)) { g.log(`${g.r(orig)} can't be copied.`); return null; }
  const o: GameObject = newObject(g, {
    owner: controller, controller, zone: 'stack', cardId: orig.cardId, token: orig.token, copyFace: orig.copyFace, faceIndex: orig.faceIndex,
    isToken: true, cast: orig.cast ? { ...orig.cast } : undefined, chosen: { ...orig.chosen },
  });
  // "copy that spell, except the copy isn't legendary" (Osgood, The Sixth Doctor)
  if (opts.nonLegendary) { const f = structuredClone(g.copiableFace(orig)); f.types.supertypes = f.types.supertypes.filter((t) => t !== 'Legendary'); o.copyFace = f; }
  // "except the copy is red" (Fork), "except it's a 1/1 Spirit in addition to its other types" (Donal, Herald of Wings)
  const e = opts.edit;
  if (e && (e.SetColor || e.AddTypes || e.SetPower || e.SetToughness)) {
    const f = structuredClone(o.copyFace ?? g.copiableFace(orig));
    const COL: Record<string, Color> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
    if (e.SetColor) f.colors = e.SetColor.split(/\s*[,&]\s*/).map((c) => COL[c.toLowerCase()]).filter(Boolean);
    if (e.AddTypes) for (const t of e.AddTypes.split(/\s*[&,]\s*/).filter(Boolean)) if (!f.types.subtypes.includes(t) && !f.types.cardTypes.includes(t)) f.types.subtypes.push(t);
    if (e.SetPower) f.power = e.SetPower;
    if (e.SetToughness) f.toughness = e.SetToughness;
    o.copyFace = f;
  }
  const copy: StackItem = {
    ...structuredClone(item), id: o.id, sourceId: o.id, controller, isCopy: true, exileAfter: false, sourceLki: undefined,
  };
  delete (copy as Partial<StackItem>).sourceLki;
  if (opts.targets) copy.targets = { ...copy.targets, ...opts.targets };
  else if (opts.mayChooseTargets) {
    const cx = ctxFor(g, { controller, source: o, svars: copy.svars, x: copy.x });
    cx.item = copy;
    cx.modes = copy.modes;
    const needs = collectNeeds(cx, copy.ability, copy.modes);
    if (needs.length && needs.some((n) => n.legal.length > n.min || (n.legal.length && !sameTargets(copy.targets[n.key], n.legal)))) {
      const want = yield* yesNo(opts.ctx ?? cx, controller, `Choose new targets for the copy of ${g.nameOf(orig)}?`);
      if (want) {
        const r = yield* chooseTargetsFor(cx, needs, false, controller);
        if (r && r !== 'fail') copy.targets = { ...copy.targets, ...r };
      }
    }
  }
  g.s.stack.push(copy);
  const tg = Object.values(copy.targets).flat();
  g.log(`${g.pn(controller)} puts a copy of ${g.r(orig)} on the stack${tg.length ? ` targeting ${describe(g, tg)}` : ''}.`, { kind: 'game' });
  g.touch();
  emit(g, { type: 'SpellCopied', card: o.id, player: controller });
  announceTargets(g, copy);
  return copy;
}

function sameTargets(a: TargetRef[] | undefined, b: TargetRef[]): boolean {
  return !!a && a.length === b.length && a.every((x, i) => x.id === b[i].id);
}
function describe(g: G, ts: TargetRef[]): string {
  return ts.map((t) => (t.kind === 'player' ? g.pn(t.id) : g.obj(t.id) ? g.r(t.id) : '(gone)')).join(', ');
}

registerEffect('CopySpellAbility', {
  handledParams: ['Defined', 'ValidTgts', 'TargetType', 'MayChooseTarget', 'Amount', 'Controller', 'Optional', 'TgtPrompt', 'ValidTgtsDesc', 'RememberCopies', 'RememberNewCard', 'AILogic', 'StackDescription', 'CopyForEachCanTarget', 'ChooseOnlyOne', 'DefinedTarget', 'NonLegendary', 'SetColor', 'AddTypes', 'SetPower', 'SetToughness'],
  aiKind: 'draw',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const edit = { SetColor: p.SetColor, AddTypes: p.AddTypes, SetPower: p.SetPower, SetToughness: p.SetToughness };
    // "then copy all other activated and triggered abilities you control" (Ulalek)
    if (/^ValidStack Ability\.YouCtrl/.test(p.Defined ?? '')) {
      const mine = g.s.stack.filter((i) => i.kind !== 'spell' && i.controller === ctx.controller && i.id !== ctx.item?.id);
      for (const it of mine) yield* copyAbilityOnStack(g, it, ctx.controller, { ctx, mayChooseTargets: p.MayChooseTarget === 'True' });
      return;
    }
    let objs: GameObject[];
    if (p.ValidTgts !== undefined) objs = ctx.targets.filter((t) => t.kind === 'object').map((t) => g.obj(t.id)).filter((o): o is GameObject => !!o);
    else objs = resolveDefined(ctx, p.Defined ?? 'Targeted').objects.map((o) => g.obj(o.id)).filter((o): o is GameObject => !!o);
    const items = objs.map((o) => g.s.stack.find((i) => i.id === o.id && i.kind === 'spell') ?? (ctx.item?.id === o.id && ctx.item.kind === 'spell' ? ctx.item : undefined)).filter((i): i is StackItem => !!i); // the resolving spell copying itself (Chain of Acid)
    // "copy target triggered ability you control. You may choose new targets for the copy" (Strionic Resonator, Rings of Brighthearth-likes)
    const abilityTgts = ctx.targets.filter((t) => t.kind === 'object').map((t) => g.s.stack.find((i) => i.id === t.id && i.kind !== 'spell')).filter((i): i is StackItem => !!i);
    // "whenever you activate an ability ..., copy it" (Rings of Brighthearth): the trigger names the ability on the stack
    const triggering = (p.Defined ?? '') === 'TriggeredSpellAbility' && typeof ctx.event?.extra?.stackId === 'string' ? g.s.stack.find((i) => i.id === ctx.event!.extra!.stackId && i.kind !== 'spell') : undefined;
    if (triggering) abilityTgts.push(triggering);
    if (!items.length && abilityTgts.length) {
      const who2: PlayerId = p.Controller ? resolveDefined(ctx, p.Controller).players[0] ?? ctx.controller : ctx.controller;
      // "copy it twice" (Mister Fantastic): Amount$ copies of each
      const times = p.Amount ? num(ctx, ab, 'Amount', 1) : 1;
      for (const it of abilityTgts) for (let i = 0; i < times; i++) yield* copyAbilityOnStack(g, it, who2, { ctx, mayChooseTargets: p.MayChooseTarget === 'True' });
      return;
    }
    if (!items.length) {
      if (objs.some((o) => o.zone === 'stack') || /Activated|Triggered|Ability/i.test(p.TargetType ?? '') || /ValidStack .*Ability/.test(p.Defined ?? '')) {
        throw new EngineUnsupported('CopySpellAbility of an ability');
      }
      g.log(`${ctx.sourceName}: there is no spell to copy.`);
      return;
    }
    const who: PlayerId = p.Controller ? resolveDefined(ctx, p.Controller).players[0] ?? ctx.controller : ctx.controller;
    const n = applyVarReplacements(ctx.g, 'CopySpell', ctx.controller, { Amount: p.Amount ? num(ctx, ab, 'Amount', 1) : 1 }).Amount;
    if (p.Optional === 'True' && !(yield* yesNo(ctx, who, `${ctx.sourceName}: copy ${g.nameOf(g.mustObj(items[0].id))}?`))) return;
    // "copy that spell for each other creature it could target; each copy targets a different one of them"
    // (Mirrorwing Dragon, Zada, Precursor Golem, Ink-Treader Nephilim)
    if (p.CopyForEachCanTarget) {
      for (const it of items) {
        const orig = g.obj(it.id);
        if (!orig) continue;
        const cx = ctxFor(g, { controller: who, source: orig, svars: it.svars, x: it.x });
        cx.item = it; cx.modes = it.modes;
        const need = collectNeeds(cx, it.ability, it.modes).find((nd) => nd.max === 1);
        if (!need) continue;
        const fc = filterCtxOf(ctx);
        const current = new Set((it.targets[need.key] ?? []).map((t) => t.id));
        let cands = need.legal.filter((t) => !current.has(t.id) && matchesFilter(fc, p.CopyForEachCanTarget!, t.kind === 'player' ? t.id : g.obj(t.id) ?? t.id));
        if (p.ChooseOnlyOne === 'True' && cands.length > 1) {
          const objsC = cands.map((t) => g.obj(t.id)).filter((o): o is GameObject => !!o);
          const pick = objsC.length ? (yield* chooseCards(ctx, who, objsC, 1, 1, `${ctx.sourceName}: choose the new target for the copy`))[0] : undefined;
          cands = pick ? cands.filter((t) => t.id === pick.id) : cands.slice(0, 1);
        }
        for (const t of cands) {
          const c = yield* copySpellOnStack(g, it, who, { ctx, targets: { [need.key]: [t] }, nonLegendary: p.NonLegendary === 'True', edit });
          if (c && (p.RememberCopies === 'True' || p.RememberNewCard === 'True')) ctx.remembered.push(c.id);
        }
      }
      return;
    }
    // "for each other opponent, choose that player or a permanent they control; the copy targets that" (Zevlor)
    if (p.DefinedTarget === 'OppNonTriggeredSpellAbilityTargetsOrController') {
      for (const it of items) {
        const orig = g.obj(it.id);
        if (!orig) continue;
        const cx = ctxFor(g, { controller: who, source: orig, svars: it.svars, x: it.x });
        cx.item = it; cx.modes = it.modes;
        const need = collectNeeds(cx, it.ability, it.modes).find((nd) => nd.max === 1);
        if (!need) continue;
        const sideOf = (t: TargetRef): PlayerId | undefined => (t.kind === 'player' ? t.id as PlayerId : g.obj(t.id)?.controller);
        const taken = new Set((it.targets[need.key] ?? []).map(sideOf));
        for (const opp of g.alivePlayers().map((pl) => pl.id).filter((id) => id !== who && !taken.has(id))) {
          const legal = need.legal.filter((t) => sideOf(t) === opp);
          if (!legal.length) continue;
          let t = legal[0];
          if (legal.length > 1) {
            const perms = legal.filter((x) => x.kind === 'object').map((x) => g.obj(x.id)).filter((o): o is GameObject => !!o);
            const face = legal.find((x) => x.kind === 'player');
            // picking no permanent means the player, when the spell can target them
            const pick = perms.length ? (yield* chooseCards(ctx, who, perms, face ? 0 : 1, 1, `${ctx.sourceName}: choose a permanent ${g.pn(opp)} controls for the copy${face ? ` (choose none to target ${g.pn(opp)})` : ''}`))[0] : undefined;
            t = (pick ? legal.find((x) => x.id === pick.id) : face) ?? t;
          }
          const c = yield* copySpellOnStack(g, it, who, { ctx, targets: { [need.key]: [t] }, edit });
          if (c && (p.RememberCopies === 'True' || p.RememberNewCard === 'True')) ctx.remembered.push(c.id);
        }
      }
      return;
    }
    // "for each of those creatures, copy that spell. The copy targets that creature" (Feather, Radiant Arbiter)
    if (p.DefinedTarget) {
      const chosen = resolveDefined(ctx, p.DefinedTarget).objects;
      for (const it of items) {
        const orig = g.obj(it.id);
        if (!orig) continue;
        const cx = ctxFor(g, { controller: who, source: orig, svars: it.svars, x: it.x });
        cx.item = it; cx.modes = it.modes;
        const need = collectNeeds(cx, it.ability, it.modes).find((nd) => nd.max === 1);
        if (!need) continue;
        for (const o of chosen) {
          const t = need.legal.find((x) => x.kind === 'object' && x.id === o.id);
          if (!t) continue;
          const c = yield* copySpellOnStack(g, it, who, { ctx, targets: { [need.key]: [t] }, edit });
          if (c && (p.RememberCopies === 'True' || p.RememberNewCard === 'True')) ctx.remembered.push(c.id);
        }
      }
      return;
    }
    for (const it of items) {
      for (let i = 0; i < n; i++) {
        const c = yield* copySpellOnStack(g, it, who, { mayChooseTargets: p.MayChooseTarget === 'True', ctx, nonLegendary: p.NonLegendary === 'True', edit });
        if (c && (p.RememberCopies === 'True' || p.RememberNewCard === 'True')) ctx.remembered.push(c.id);
      }
    }
  },
});

registerReplacement('Cascade', {
  handledParams: ['ActiveZones', 'ValidPlayer', 'ReplaceWith', 'ReplacementResult', 'Description'],
  applies(rc, ev) { return ev.player === rc.controller; },
  // the land itself is offered by KWCascade below, once per copy of this ability
  *apply(_rc, ev) { return { ev: { ...ev, amount: (ev.amount ?? 0) + 1 } }; },
});

registerEffect('KWCascade', {
  handledParams: [],
  aiKind: 'draw',
  *resolve(ctx) {
    const g = ctx.g;
    const me = ctx.controller;
    const src = ctx.source ?? ctx.sourceLki?.obj;
    const cmc = ctx.source ? chars(g, ctx.source).cmc : ctx.sourceLki?.chars.cmc ?? 0;
    const exiled: GameObject[] = [];
    let hit: GameObject | undefined;
    for (;;) {
      const lib = g.s.lists[me].library;
      if (!lib.length) break;
      const top = g.mustObj(lib[lib.length - 1]);
      const moved = yield* moveObject(g, top.id, 'exile', { cause: 'cascade' });
      if (!moved) continue;
      exiled.push(moved);
      const c = chars(g, moved);
      if (!c.types.includes('land') && c.cmc < cmc) { hit = moved; break; }
    }
    g.log(`${g.pn(me)} cascades${src ? ` (${g.nameOf(src)})` : ''}, exiling ${exiled.map((o) => g.r(o)).join(', ') || 'nothing'}.`);
    // "As you cascade, you may put a land card from among the exiled cards onto the battlefield tapped" (Averna): once per such permanent
    const lands = (yield* applyReplacements(g, { type: 'Cascade', player: me, amount: 0 })).ev?.amount ?? 0;
    for (let i = 0; i < lands; i++) {
      const pool = exiled.filter((o) => g.obj(o.id)?.zone === 'exile' && chars(g, o).types.includes('land'));
      if (!pool.length) break;
      const [land] = yield* chooseCards(ctx, me, pool, 0, 1, 'You may put a land card onto the battlefield tapped');
      if (!land) break;
      g.log(`${g.pn(me)} puts ${g.nameOf(land)} onto the battlefield tapped.`);
      yield* moveObject(g, land.id, 'battlefield', { controller: me, tapped: true });
    }
    let castId: string | undefined;
    if (hit && (yield* yesNo(ctx, me, `Cascade: cast ${g.nameOf(hit)} without paying its mana cost?`))) {
      const playAb = { kind: 'DB', api: 'Play', params: { Defined: 'Remembered', WithoutManaCost: 'True' }, raw: '' } as const;
      const sub: Ctx = { ...ctx, remembered: [hit.id] };
      const before = g.s.stack.length;
      yield* getEffect('Play')!.resolve(sub, playAb as never);
      if (g.s.stack.length > before) castId = hit.id;
    }
    const rest = exiled.filter((o) => o.id !== castId && g.obj(o.id)?.zone === 'exile');
    const order = g.shuffleArr(rest.map((o) => o.id));
    for (const id of order) yield* moveObject(g, id, 'library', { position: 'bottom' });
  },
});

// Discover N (701.57): exile cards from the top of your library until you exile a nonland card with mana value N or less. Cast it without
// paying its mana cost or put it into your hand; put the rest on the bottom of your library in a random order.
registerEffect('Discover', {
  handledParams: ['Num', 'Defined', 'RememberDiscovered'],
  aiKind: 'draw',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const me = ctx.controller;
    const n = evalNum(ctx, ab.params.Num ?? '0');
    const exiled: GameObject[] = [];
    let hit: GameObject | undefined;
    for (;;) {
      const lib = g.s.lists[me].library;
      if (!lib.length) break;
      const moved = yield* moveObject(g, lib[lib.length - 1], 'exile', { cause: 'discover' });
      if (!moved) continue;
      exiled.push(moved);
      const c = chars(g, moved);
      if (!c.types.includes('land') && c.cmc <= n) { hit = moved; break; }
    }
    g.log(`${g.pn(me)} discovers ${n}, exiling ${exiled.map((o) => g.r(o)).join(', ') || 'nothing'}.`);
    if (hit && ab.params.RememberDiscovered === 'True') ctx.remembered.push(hit.id);
    let kept: string | undefined;
    if (hit) {
      if (yield* yesNo(ctx, me, `Discover: cast ${g.nameOf(hit)} without paying its mana cost? (No puts it into your hand.)`)) {
        const playAb = { kind: 'DB', api: 'Play', params: { Defined: 'Remembered', WithoutManaCost: 'True' }, raw: '' } as const;
        const before = g.s.stack.length;
        yield* getEffect('Play')!.resolve({ ...ctx, remembered: [hit.id] }, playAb as never);
        if (g.s.stack.length > before) kept = hit.id;
      }
      if (!kept) {
        const h = g.obj(hit.id);
        if (h && h.zone === 'exile') { const m = yield* moveObject(g, h.id, 'hand', {}); if (m) { kept = hit.id; g.log(`${g.pn(me)} puts ${g.r(m)} into their hand.`); } }
      }
    }
    const rest = exiled.filter((o) => o.id !== kept && g.obj(o.id)?.zone === 'exile');
    for (const id of g.shuffleArr(rest.map((o) => o.id))) yield* moveObject(g, id, 'library', { position: 'bottom' });
    emit(g, { type: 'Discovered', player: me, amount: n });
  },
});

/** Put a copy of an activated or triggered ability on the stack (707.10); its controller may choose new targets. */
export function* copyAbilityOnStack(g: G, item: StackItem, controller: PlayerId, opts: { ctx?: Ctx; mayChooseTargets?: boolean }): Gen<StackItem | null> {
  const copy: StackItem = { ...structuredClone(item), id: g.newMiscId('a'), controller, isCopy: true };
  delete (copy as Partial<StackItem>).sourceLki;
  const src = g.obj(item.sourceId) ?? g.s.lki[item.sourceId]?.obj;
  if (opts.mayChooseTargets && src) {
    const cx = ctxFor(g, { controller, source: src, svars: copy.svars, x: copy.x });
    cx.item = copy;
    cx.modes = copy.modes;
    const needs = collectNeeds(cx, copy.ability, copy.modes);
    if (needs.length && needs.some((n) => n.legal.length > n.min || (n.legal.length && !sameTargets(copy.targets[n.key], n.legal)))) {
      const want = yield* yesNo(opts.ctx ?? cx, controller, `Choose new targets for the copy of ${item.sourceName}'s ability?`);
      if (want) {
        const r = yield* chooseTargetsFor(cx, needs, false, controller);
        if (r && r !== 'fail') copy.targets = { ...copy.targets, ...r };
      }
    }
  }
  g.s.stack.push(copy);
  const tg = Object.values(copy.targets).flat();
  g.log(`${g.pn(controller)} puts a copy of ${item.sourceName}'s ${item.kind} ability on the stack${tg.length ? ` targeting ${describe(g, tg)}` : ''}.`, { kind: 'game' });
  g.touch();
  announceTargets(g, copy, false);
  return copy;
}

// Ripple N (702.60): when you cast this spell, you may reveal the top N cards of your library. You may cast spells with the same name
// from among them without paying their mana costs; the rest go on the bottom of your library.
registerEffect('KWRipple', {
  handledParams: ['Num'],
  aiKind: 'draw',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const me = ctx.controller;
    const n = evalNum(ctx, ab.params.Num ?? '4');
    const name = ctx.source ? g.nameOf(ctx.source) : ctx.sourceLki ? g.nameOf(ctx.sourceLki.obj) : undefined;
    if (!name || !g.s.lists[me].library.length) return;
    if (!(yield* yesNo(ctx, me, `Ripple ${n}: reveal the top ${n} cards of your library?`))) return;
    const top = topSlice(g.s.lists[me].library, n).reverse().map((id) => g.mustObj(id));
    g.s.revealed.push({ id: ++g.s.nextReveal, cards: top.map((o) => o.id), by: me, to: 'all', reason: 'Ripple' });
    g.log(`${g.pn(me)} reveals ${top.map((o) => g.r(o)).join(', ')} (ripple).`);
    const same = top.filter((o) => g.nameOf(o) === name && !chars(g, o).types.includes('land'));
    const moved: GameObject[] = [];
    for (const o of same) { const m = yield* moveObject(g, o.id, 'exile', { cause: 'ripple' }); if (m) moved.push(m); }
    const cast = new Set<string>();
    for (const m of moved) {
      if (!(yield* yesNo(ctx, me, `Ripple: cast ${g.nameOf(m)} without paying its mana cost?`))) continue;
      const before = g.s.stack.length;
      yield* getEffect('Play')!.resolve({ ...ctx, remembered: [m.id] }, { kind: 'DB', api: 'Play', params: { Defined: 'Remembered', WithoutManaCost: 'True' }, raw: '' } as never);
      if (g.s.stack.length > before) cast.add(m.id);
    }
    const rest = [...top.filter((o) => !same.includes(o)).map((o) => o.id), ...moved.filter((m) => !cast.has(m.id) && g.obj(m.id)?.zone === 'exile').map((m) => m.id)];
    for (const id of g.shuffleArr(rest)) yield* moveObject(g, id, 'library', { position: 'bottom' });
  },
});

registerStatic('CantBeCopied', {
  handledParams: ['ValidCard'],
  applies: (sc, subject) => !!subject && typeof subject !== 'string' && matchSubject(sc, 'ValidCard', subject),
});
