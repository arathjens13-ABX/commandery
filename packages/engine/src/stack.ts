// CR 603.3, 608.2b
import { during } from './why.js';
import { bent } from './bend.js';
import type { PlayerId, ScriptAbility, TargetRef } from '@commandery/shared';
import type { G } from './core.js';
import type { GameEvent, StackItem, PendingTrigger, GameObject } from './state.js';
import type { Gen } from './util.js';
import { chars, hasKeyword, parseInlineScript } from './characteristics.js';
import { keywordName, keywordArg } from './registry.js';
import { chooseCards } from './effects/util.js';
import { putCountersOn } from './effects/putCounter.js';
import { ctxFor, ctxFromItem, runChain, describe, resolveDefinedPlayers } from './resolve.js';
import { auraTargetAbility, collectNeeds, chooseTargetsFor, recheckTargets, announceTargets, type TargetNeed, reuseTargets, type TargetRun } from './targeting.js';
import { resolveDefined } from './defined.js';
import { chainOf, svarAbility } from './abilities.js';
import { moveObject, attachTo, shuffleLibrary } from './ops.js';
import { queueSyntheticTrigger, emit } from './events.js';
import { addEffect } from './effectsUtil.js';
import { conditionOk, ctxForSource, UnsupportedValue, resolvedKey } from './values.js';
import { getEffect } from './registry.js';
import { evalValue } from './values.js';
import { cleanText } from './sanitize.js';
import { keywordTriggerText } from './keywordText.js';
import { cardSupport } from './support.js';
import { mutateOnto } from './mutate.js';
import { enterAttacking } from './combat.js';

export function* putPendingTriggers(g: G): Gen<boolean> {
  const s = g.s;
  if (s.pending.length === 0) return false;
  let added = false;
  const order = g.apnap(s.activePlayer);
  s.pending = s.pending.filter((t) => g.s.players.find((p) => p.id === t.controller)?.status === 'playing');
  for (const pid of order) {
    let mine = s.pending.filter((t) => t.controller === pid);
    if (mine.length === 0) continue;
    s.pending = s.pending.filter((t) => t.controller !== pid);
    for (const t of mine.filter(isHousekeeping)) yield* keepHouse(g, t);
    mine = mine.filter((t) => !isHousekeeping(t));
    if (mine.length > 1) mine = yield* orderTriggers(g, pid, mine);
    const runs = new Map<string, TargetRun>();
    for (const t of mine) {
      const key = triggerSig(g, t);
      const run = runs.get(key) ?? { index: 0, of: mine.filter((x) => triggerSig(g, x) === key).length };
      runs.set(key, run);
      run.index++;
      const item = yield* triggerToItem(g, t, run);
      if (item) {
        s.stack.push(item);
        announceTargets(g, item);
        added = true;
        // Strict Proctor, Firebender Ascension
        const cause = t.event;
        emit(g, { type: 'AbilityTriggered', card: t.source, player: t.controller, to: cause?.to, extra: { stackId: item.id, mode: t.trigger.params.Mode ?? t.trigger.api, lastChapter: t.trigger.params.LastChapter === 'True', causeCard: cause?.card } });
        const tg = Object.values(item.targets).flat();
        g.log(`${g.r(t.source)} triggers: ${item.text}${tg.length ? ` (targeting ${tg.map((x) => (x.kind === 'player' ? g.pn(x.id) : g.refOf(x.id))).join(', ')})` : ''}`, { kind: 'game', by: item.by, extraFrom: item.extraFrom });
      }
    }
  }
  g.touch();
  return added;
}

// Approach of the Second Sun
const onlyMarks = (t: PendingTrigger): boolean => t.trigger.params.Static === 'True' && t.ability.api === 'Effect' && Object.keys(t.ability.params).every((k) => ['DB', 'Name', 'Duration'].includes(k));
const isHousekeeping = (t: PendingTrigger): boolean => t.trigger.params.Static === 'True' && !t.ability.params.SubAbility && ['Cleanup', 'Bookkeeping', 'StoreSVar', 'KWAtNextEnd', 'BlitzSacAtEnd'].includes(t.ability.api) || onlyMarks(t);
function* keepHouse(g: G, t: PendingTrigger): Gen<void> {
  const source = g.obj(t.source);
  const sourceLki = g.s.lki[t.source];
  if (!source && t.ability.api === 'Cleanup') return;
  const ctx = ctxFor(g, { controller: t.controller, source, sourceName: source ? safeName(g, source) : '?', svars: t.svars, event: t.event, trigger: t.trigger, remembered: t.remembered });
  if (!source && sourceLki) ctx.sourceLki = sourceLki;
  yield* runChain(ctx, t.ability);
  // Vodalian War Machine
  if (source && t.ability.api === 'Cleanup' && t.trigger.params.Phase === 'Cleanup' && t.ability.params.ClearRemembered === 'True') { source.remembered = []; g.touch(); }
  // Infinite Reflection
  if (source && t.ability.api === 'Bookkeeping' && t.ability.params.RememberObjects) { source.remembered = t.ability.params.RememberObjects.includes('TappedCards') ? [...new Set([...source.remembered, ...ctx.remembered])] : [...ctx.remembered]; g.touch(); }
}

/** The same ability triggering several times at once */
const triggerSig = (g: G, t: PendingTrigger): string => t.ability.raw + '|' + (g.obj(t.source)?.cardId ?? t.source);

function* orderTriggers(g: G, pid: string, ts: PendingTrigger[]): Gen<PendingTrigger[]> {
  if (ts.every((t) => triggerSig(g, t) === triggerSig(g, ts[0]))) return ts;
  // Hero of Bladehold
  const makes = (t: PendingTrigger) => t.ability.api === 'Token' || t.ability.api === 'CopyPermanent';
  const pumps = (t: PendingTrigger) => t.ability.api === 'PumpAll';
  if (ts.some(makes) && ts.some(pumps)) ts = [...ts.filter(pumps), ...ts.filter((t) => !pumps(t))];
  // Esper Terra
  const chapter = (t: PendingTrigger) => parseInt(t.trigger.params.ChapterNum ?? '', 10) || 0;
  const saga = new Map(ts.map((t) => [t.source, ts.filter((x) => x.source === t.source && chapter(x)).sort((a, b) => chapter(b) - chapter(a))]));
  ts = ts.map((t) => (chapter(t) ? saga.get(t.source)!.shift()! : t));
  const srcIds = [...new Set(ts.map((t) => t.source))].filter((id) => g.obj(id));
  if (srcIds.length < 2 || ts.some((t) => !srcIds.includes(t.source))) return ts;
  const resp = yield {
    kind: 'arrange', player: pid, prompt: 'Order your triggered abilities. The first one happens first.', cards: srcIds,
    piles: [{ id: 'order', label: 'Order', min: srcIds.length, max: srcIds.length, ordered: true }],
  };
  if (resp.kind !== 'arrange') return ts;
  const wanted = resp.piles['order'] ?? srcIds;
  return [...wanted].reverse().flatMap((id) => ts.filter((t) => t.source === id));
}

function triggerToItem(g: G, t: PendingTrigger, run: TargetRun): Gen<StackItem | null> {
  const src = g.obj(t.source) ?? g.s.lki[t.source]?.obj;
  const name = src ? safeName(g, src) : '?';
  const does = cleanText(t.ability.params.SpellDescription, { name });
  const text = t.desc ? keywordTriggerText(cleanText(t.desc, { name, ability: does, base: t.ability.params.SpellDescription })) : does;
  return during(g, { stage: 'trigger', id: t.source, name, by: t.controller, text }, triggerToItemInner(g, t, run));
}
function* triggerToItemInner(g: G, t: PendingTrigger, run: TargetRun): Gen<StackItem | null> {
  // Wall of Stolen Identity
  if (t.trigger.api === 'Immediate' && !g.obj(t.source)) {
    const became = g.s.turnInfo.entered.find((x) => x.oldId === t.source && x.from === 'stack' && x.to === 'battlefield');
    if (became) t.source = became.id;
  }
  const srcObj = g.obj(t.source) ?? g.s.lki[t.source]?.obj;
  const ctx = ctxFor(g, { controller: t.controller, source: g.obj(t.source), sourceName: srcObj ? safeName(g, srcObj) : '?', svars: t.svars, event: t.event, trigger: t.trigger, remembered: t.remembered });
  if (!g.obj(t.source) && srcObj) ctx.sourceLki = g.s.lki[t.source];
  // Admonition Angel
  let remembered = t.remembered;
  if (!remembered?.length && t.trigger.api === 'ChangesZone' && t.trigger.params.Origin === 'Battlefield' && t.trigger.params.ValidCard === 'Card.Self') {
    const linked = (g.s.lki[t.source]?.obj ?? g.obj(t.source))?.linked;
    if (linked?.length) { remembered = [...linked]; ctx.remembered = [...linked]; }
  }
  // Living Lore
  if (!remembered?.length && srcObj?.remembered.length && (/Remembered/.test(t.trigger.params.ValidCard ?? '') || /(Defined|ImprintCards)\$ (Remembered|Player\.IsRemembered)\b|(ValidCards|ChangeType|Cost)\$ [^|]*\.IsRemembered/.test(t.ability.raw)
    // Eye of the Storm
    || /RepeatCards\$ Card\.IsRemembered/.test(t.svars[t.ability.params.SubAbility ?? ''] ?? ''))) { remembered = [...srcObj.remembered]; ctx.remembered = [...srcObj.remembered]; }
  let modes: string[] = [];
  const h = getEffect(t.ability.api);
  if (h?.castTimeAbilities) {
    const r = yield* h.castTimeAbilities(ctx, t.ability);
    if (r === null) return null;
    modes = ctx.modes ?? [];
  }
  const needs = collectNeeds(ctx, t.ability, modes);
  let targets: Record<string, TargetRef[]> = {};
  if (needs.length) {
    let forRest = false;
    const r = reuseTargets(needs, run.same) ?? (yield* chooseTargetsFor(ctx, needs, false, undefined, {
      ...(run.of > 1 ? { prompt: `Choose targets for ${ctx.sourceName} (${run.index} of ${run.of})`, ...(run.index < run.of ? { repeat: { index: run.index, of: run.of } } : {}) } : {}),
      onRest: () => { forRest = true; },
    }));
    if (forRest && r && r !== 'fail') run.same = r;
    // Bloodline Necromancer
    if (r === 'fail') g.log(`${srcObj ? safeName(g, srcObj) : ctx.sourceName}'s ability has no legal target.`);
    if (r === 'fail' || r === null) return null;
    targets = r;
  }
  // Deceiver Exarch
  const chosen = modes.map((m) => svarAbility(t.svars, m)).map((a) => (a ? describe(ctx, a) : '')).filter(Boolean).map((d) => d.replace(/[.\s]+$/, '')).join('; ');
  const does = describe(ctx, t.ability) || (chosen && chosen[0].toLowerCase() + chosen.slice(1));
  const text = t.desc ? keywordTriggerText(cleanText(t.desc, { name: ctx.sourceName, ability: does, base: t.ability.params.SpellDescription })) : describe(ctx, t.ability);
  return {
    id: g.newMiscId('a'), kind: 'triggered', sourceId: t.source, sourceName: ctx.sourceName, controller: t.controller, ability: t.ability, svars: t.svars, targets,
    x: 0, modes, kicked: 0, isCopy: false, text, event: t.event, trigger: t.trigger, remembered, sourceLki: g.s.lki[t.source],
    by: setOffBy(g, t.event), extraFrom: t.extraFrom, ...(t.imprinted ? { scratch: { imprinted: t.imprinted } } : {}),
  };
}

function setOffBy(g: G, ev: GameEvent): string | undefined {
  const id = ev.type === 'DamageDone' ? ev.source
    : ev.type === 'Attacks' || ev.type === 'SpellCast' || (ev.type === 'ChangesZone' && (ev.to === 'battlefield' || (ev.from === 'battlefield' && ev.to === 'graveyard'))) ? ev.card : undefined;
  const o = id ? g.obj(id) ?? g.s.lki[id]?.obj : undefined;
  return o && o.zone !== 'hand' && o.zone !== 'library' ? g.r(o) : undefined;
}

function safeName(g: G, o: GameObject): string {
  try {
    return g.nameOf(o);
  } catch {
    return '?';
  }
}

/** Sarkhan, Soul Aflame */
function* runLogged(g: G, ctx: ReturnType<typeof ctxFromItem>, root: ScriptAbility, srcRef: string, text: string, kind: string): Gen<void> {
  const logLen = g.s.log.length;
  const ver = g.s.ver;
  let mark = ver, changed = false;
  let declined: PlayerId | undefined;
  const chain = runChain(ctx, root, '', ctx.targets);
  let step = chain.next();
  while (!step.done) {
    changed ||= g.s.ver !== mark;
    const asked = step.value;
    const resp = yield asked;
    mark = g.s.ver;
    if ((asked.kind === 'chooseOption' && asked.purpose === 'optional' && resp.kind === 'options' && resp.ids[0] === 'no') || (asked.kind === 'chooseTargets' && asked.decline && resp.kind === 'cancel')) declined ??= asked.player;
    step = chain.next(resp);
  }
  changed ||= g.s.ver !== mark;
  if (g.s.log.length !== logLen) return;
  if (declined && !changed) {
    g.log(`${g.pn(declined)} chooses not to use ${ctx.sourceName}'s ability.`);
    return;
  }
  const picked = root.api === 'Charm' ? (ctx.modes ?? []).map((n) => svarAbility(ctx.svars, n)).map((m) => (m ? describe(ctx, m) : '')).filter(Boolean).join(' ') : '';
  const what = (text && text !== 'Charm' ? text : picked || text || root.api).replace(/[.\s]+$/, '');
  if (g.s.ver === ver) {
    g.log(`${srcRef} resolves, but nothing happens (${what}).`);
    g.noops.push({ source: ctx.sourceName, api: root.api, text: what, turn: g.s.turn });
    if (g.noops.length > 400) g.noops.shift();
  } else g.log(`${srcRef} resolves: ${what}.`);
}

/** Gelatinous Cube */
function keepMemory(g: G, sourceId: string, added: string[], gone: string[]): void {
  const source = g.obj(sourceId);
  if (!(added.length || gone.length) || !source || source.zone !== 'battlefield' || !(asksForMemory(g, source) || asksOnLeaving(g, source))) return;
  source.remembered = [...new Set([...source.remembered.filter((id) => !gone.includes(id)), ...added])];
  g.touch();
}
/** Soul Scourge */
function asksOnLeaving(g: G, source: GameObject): boolean {
  let face;
  try { face = g.face(source); } catch { return false; }
  return face.triggers.some((t) => t.params.Mode === 'ChangesZone' && t.params.Origin === 'Battlefield' && t.params.ValidCard === 'Card.Self'
    && /Defined\$ (Remembered|Player\.IsRemembered)\b/.test(face.svars[t.params.Execute ?? ''] ?? ''));
}
export function asksForMemory(g: G, source: GameObject): boolean {
  let face;
  try { face = g.face(source); } catch { return false; }
  // Tombstone Stairwell
  if (face.triggers.some((t) => /Remembered/.test(t.params.ValidCard ?? '') || /IsRemembered|ImprintCards\$ Remembered/.test(face.svars[t.params.Execute ?? ''] ?? ''))) return true;
  return face.abilities.some((a) => {
    if (a.kind !== 'AB') return false;
    let text = a.raw;
    const seen = new Set<string>();
    for (let i = 0; i < 8; i++) for (const m of text.matchAll(/[A-Za-z]\w*/g)) { const v = face.svars[m[0]]; if (v && !seen.has(m[0])) { seen.add(m[0]); text += ' | ' + v; } }
    return /IsRemembered|Remembered\$|(Defined|ChangeType|DefinedCards)\$ [^|]*Remembered/.test(text) && !/Remember[A-Z]\w*\$ /.test(text);
  });
}

/** Resolve the top object of the stack. */
export function* resolveTop(g: G): Gen<void> {
  const item = g.s.stack[g.s.stack.length - 1];
  if (!item) return;
  const prev = g.resolvingCtrl;
  g.resolvingCtrl = item.controller;
  const prevSource = g.resolvingSource;
  g.resolvingSource = item.sourceId;
  const prevCycling = g.resolvingCycling;
  g.resolvingCycling = item.kind === 'activated' && item.ability.params.Cycling === 'True';
  const prevKeyword = g.resolvingKeyword;
  g.resolvingKeyword = item.kind === 'triggered' ? item.ability.params.OfKeyword : undefined;
  const prevTargets = g.resolvingTargets;
  g.resolvingTargets = [...new Set(Object.values(item.targets ?? {}).flat().map((t) => t.id))];
  g.watch?.before(item);
  try { yield* during(g, { stage: 'resolving', id: item.sourceId, name: item.sourceName, by: item.controller, text: item.text, item }, resolveTopInner(g)); } finally { g.resolvingTargets = prevTargets; g.resolvingCtrl = prev; g.resolvingSource = prevSource; g.resolvingCycling = prevCycling; g.resolvingKeyword = prevKeyword; }
  if (g.s.left && !g.s.stack.length && !g.s.pending.length) delete g.s.left;
  g.watch?.after(item);
}
function* resolveTopInner(g: G): Gen<void> {
  const s = g.s;
  const item = s.stack.pop();
  if (!item) return;
  g.leftStack(item);
  g.touch();
  const ctx = ctxFromItem(g, item);
  if (item.kind === 'spell') {
    yield* resolveSpell(g, item, ctx);
    return;
  }
  if (item.kind === 'triggered' && item.trigger) {
    // CR 603.4
    const p = item.trigger.params;
    let stillTrue = true;
    if (p.CheckSVar || p.IsPresent || p.Condition) {
      // Verrak, Warped Sengir
      try { stillTrue = conditionOk(Object.assign(ctxForSource(g, ctx.source ?? ctx.sourceLki?.obj, item.svars), { event: item.event }), p); } catch (e) { if (!(e instanceof UnsupportedValue)) throw e; }
    }
    if (!stillTrue) {
      g.log(`${item.sourceName}'s ability does nothing (condition no longer true).`);
      return;
    }
  }
  const chain = chainOf(item.svars, item.ability);
  // Retreat to Coralhelm
  for (const m of item.modes ?? []) {
    const mab = svarAbility(item.svars, m);
    if (mab) for (const e of chainOf(item.svars, mab)) chain.push({ key: e.key === '' ? m : e.key, ab: e.ab });
  }
  const { fizzled } = recheckTargets(ctx, chain);
  // CantFizzle$: Gilded Drake
  if (fizzled && !chain.some((e) => e.ab.params.CantFizzle === 'True')) {
    g.log(`${item.sourceName}'s ability fizzles (no legal targets).`);
    return;
  }
  ctx.targets = ctx.allTargets[''] ?? [];
  // CR 603.5
  if (item.kind === 'triggered' && item.trigger?.params.OptionalDecider && !(yield* triggerOptionalOk(g, ctx, item))) {
    g.log(`${g.pn(item.controller)} chooses not to use ${item.sourceName}'s ability.`);
    return;
  }
  { const k = resolvedKey(g.s.turn, item.sourceId, item.trigger?.raw || item.ability.raw); g.s.abilityUses[k] = (g.s.abilityUses[k] ?? 0) + 1; }
  const had = [...ctx.remembered];
  yield* runLogged(g, ctx, item.ability, g.obj(item.sourceId) ? g.r(item.sourceId) : item.sourceName, item.text || describe(ctx, item.ability), item.kind);
  keepMemory(g, item.sourceId, ctx.remembered.filter((id) => !had.includes(id)), had.filter((id) => !ctx.remembered.includes(id)));
  if (item.trigger?.params.Execute === 'KWFirebend') bent(g, item.controller, 'fire');
  if (item.trigger?.params.Execute === 'GiftAbility') emit(g, { type: 'GiveGift', card: item.sourceId, player: item.controller });
  // Tom Bombadil
  emit(g, { type: 'AbilityResolves', card: item.sourceId, player: item.controller, extra: { kind: item.kind, lastChapter: item.trigger?.params.LastChapter === 'True' } });
  void evalValue;
}

function* triggerOptionalOk(g: G, ctx: ReturnType<typeof ctxFromItem>, item: StackItem): Gen<boolean> {
  const ab = item.ability, p = ab.params;
  if (p.OptionalDecider || p.Optional === 'True') return true;
  if (ab.kind === 'AB' && p.Cost && p.Cost !== '0') return true;
  const spec = item.trigger!.params.OptionalDecider;
  let deciders = spec === 'True' || spec === 'You' ? [item.controller] : resolveDefinedPlayers(ctx, spec);
  if (!deciders.length) deciders = [item.controller];
  const givesAway = (d: PlayerId) => ab.api === 'MoveCounter' && p.CounterType === 'P1P1' && p.Source === 'Self' && p.ValidTgts === undefined
    && resolveDefined(ctx, p.Defined ?? 'Self').objects.some((o) => o.controller !== d);
  const what = (item.text || describe(ctx, ab) || 'use this ability').replace(/[.\s]+$/, '');
  for (const d of deciders) {
    if (g.s.players.find((pl) => pl.id === d)?.status !== 'playing') continue;
    const resp = yield { kind: 'chooseOption', purpose: 'optionalTrigger', player: d, sourceId: item.sourceId, prompt: `${item.sourceName}: ${what}?`, options: [{ id: 'yes', label: 'Yes', ...(givesAway(d) ? { botSkip: true } : {}) }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: false };
    if (!(resp.kind === 'options' && resp.ids[0] === 'yes')) return false;
  }
  return true;
}

function* resolveSpell(g: G, item: StackItem, ctx: ReturnType<typeof ctxFromItem>): Gen<void> {
  const obj = g.obj(item.id);
  if (!obj) return;
  const root = item.ability;
  const c = chars(g, obj);
  const isPermanentSpell = !c.types.some((t) => t === 'instant' || t === 'sorcery');
  // targets re-check (608.2b)
  const chain: { key: string; ab: ScriptAbility }[] = chainOf(item.svars, root);
  for (const m of item.modes) {
    const mab = svarAbility(item.svars, m);
    if (mab) for (const e of chainOf(item.svars, mab)) chain.push({ key: e.key === '' ? m : e.key, ab: e.ab });
  }
  // CR 702.103e
  const bestow = item.alt === 'bestow' || item.alt === 'mutate';
  if (item.targets['__aura'] && !bestow) chain.push({ key: '__aura', ab: auraTargetAbility(auraSpecOf(c)) });
  const { fizzled } = recheckTargets(ctx, chain);
  // CantFizzle$: Gilded Drake
  if (fizzled && !chain.some((e) => e.ab.params.CantFizzle === 'True')) {
    g.log(`${g.r(obj)} fizzles (all targets illegal).`);
    yield* moveObject(g, obj.id, 'graveyard', { cause: 'fizzle', raw: false });
    return;
  }
  if (isPermanentSpell) {
    const aura = item.targets['__aura']?.[0];
    let to = aura ? aura.id : undefined;
    if (bestow && to) {
      const tgt = g.obj(to);
      const ok = !!tgt && tgt.zone === 'battlefield' && chars(g, tgt).types.includes('creature') && (item.alt !== 'mutate' || (!chars(g, tgt).subtypes.includes('Human') && tgt.owner === obj.owner));
      if (!ok) { to = undefined; if (obj.cast) obj.cast = { ...obj.cast, alt: undefined }; }
      // CR 702.140
      else if (item.alt === 'mutate' && tgt) {
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: item.controller, prompt: `Mutate: put ${g.nameOf(obj)} over or under ${g.nameOf(tgt)}?`, sourceId: obj.id, options: [{ id: 'over', label: 'Over (on top)' }, { id: 'under', label: 'Under' }], min: 1, max: 1, cancellable: false };
        yield* mutateOnto(g, obj, tgt, !(resp.kind === 'options' && resp.ids[0] === 'under'));
        return;
      }
    }
    // Opal Palace, Biophagus
    const etbc: Record<string, number> = {};
    for (const [k, v] of Object.entries(obj.special ?? {})) if (k.startsWith('etbc_') && typeof v === 'number') etbc[k.slice(5)] = v;
    const entered = yield* moveObject(g, obj.id, 'battlefield', { controller: item.controller, attachTo: to, cast: obj.cast, ...(Object.keys(etbc).length ? { counters: etbc } : {}) });
    if (entered) {
      g.log(`${g.r(entered)} enters the battlefield.`);
      // Arena of Glory
      if (typeof obj.special?.manaKw === 'string') addEffect(g, { controller: entered.controller, source: entered.id, duration: obj.special.manaKwEot ? 'eot' : 'forever', objs: [entered.id], mods: { addKeywords: obj.special.manaKw.split(' & ') } });
      // CR 709.5e
      { const d = g.def(entered); if (d && d.faces.length === 2 && d.faces.every((f) => f.types.subtypes.includes('Room'))) { (entered.special ??= {}).doors = String(entered.faceIndex); emit(g, { type: 'UnlockDoor', card: entered.id, player: item.controller, extra: { door: entered.faceIndex } }); } }
      // CR 702.62a
      if (entered.cast?.alt === 'suspend' && chars(g, entered).types.includes('creature')) addEffect(g, { controller: entered.controller, source: entered.id, duration: 'forever', objs: [entered.id], mods: { addKeywords: ['Haste'] }, untilPlayer: entered.controller });
      // Sneak
      if (entered.cast?.alt === 'sneak' && g.s.combat && chars(g, entered).types.includes('creature')) {
        entered.tapped = true;
        yield* enterAttacking(g, entered, { prefer: item.scratch?.returnedAttack as TargetRef | undefined });
      }
      noteUnautomatedKeywords(g, entered);
      if (to) {
        const t = g.obj(to);
        if (t) attachTo(g, entered, t);
      }
    }
    return;
  }
  ctx.targets = ctx.allTargets[''] ?? [];
  // CR 702.131b
  if (hasKeyword(c, 'Ascend') && !g.player(item.controller).cityBlessing && g.battlefieldOf(item.controller).length >= 10) {
    g.player(item.controller).cityBlessing = true;
    g.log(`${g.pn(item.controller)} gets the city's blessing.`);
  }
  // CR 702.174
  const giftTo = item.paid?.promised;
  if (giftTo && typeof giftTo === 'string' && item.svars.GiftAbility && g.player(giftTo)?.status === 'playing') {
    const gab = svarAbility(item.svars, 'GiftAbility');
    if (gab) { yield* runChain(ctx, gab, 'GiftAbility', []); emit(g, { type: 'GiveGift', card: item.sourceId, player: item.controller }); }
  }
  yield* runLogged(g, ctx, root, g.r(obj), describe(ctx, root), 'spell');
  // CR 702.47
  const spl = item.scratch?.splices as string[] | undefined;
  if (spl?.length) {
    const baseSvars = ctx.svars, baseTargets = ctx.allTargets;
    for (let i = 0; i < spl.length; i++) {
      const [cid0, fi] = spl[i].split('#');
      const sf = g.db.byId.get(cid0)?.faces[Number(fi ?? 0)];
      if (!sf) continue;
      const pre = `__splice${i}:`;
      const own: Record<string, TargetRef[]> = {};
      for (const [k, v] of Object.entries(baseTargets)) if (k.startsWith(pre)) own[k.slice(pre.length)] = v;
      ctx.svars = sf.svars; ctx.allTargets = own; ctx.targets = own[''] ?? [];
      const sroot = sf.abilities.find((a) => a.kind === 'SP');
      if (sroot) yield* runLogged(g, ctx, sroot, g.r(obj), describe(ctx, sroot), 'spell');
    }
    ctx.svars = baseSvars; ctx.allTargets = baseTargets;
  }
  // CR 702.113
  if (item.alt === 'awaken') {
    const k = c.keywords.find((x) => keywordName(x) === 'Awaken');
    const n = k ? parseInt(keywordArg(k).split(':')[0], 10) || 0 : 0;
    const lands = g.battlefieldOf(item.controller).filter((o) => chars(g, o).types.includes('land'));
    const pick = lands.length ? (yield* chooseCards(ctx, item.controller, lands, 1, 1, `Awaken ${n}: choose a land you control`, 'other', undefined, false, { does: `turn into a 0/0 creature with ${n} +1/+1 counter${n === 1 ? '' : 's'}` }))[0] : undefined;
    if (pick) {
      const sub = ctxFor(g, { controller: item.controller, source: obj, sourceName: g.nameOf(obj), svars: {}, remembered: [pick.id] });
      const anim = parseInlineScript('DB$ Animate | Defined$ Remembered | Power$ 0 | Toughness$ 0 | Types$ Creature,Elemental | Keywords$ Haste | Duration$ Permanent', 'DB');
      if (anim) yield* runChain(sub, anim, 'Awaken', []);
      yield* putCountersOn(sub, { kind: 'object', id: pick.id }, 'P1P1', n);
      g.log(`${g.r(pick)} awakens with ${n} +1/+1 counter${n === 1 ? '' : 's'}.`);
    }
  }
  const still = g.obj(obj.id);
  if (still && still.zone === 'stack') {
    if (!item.isCopy && hasKeyword(c, 'Epic')) {
      // CR 702.50
      const pl = g.player(item.controller);
      (pl.epic ??= []).push({ card: structuredClone(still), name: g.nameOf(still) });
      g.log(`${g.pn(item.controller)} can't cast spells for the rest of the game (${g.nameOf(still)} is epic).`);
    }
    if (item.isCopy) {
      yield* moveObject(g, still.id, 'graveyard', { raw: true });
    } else if (item.alt === 'buyback') {
      yield* moveObject(g, still.id, 'hand', {});
    } else if (item.castFrom === 'hand' && !item.exileAfter && hasKeyword(c, 'Rebound')) {
      // CR 702.88
      const ex = yield* moveObject(g, still.id, 'exile', {});
      if (ex) {
        g.log(`${g.r(ex)} is exiled (rebound).`);
        g.s.delayed.push({
          id: ++g.s.nextMisc, controller: item.controller, source: ex.id, sourceName: g.nameOf(ex), mode: 'Phase', params: { Phase: 'Upkeep', ValidPlayer: 'You', TriggerDescription: 'Rebound: you may cast it from exile without paying its mana cost.' },
          execute: { kind: 'DB', api: 'Play', params: { Defined: 'DelayTriggerRemembered', WithoutManaCost: 'True', Optional: 'True' }, raw: '' }, svars: {}, remembered: [ex.id], oneShot: true, turn: g.s.turn,
        });
      }
    } else if (hasKeyword(c, 'Paradigm')) {
      // CR 702.188
      const ex = yield* moveObject(g, still.id, 'exile', {});
      if (ex) {
        const pl = g.player(item.controller) as { paradigmNames?: string[] };
        const name = g.nameOf(ex);
        const names = (pl.paradigmNames ??= []);
        if (!names.includes(name)) { names.push(name); (ex.special ??= {}).paradigm = item.controller; }
        g.log(`${g.r(ex)} is exiled (paradigm).`);
        g.touch();
      }
    } else if (item.alt === 'flashback' || item.alt === 'disturb' || item.alt === 'harmonize' || item.alt === 'jumpstart' || item.alt === 'aftermath' || item.alt === 'beammeup' || item.exileAfter) {
      yield* moveObject(g, still.id, 'exile', {});
    } else if (hasKeyword(c, 'Cipher') && g.battlefieldOf(item.controller).some((o) => chars(g, o).types.includes('creature')) && (yield* cipherEncode(g, still, item.controller))) {
      // CR 702.99
    } else if (item.faceIndex === 1 && g.def(still)?.layout === 'adventure') {
      const moved = yield* moveObject(g, still.id, 'exile', {});
      if (moved) moved.onAdventure = true;
    } else if (item.faceIndex === 1 && g.def(still)?.layout === 'omen') {
      // CR 720.3d
      const moved = yield* moveObject(g, still.id, 'library', {});
      if (moved) { shuffleLibrary(g, moved.owner); g.log(`${g.pn(moved.owner)} shuffles the Omen back into their library.`); }
    } else {
      yield* moveObject(g, still.id, 'graveyard', {});
    }
  }
}

/** CR 702.99 */
function* cipherEncode(g: G, card: GameObject, player: string): Gen<boolean> {
  const cands = g.battlefieldOf(player).filter((o) => chars(g, o).types.includes('creature'));
  const resp = yield { kind: 'chooseCards', player, prompt: `Cipher: encode ${g.nameOf(card)} on a creature you control? (choose none to skip)`, pick: { does: `encode ${g.nameOf(card)} on` }, sourceId: card.id, from: cands.map((o) => o.id), min: 0, max: 1, cancellable: false };
  const pick = resp.kind === 'cards' ? resp.cards[0] : undefined;
  const host = pick ? g.obj(pick) : undefined;
  if (!host) return false;
  const ex = yield* moveObject(g, card.id, 'exile', {});
  if (!ex) return false;
  (ex.special ??= {}).encodedOn = host.id;
  const trig = parseInlineScript('Mode$ DamageDone | ValidSource$ Card.Self | ValidTarget$ Player | CombatDamage$ True | Execute$ CipherCast | TriggerZones$ Battlefield | TriggerDescription$ Cipher: you may cast a copy of the encoded card without paying its mana cost.', 'T');
  if (trig) addEffect(g, { controller: player, source: host.id, duration: 'forever', objs: [host.id], mods: { addScripts: [{ kind: 'T', ab: trig, svars: { CipherCast: 'DB$ Play | Defined$ Encoded | WithoutManaCost$ True | CopyCard$ True | Optional$ True' } }] } });
  g.log(`${g.r(ex)} is encoded on ${g.r(host)}.`);
  return true;
}

function auraSpecOf(c: ReturnType<typeof chars>): string {
  for (const k of c.keywords) if (k.startsWith('Enchant')) return k.split(':')[1] || 'Permanent';
  return 'Permanent';
}

const DECKBUILDING_KEYWORDS = /^(Partner|Friends forever|Doctor's companion|Choose a Background|Background|Companion|Commander|CARDNAME can be your commander|Hexproof from)/i;

function noteUnautomatedKeywords(g: G, o: GameObject): void {
  const d = g.def(o);
  if (!d || o.isToken) return;
  const kws = cardSupport(d).unsupported.filter((u) => u.startsWith('keyword:')).map((u) => u.slice(8)).filter((k) => !DECKBUILDING_KEYWORDS.test(k));
  if (kws.length) g.log(`${g.r(o)} has ${kws.join(', ')}, which isn't automated: use the table tools if it matters.`, { kind: 'system' });
}

/** Epic */
export function epicTriggers(g: G): void {
  const ap = g.s.activePlayer;
  for (const e of g.player(ap).epic ?? []) {
    const face = g.def(e.card)?.faces[0];
    const sp = face?.abilities.find((a) => a.kind === 'SP');
    if (!face || !sp) continue;
    queueSyntheticTrigger(g, { ...e.card, controller: ap }, sp, face.svars, { type: 'Phase', player: ap } as never, `${e.name} (epic): copy it.`);
  }
}

/** Paradigm */
export function paradigmTriggers(g: G): void {
  const ap = g.s.activePlayer;
  for (const p of g.s.seatOrder) for (const id of g.s.lists[p].exile) {
    const o = g.obj(id);
    if (!o || o.special?.paradigm !== ap) continue;
    const trigger = parseInlineScript('Mode$ Phase | Phase$ Main1 | TriggerZones$ Exile | Execute$ ParadigmCast | TriggerDescription$ Paradigm: you may cast a copy of it from exile without paying its mana cost.', 'T');
    const ability = parseInlineScript('DB$ Play | Defined$ Self | CopyCard$ True | WithoutManaCost$ True | Optional$ True | ValidSA$ Spell', 'DB');
    if (!trigger || !ability) continue;
    g.s.pending.push({ id: ++g.s.nextMisc, source: o.id, controller: ap, ability, trigger, svars: {}, event: { type: 'Phase', player: ap } as never, desc: 'Paradigm: you may cast a copy of it from exile without paying its mana cost.' });
  }
}
