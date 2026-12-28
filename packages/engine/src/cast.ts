import { addEffect } from './effectsUtil.js';
import { manaKindsOf, spendKinds, tagMana } from './manaKinds.js';
import { effectAbilityActions, performEffectAbility } from './effectAbilities.js';
import { turnedFaceUp } from './replacements/turnFaceUp.js';
// Legal action generation, mana sources/payment, casting (601.2), activation (602.2), land plays (305).
import { extraLandPlays } from './statics/continuous.js';
import { FORMATS, validManaPick, type CommanderState, type ManaPick, type PlayerId, type ObjectId, type ScriptAbility, type LegalAction, type ManaSymbol, type ManaPool, type TargetRef, type Color, type CardFace, type DecisionResponse } from '@commandery/shared';
import { restoreSnapshot, type G } from './core.js';
import type { GameObject, StackItem } from './state.js';
import type { Ctx } from './registry.js';
import type { Gen } from './util.js';
import { chars, hasKeyword, keywordArgs, isCreature, parseInlineScript, type Chars } from './characteristics.js';
import { pickType } from './chosenType.js';
import { parseManaCost, resolveX, xColor, addGeneric, slotsToText, emptyPool, MANA_SYMBOLS, type CostSlot } from './mana.js';
import { cantPayLife, parseCosts, canPayParts, payParts, isSummoningSick, type ParsedCosts } from './costs.js';
import { solveCost, type SolverSource } from './manaSolver.js';
import { getStatic, getEffect, getKeyword, keywordName, keywordArg } from './registry.js';
import { castSpecial } from './effects/play.js';
import { preparedCard } from './prepared.js';
import { ctxFor, runChain, describe } from './resolve.js';
import { auraTargetAbility, collectNeeds, chooseTargetsFor, announceTargets } from './targeting.js';
import type { CostStrike } from './statics/costs.js';
import { moveObject, tapObject, payLife, loseLife, addCounters, newObject } from './ops.js';
import { FLASH_IF_READ } from './statics/misc.js';
import { filterCtxFor, matchesFilter, withRemembered } from './filters.js';
import { emit } from './events.js';
import { staticAmount, queryStatic, activeStatics } from './statics.js';
import { staticFc } from './statics/common.js';
import type { StaticCtx } from './registry.js';
import { evalNum, counterKey } from './values.js';
import { svarAbility } from './abilities.js';
import { conditionOk, ctxForSource } from './values.js';
import { cleanText } from './sanitize.js';
import type { PickAsk } from './pickAsk.js';
import { canRollPlanarDie, planarDieCost, rollPlanarDie } from './variant.js';
import { copySpellOnStack } from './effects/copySpell.js';

// ---------------------------------------------------------------------------------------------------------------
// Activated abilities
// ---------------------------------------------------------------------------------------------------------------
export function activatedAbilities(c: Chars): ScriptAbility[] {
  return c.abilities.filter((a) => a.kind === 'AB');
}
export function isManaAbility(ab: ScriptAbility): boolean {
  // 605.1a: no target, could add mana, not a loyalty ability. (Forge: api Mana without targets)
  return (ab.api === 'Mana' || ab.api === 'ManaReflected') && ab.params.ValidTgts === undefined && !ab.params.Planeswalker;
}

export interface ManaSource {
  obj: GameObject;
  abIdx: number;
  ab: ScriptAbility;
  options: ManaSymbol[][];
  costText: string;
  rank: number;
  /** "filter" sources (Signet: {1},{T}: Add {R}{G}; filter lands): the mana that must be paid to activate */
  inputs?: CostSlot[];
  /**
   * Storage-counter mana ("{T}, Remove X storage counters: Add X mana", Crucible of the Spirit Dragon): one source per counter, each
   * worth one mana. All units of one ability that are used are paid together as a single activation with X = number used.
   */
  unit?: { key: string; max: number };
  /** "N mana in any combination of colors" (Manamorphose-like sources): the Pay box may answer with a colour split */
  pick?: ManaPick;
}

/** Mana abilities a player can activate right now by paying only simple costs (tap, sac self, life). */
/** Restricted mana ("spend this mana only to cast a creature spell of the chosen type") may pay for `spell`. */
function restrictionAllows(g: G, src: GameObject, svars: Record<string, string>, restrict: string, spell: GameObject): boolean {
  const fc = filterCtxFor(g, src.controller, src, svars);
  for (const part of restrict.split(',').map((x) => x.trim()).filter(Boolean)) {
    // the spell is checked before it is on the stack: "Spell.Creature+ChosenType" -> "Card.Creature+ChosenType"
    const spec = /^Spell\b/.test(part) ? 'Card' + part.slice(5) : part;
    if (!/^(Card|Creature|Instant|Sorcery|Artifact|Enchantment|Planeswalker|Permanent|Legendary|Historic)\b/.test(spec)) continue;
    try { if (matchesFilter(fc, spec, spell)) return true; } catch { /* unknown property: not allowed */ }
  }
  return false;
}

/** The spell's own "spend only mana from ..." restriction (the card is still in hand, so its statics are looked up directly). */
function mayNotSpend(g: G, spell: GameObject, source: GameObject): boolean {
  return activeStatics(g, 'ManaRestriction', spell).some((sc) => getStatic('ManaRestriction')?.applies?.(sc, spell, { source }));
}

export function manaSources(g: G, player: PlayerId, exclude?: Set<ObjectId>, spell?: GameObject): ManaSource[] {
  const out: ManaSource[] = [];
  for (const o of g.battlefieldOf(player)) {
    if (o.phasedOut || exclude?.has(o.id)) continue;
    const c = chars(g, o);
    const abs = activatedAbilities(c);
    for (let i = 0; i < abs.length; i++) {
      const ab = abs[i];
      if (!isManaAbility(ab) || !activationAllowed(g, player, o, c, ab, i)) continue;
      const pc = parseCosts(ab.params.Cost);
      if (pc.unsupported.length || pc.hasX) continue;
      // Filter sources (Signet `{1},{T}: Add {R}{G}`, filter lands `{W/U},{T}: Add {W}{W}, {W}{U} or {U}{U}`) pay a mana cost to activate: the solver
      // sequences that. Their output must be a fixed/choice amount (a variable output such as Cabal Coffers is left for manual activation).
      const isFilter = pc.slots.length > 0;
      if (isFilter && ab.params.Amount !== undefined && !/^\d+$/.test(ab.params.Amount.trim())) continue;
      if (pc.parts.some((p) => p.t !== 'life' && !(p.t === 'sac' && p.filter === 'CARDNAME') && !(p.t === 'subCounter'))) continue;
      // "{T}, Remove X storage counters: Add X mana" (Crucible of the Spirit Dragon, Mercadian Bazaar, Mage-Ring Network): offered as one
      // unit per counter so auto pay can pick X and the colours; other X costs are left for manual activation
      const xParts = pc.parts.filter((p) => p.n === 'X');
      if (xParts.length) {
        const st = storageUnits(g, player, o, c, ab, i, pc, spell);
        if (st) out.push(...st);
        continue;
      }
      if (!canPayParts(g, player, o, pc)) continue;
      if (spell && mayNotSpend(g, spell, o)) continue;
      const h = getEffect(ab.api);
      if (!h?.manaOptions) continue;
      const ctx = ctxForSource(g, o, c.svars);
      ctx.controller = player;
      let options: ManaSymbol[][] | null = null;
      try {
        options = h.manaOptions(ctx, ab);
      } catch {
        options = null;
      }
      if (!options || options.length === 0) continue;
      // a source whose mana is turned into another type (Infernal Darkness) offers that type to auto pay
      if (pc.tap) {
        const to = produceManaRules(g, player, o, options[0].length).find((r) => (r.type && r.type !== 'Any') || (r.only && r.only !== 'Any'));
        if (to) options = [...new Map(options.map((opt) => (to.only ? [to.only as ManaSymbol] : opt.map(() => to.type as ManaSymbol))).map((opt) => [opt.join(''), opt])).values()];
      }
      // Restricted mana ("spend this mana only to cast Dragon spells") isn't tracked through the pool, so it is never
      // used automatically; the player can still activate it at priority and spend it knowingly.
      // When paying for a spell the restriction allows (Pillar of Origins, Cavern of Souls), it is used first.
      const restricted = !!ab.params.RestrictValid;
      if (restricted && !(spell && restrictionAllows(g, o, c.svars, ab.params.RestrictValid!, spell))) continue;
      let pick: ManaPick | null = null;
      try { pick = options.length > 1 ? h.manaPick?.(ctx, ab) ?? null : null; } catch { pick = null; }
      const colors = new Set(options.flat());
      let rank = colors.size * 10 + (isCreature(c) ? 5 : 0) + (pc.parts.length ? 20 : 0) + (o.commanderKey ? 3 : 0) - (restricted ? 100 : 0);
      if (pc.parts.some((p) => p.t === 'sac')) rank += 50;
      if (isFilter) rank += 200; // only when a plain source cannot do the job
      const slotText = isFilter ? slotsToText(pc.slots) : '';
      out.push({
        obj: o, abIdx: i, ab, options, rank, inputs: isFilter ? pc.slots : undefined, ...(pick && !pick.oneColor && pick.amount > 1 ? { pick } : {}),
        costText: [slotText, pc.tap ? '{T}' : '', ...pc.parts.map((p) => p.raw)].filter(Boolean).join(', '),
      });
    }
  }
  return out;
}

/** Max storage units offered per ability (keeps the solver's search small). */
const MAX_STORAGE_UNITS = 20;

/**
 * Units for a "{T}, Remove X <type> counters: Add X mana" ability: exactly one X part (removing counters from itself), no mana cost,
 * Amount$ X and nothing else in the chain. Restricted mana (Crucible: Dragons only) is only offered when `spell` may use it.
 */
function storageUnits(g: G, player: PlayerId, o: GameObject, c: Chars, ab: ScriptAbility, abIdx: number, pc: ReturnType<typeof parseCosts>, spell?: GameObject): ManaSource[] | null {
  const xParts = pc.parts.filter((p) => p.n === 'X');
  if (xParts.length !== 1 || xParts[0].t !== 'subCounter' || pc.hasX || pc.slots.length) return null;
  if (pc.parts.some((p) => p !== xParts[0])) return null;
  if ((ab.params.Amount ?? '').trim() !== 'X' || ab.params.SubAbility) return null;
  const max = Math.min(MAX_STORAGE_UNITS, o.counters[counterKey(xParts[0].counter ?? '')] ?? 0);
  if (max <= 0) return null;
  if (!canPayParts(g, player, o, pc, 1)) return null;
  const restricted = !!ab.params.RestrictValid;
  if (restricted && !(spell && restrictionAllows(g, o, c.svars, ab.params.RestrictValid!, spell))) return null;
  const h = getEffect(ab.api);
  if (!h?.manaOptions) return null;
  const ctx = ctxForSource(g, o, c.svars);
  ctx.controller = player;
  ctx.x = 1;
  let options: ManaSymbol[][] | null = null;
  try { options = h.manaOptions(ctx, ab); } catch { options = null; }
  if (!options || !options.length || options.some((op) => op.length !== 1)) return null;
  // restricted mana is spent first (it is only good for this kind of spell); otherwise counters are saved for last
  const rank = options.length * 10 + (restricted ? -100 : 150);
  const costText = ['{T}', `Remove storage: ${max} left`].join(', ');
  const key = `${o.id}:${abIdx}`;
  return Array.from({ length: max }, () => ({ obj: o, abIdx, ab, options, rank, costText, unit: { key, max } }));
}

export function solverSources(srcs: ManaSource[]): SolverSource[] {
  // abilities that tap the same object are mutually exclusive (one object can only be tapped once); storage units of the same
  // ability share the tap (they become one activation)
  return srcs.map((s) => ({ options: s.options, rank: s.rank, group: parseCosts(s.ab.params.Cost).tap ? s.obj.id : undefined, share: s.unit?.key, inputs: s.inputs }));
}

export function lifeAllowsPhyrexian(g: G, player: PlayerId): number {
  if (cantPayLife(g, player)) return 0;
  return Math.max(0, Math.floor((g.player(player).life - 1) / 2));
}

/** Total slots after applying X and cost changes (see computeCost). */
export function canAffordSlots(g: G, player: PlayerId, slots: CostSlot[], exclude?: Set<ObjectId>, spell?: GameObject): boolean {
  if (slots.length === 0) return true;
  const srcs = manaSources(g, player, exclude, spell);
  const p = g.player(player);
  return solveCost(slots, p.mana, solverSources(srcs), { life: p.life, allowLife: !cantPayLife(g, player) }) !== null;
}

// ---------------------------------------------------------------------------------------------------------------
// Mana payment
// ---------------------------------------------------------------------------------------------------------------
export interface PaymentAux {
  slots: CostSlot[];
  sources: ManaSource[];
  phyCount: number;
}

/** Activate a mana ability: pay its (simple) costs and add mana to the pool. */
export function* activateManaAbility(g: G, player: PlayerId, obj: GameObject, abIdx: number, optionIdx: number, feed?: ManaSymbol[], x = 0, exact?: ManaSymbol[]): Gen<boolean> {
  const kinds = manaKindsOf(g, obj);
  const before = { ...g.player(player).mana };
  const ok = yield* activateManaAbilityInner(g, player, obj, abIdx, optionIdx, feed, x, exact);
  if (ok && kinds.length) tagMana(g, player, kinds, before);
  return ok;
}

function* activateManaAbilityInner(g: G, player: PlayerId, obj: GameObject, abIdx: number, optionIdx: number, feed?: ManaSymbol[], x = 0, exact?: ManaSymbol[]): Gen<boolean> {
  const c = chars(g, obj);
  const ab = activatedAbilities(c)[abIdx];
  if (!ab) return false;
  const pc = parseCosts(ab.params.Cost);
  if (!canPayParts(g, player, obj, pc)) return false;
  if (feed && feed.length) {
    // filter source: the activation cost (mana) is paid from exactly these pool symbols
    const pool = g.player(player).mana;
    const need = emptyPool();
    for (const sy of feed) need[sy]++;
    for (const sy of MANA_SYMBOLS) if (pool[sy] < need[sy]) return false;
    for (const sy of MANA_SYMBOLS) pool[sy] -= need[sy];
  }
  const ctx = ctxForSource(g, obj, c.svars);
  ctx.controller = player;
  ctx.manaChoice = optionIdx;
  ctx.x = x;
  if (exact) ctx.manaExact = exact;
  const scratch: Record<string, unknown> = {};
  const ok = yield* payParts(g, player, obj, pc, x, ctx, scratch, false);
  if (!ok) return false;
  // "mana of any type the sacrificed land could produce" (Squandered Resources)
  ctx.scratch = scratch;
  const before = { ...g.player(player).mana };
  yield* runChain(ctx, ab);
  // what this activation produced (Mana Reflection / Zendikar Resurgent: "add one mana of any type that land produced")
  // "if you tap a permanent for mana" (106.12): only abilities with {T} in their cost, not Ashnod's Altar
  const tappedForMana = /(^|\s)T(\s|$)/.test(ab.params.Cost ?? '');
  // "activate only once each turn" counts however the ability was used (auto pay, the Pay box, a direct tap)
  if (ab.params.ActivationLimit || ab.params.Forecast === 'True') g.s.abilityUses[`act:${obj.id}:${abIdx}@${g.s.turn}`] = (g.s.abilityUses[`act:${obj.id}:${abIdx}@${g.s.turn}`] ?? 0) + 1;
  if (ab.params.GameActivationLimit) g.s.abilityUses[`game:${obj.id}:${abIdx}`] = (g.s.abilityUses[`game:${obj.id}:${abIdx}`] ?? 0) + 1;
  if (tappedForMana) yield* applyProduceManaReplacements(g, player, obj, before);
  const after = g.player(player).mana;
  const produced: ManaSymbol[] = [];
  for (const sy of MANA_SYMBOLS) for (let k = before[sy]; k < after[sy]; k++) produced.push(sy);
  // "each player who tapped a land for mana this turn" (Desolation)
  if (tappedForMana && chars(g, obj).types.includes('land')) (g.s.turnInfo.tally ??= {})[`tapland:${player}`] = 1;
  if (tappedForMana) emit(g, { type: 'TapsForMana', card: obj.id, player, extra: { ability: abIdx, produced } });
  yield* resolveManaTriggers(g);
  return true;
}

/**
 * The `R:Event$ ProduceMana` replacements that apply when `source` is tapped for `total` mana: ReplaceAmount$ N multiplies
 * (Mana Reflection, Nyxbloom Ancient), ReplaceType$ changes what each unit is (Infernal Darkness, Reality Twist),
 * ReplaceColor$ changes only the coloured units, or only those of ReplaceOnly$ (False Dawn, Quarum Trench Gnomes), and
 * ReplaceMana$ replaces the lot with one mana (Contamination, Damping Sphere).
 */
function produceManaRules(g: G, player: PlayerId, source: GameObject, total: number): { times?: number; type?: ManaSymbol | 'Any'; only?: ManaSymbol | 'Any'; color?: ManaSymbol; from?: ManaSymbol }[] {
  const out: ReturnType<typeof produceManaRules> = [];
  const sym = (s: string): ManaSymbol | 'Any' => (s === 'Any' ? 'Any' : (({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', colorless: 'C' } as Record<string, ManaSymbol>)[s.toLowerCase()] ?? (s as ManaSymbol)));
  // the lines on permanents, then those an effect left behind (False Dawn, Hall of Gemstone, Quarum Trench Gnomes)
  const lines: { o: GameObject; r: ScriptAbility; svars: Record<string, string>; controller: PlayerId; remembered?: string[] }[] = [];
  for (const o of g.inZone('battlefield')) {
    if (o.phasedOut) continue;
    const c = chars(g, o);
    for (const r of c.replacements) lines.push({ o, r, svars: c.svars, controller: o.controller });
  }
  for (const e of g.s.effects) {
    if (!e.repl) continue;
    const o = (e.source ? g.s.objects[e.source] ?? g.s.lki[e.source]?.obj : undefined) ?? source;
    lines.push({ o, r: e.repl.line, svars: e.repl.svars, controller: e.controller, remembered: e.repl.remembered });
  }
  for (const { o, r, svars, controller, remembered } of lines) {
      if (r.api !== 'ProduceMana') continue;
      const p = r.params;
      const fc = filterCtxFor(g, controller, o, svars);
      if (remembered) fc.remembered = remembered;
      if (p.ValidActivator && !matchesFilter(fc, p.ValidActivator, player)) continue;
      if (p.ValidCard && !matchesFilter(fc, p.ValidCard, source)) continue;
      const m = /^(GE|LE|EQ)(\d+)$/.exec(p.ManaAmount ?? '');
      if (m && !(m[1] === 'GE' ? total >= +m[2] : m[1] === 'LE' ? total <= +m[2] : total === +m[2])) continue;
      // "spells and abilities you control that would add colored mana" (False Dawn)
      if (p.ValidSA === 'SpellAbility.YouCtrl' && player !== controller) continue;
      const rw = svars[p.ReplaceWith ?? ''] ?? '';
      const amt = /ReplaceAmount\$\s*(\d+)/.exec(rw);
      const type = /ReplaceType\$\s*(\w+)/.exec(rw);
      const only = /ReplaceMana\$\s*(\w+)/.exec(rw);
      const colour = /ReplaceColor\$\s*(\w+)/.exec(rw)?.[1];
      const lost = /ReplaceOnly\$\s*(\w+)/.exec(rw)?.[1];
      const to = colour === 'Chosen' ? o.chosen.color : colour;
      if (amt) out.push({ times: parseInt(amt[1], 10) });
      else if (to) out.push({ color: sym(to) as ManaSymbol, ...(lost ? { from: sym(lost) as ManaSymbol } : {}) });
      else if (type) out.push({ type: sym(type[1]) });
      else if (only) out.push({ only: sym(only[1]) });
  }
  return out;
}

function* applyProduceManaReplacements(g: G, player: PlayerId, source: GameObject, before: ManaPool): Gen<void> {
  const pool = g.player(player).mana;
  const delta = () => MANA_SYMBOLS.map((sy) => [sy, pool[sy] - before[sy]] as const).filter(([, n]) => n > 0);
  const total = () => delta().reduce((a, [, n]) => a + n, 0);
  if (!total()) return;
  const rules = produceManaRules(g, player, source, total());
  for (const rule of rules) {
    if (rule.times) for (const [sy, n] of delta()) pool[sy] += n * (rule.times - 1);
    else if (rule.color) {
      for (const [sy, n] of delta()) if (rule.from ? sy === rule.from : sy !== 'C') { pool[sy] -= n; pool[rule.color] += n; }
    } else {
      let to = rule.type ?? rule.only!;
      if (to === 'Any') {
        const names = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
        const resp = yield { kind: 'chooseOption', purpose: 'other', player, sourceId: source.id, prompt: `${g.nameOf(source)}: choose the color of mana`, options: Object.entries(names).map(([id, label]) => ({ id, label })), min: 1, max: 1, cancellable: false };
        to = (resp.kind === 'options' && resp.ids[0] in names ? resp.ids[0] : 'W') as ManaSymbol;
      }
      const units = rule.only ? 1 : total();
      for (const [sy, n] of delta()) pool[sy] -= n;
      pool[to as ManaSymbol] += units;
    }
    g.touch();
  }
}

/** Mana triggers (TapsForMana whose effect is Mana) resolve immediately (605.5a / 603.8). */
export function* resolveManaTriggers(g: G): Gen<void> {
  const keep: typeof g.s.pending = [];
  const now: typeof g.s.pending = [];
  for (const t of g.s.pending) {
    if ((t.trigger.api === 'TapsForMana' || t.trigger.api === 'ManaAdded') && (t.ability.api === 'Mana' || t.ability.api === 'ManaReflected')) now.push(t);
    else keep.push(t);
  }
  g.s.pending = keep;
  for (const t of now) {
    const src = g.obj(t.source);
    const ctx = ctxFor(g, { controller: t.controller, source: src, svars: t.svars, event: t.event, trigger: t.trigger });
    yield* runChain(ctx, t.ability);
  }
}

/** Compute total mana cost (X, commander tax, increases/reductions). */
export function costModifiers(g: G, player: PlayerId, obj: GameObject, targets?: string[], alt?: string): number {
  const raise = staticAmount(g, 'RaiseCost', obj, { player, targets, alt });
  const reduce = staticAmount(g, 'ReduceCost', obj, { player, targets, alt });
  return raise - reduce;
}

/** XMax$ ("X can't be greater than the life you've gained this turn"); an expression the engine can't read leaves the cap alone. */
function capX(g: G, player: PlayerId, source: GameObject, svars: Record<string, string>, expr: string | undefined, max: number): number {
  if (expr === undefined) return max;
  try { return Math.max(0, Math.min(max, evalNum(ctxFor(g, { controller: player, source, svars }), expr))); } catch { return max; }
}

/** Takes coloured reductions off the cost. Run after increases, so a raised cost can absorb them (601.2f). */
function strikeColors(g: G, player: PlayerId, obj: GameObject, slots: CostSlot[], targets?: string[], alt?: string): CostSlot[] {
  const strike: CostStrike[] = [];
  staticAmount(g, 'ReduceCost', obj, { player, targets, alt, strike });
  let out = slots;
  for (const { sym, keepGeneric } of strike) {
    if (/^\d+$/.test(sym)) { out = addGeneric(out, -Number(sym)); continue; }
    const i = out.findIndex((sl) => sl.t === 'color' && sl.c === sym);
    if (i >= 0) out = [...out.slice(0, i), ...out.slice(i + 1)];
    else if (!keepGeneric) out = addGeneric(out, -1);
  }
  return out;
}

const MANA_TEXT = /^[WUBRGCXP/\d ]+$/;
/** Coloured cost increases that apply to this spell (RaiseCost$ with a mana string: Jade Leech, Sapphire Leech). */
export function coloredRaises(g: G, player: PlayerId, obj: GameObject, targets?: string[], alt?: string): string[] {
  const collect: string[] = [];
  staticAmount(g, 'RaiseCost', obj, { player, targets, alt, collect });
  return collect.filter((c) => MANA_TEXT.test(c));
}

/** The non-mana additional costs of casting a spell: its own SP$ Cost$, plus RaiseCost statics ("sacrifice a creature", "3 life"). */
export function addedCostParts(g: G, player: PlayerId, obj: GameObject, face: CardFace | Chars, targets?: string[], alt?: string): ParsedCosts | null {
  const collect: string[] = [];
  staticAmount(g, 'RaiseCost', obj, { player, targets, alt, collect });
  let out = spellAdditionalParts(face);
  for (const text of collect) {
    if (MANA_TEXT.test(text)) continue;
    const pc = parseCosts(text);
    if (pc.unsupported.length || pc.slots.length || pc.tap || pc.untap) continue;
    out = out ? { ...out, parts: [...out.parts, ...pc.parts] } : { ...pc, manaText: '', hasX: false };
  }
  return out;
}

export function commanderTax(g: G, player: PlayerId, obj: GameObject): number {
  if (!inCommandZone(obj)) return 0;
  const p = g.player(player);
  return 2 * (obj.commanderKey ? p.cmdrCasts[obj.commanderKey] ?? 0 : p.signatures?.[obj.signatureKey!]?.casts ?? 0);
}

/** A commander or a signature spell that waits in the command zone. */
const inCommandZone = (obj: GameObject): boolean => (!!obj.commanderKey || !!obj.signatureKey) && obj.zone === 'command';

/** Oathbreaker 906.4a: a signature spell can be cast only while its Oathbreaker is on the battlefield under its owner's control. */
export function signatureWaits(g: G, player: PlayerId, obj: GameObject): boolean {
  if (!obj.signatureKey) return false;
  const of = g.player(obj.owner).signatures?.[obj.signatureKey]?.of;
  return obj.owner !== player || !g.battlefieldOf(player).some((o) => o.commanderKey === of && !o.phasedOut);
}

/** Formats where only the first commander a player casts from the command zone can be cast from there: is `obj` the other one? */
export function commanderLocked(g: G, player: PlayerId, obj: GameObject): boolean {
  if (!FORMATS[g.s.format].oneCommanderFromZone || !obj.commanderKey || obj.zone !== 'command') return false;
  return Object.entries(g.player(player).cmdrCasts).some(([key, n]) => n > 0 && key !== obj.commanderKey);
}

/**
 * What casting this commander from the command zone costs now, and (`mine`: only for its owner) what is in the way of doing it.
 * The reason is only for display: whether it can really be cast is up to legalActions.
 */
export function commanderCast(g: G, player: PlayerId, o: GameObject, mine: boolean): { cost?: string; castWait?: CommanderState['castWait'] } {
  const opts = castOptionsFor(g, player, o).filter((x) => x.commander);
  const opt = opts.find((x) => x.alt === undefined);
  if (!opt) return {};
  const slots = totalCastSlots(g, player, opt, 0);
  const text = slotsToText(slots);
  const cost = opt.hasX ? `{X}${text === '{0}' ? '' : text}` : text || '{0}';
  if (!mine) return { cost };
  const fc = faceChars(g, o, opt.faceIndex);
  if (signatureWaits(g, player, o)) return { cost, castWait: 'oathbreaker' };
  if (!isInstantSpeed(fc, g, o, player) && !sorceryTiming(g, player)) return { cost, castWait: 'timing' };
  if (splitSecondActive(g) || g.player(player).epic?.length || queryStatic(g, 'CantBeCast', o, { player })) return { cost, castWait: 'other' };
  if (!opts.some((x) => canAffordSlots(g, player, reduceForAffordability(g, player, o, totalCastSlots(g, player, x, 0)), undefined, o))) return { cost, castWait: 'mana' };
  return { cost };
}

/**
 * Pay the mana part of a ParsedCosts (used by unless-costs and activated abilities).
 * Returns true if paid, false if cancelled.
 */
export function* payManaCostFor(g: G, player: PlayerId, pc: ParsedCosts, source: GameObject | undefined, ctx: Ctx | undefined, cancellable: boolean): Gen<boolean> {
  const slots = resolveX(pc.slots, ctx?.x ?? 0);
  const r = yield* payManaSlots(g, player, slots, source, cancellable);
  if (r && ctx) ctx.scratch.manaByColor = r.byColor ?? {};
  return r !== null;
}

export interface Spent {
  total: number;
  colors: Color[];
  /** how much of each colour was spent ("if {G}{G} was spent", adamant) */
  byColor?: Partial<Record<Color, number>>;
  /** life paid for Phyrexian mana symbols (Compleated) */
  phyLife?: number;
  /** how much came from each kind of source (manaKinds.ts) */
  kinds?: Record<string, number>;
}

/** Signature under which two mana sources are interchangeable for gameplay (same card, same state, same output). */
function sourceClass(g: G, s: ManaSource): string {
  const o = s.obj;
  const attached = g.s.battlefield.filter((id) => g.obj(id)?.attachedTo === o.id).length;
  return [o.cardId ?? o.token?.script ?? 'x', o.faceIndex, o.isToken ? 't' : 'c', o.faceDown ? 'fd' : '', JSON.stringify(o.counters), attached, o.commanderKey ?? '',
    isSummoningSick(g, o) ? 'sick' : '', s.options.map((x) => x.join('')).join('|'), s.rank, s.costText].join('~');
}

/**
 * Is the payment forced? True when the cheapest payment taps a set of sources that every possible payment must tap
 * (checked per interchangeable class: with one fewer source of that class the cost is no longer payable), none of the
 * taps has a side cost (sacrifice / life), and there are no Phyrexian symbols to decide.
 */
export function paymentIsUnambiguous(g: G, player: PlayerId, slots: CostSlot[], srcs: ManaSource[]): boolean {
  const p = g.player(player);
  if (slots.some((sl) => sl.t === 'phyrexian')) return false;
  const sol = solveCost(slots, p.mana, solverSources(srcs), { life: p.life, allowLife: !cantPayLife(g, player) });
  if (!sol) return false;
  if (sol.phyLife > 0) return false;
  const byClass = new Map<string, number[]>();
  for (const t of sol.taps) {
    const src = srcs[t.src];
    if (src.costText.replace('{T}', '').replace(/[, ]/g, '') !== '') return false; // sacrifice / pay life / other side costs
    const k = sourceClass(g, src);
    const arr = byClass.get(k) ?? [];
    arr.push(t.src);
    byClass.set(k, arr);
  }
  for (const [k, used] of byClass) {
    // allow only (used - 1) sources of this class: if the cost is still payable, a cheaper/different set of sources works too
    const members = srcs.map((s2, i) => ({ s2, i })).filter((x) => sourceClass(g, x.s2) === k).map((x) => x.i);
    const drop = new Set(members.slice(0, members.length - used.length + 1));
    const rest = srcs.filter((_, i) => !drop.has(i));
    if (solveCost(slots, p.mana, solverSources(rest), { life: p.life, allowLife: !cantPayLife(g, player) })) return false;
  }
  return true;
}

/** The payMana decision + settlement. Returns null if cancelled. */
export function* payManaSlots(g: G, player: PlayerId, slots: CostSlot[], source: GameObject | undefined, cancellable: boolean, label = '', excludeSources?: Set<ObjectId>, spell?: GameObject): Gen<Spent | null> {
  if (slots.length === 0) return { total: 0, colors: [] };
  const exclude = excludeSources ?? new Set<ObjectId>();
  const srcs = manaSources(g, player, exclude, spell);
  const p = g.player(player);
  const phyCount = slots.filter((s) => s.t === 'phyrexian').length;
  const plan = solveCost(slots, p.mana, solverSources(srcs), { life: p.life, allowLife: !cantPayLife(g, player) });
  const canAuto = plan !== null;
  const aux: PaymentAux = { slots, sources: srcs, phyCount };
  const policy = p.stops.autoPay ?? 'whenUnambiguous';
  const autoNow = canAuto && policy !== 'never' && (policy === 'always' || paymentIsUnambiguous(g, player, slots, srcs));
  const resp: DecisionResponse = autoNow ? { kind: 'payMana', auto: true } : yield {
    kind: 'payMana', player, sourceId: source?.id, prompt: `Pay ${slotsToText(slots)}${label ? ' for ' + label : ''}`,
    cost: slotsToText(slots), pool: { ...p.mana },
    // storage units go to the client as one entry with `units` (it may tap that entry up to that many times)
    sources: srcs.filter((s, i) => !s.unit || srcs.findIndex((s2) => s2.unit?.key === s.unit!.key) === i)
      .map((s) => ({ id: s.obj.id, ability: s.abIdx, options: s.options, activationCostText: s.costText, ...(s.unit ? { units: s.unit.max } : {}), ...(s.pick ? { pick: s.pick } : {}) })),
    phyrexian: phyCount, canAutoPay: canAuto, cancellable, aux,
    ...(plan ? { autoPlan: plan.taps.map((t) => ({ id: srcs[t.src]!.obj.id, ability: srcs[t.src]!.abIdx, option: t.option })) } : {}),
  } as never;
  if (resp.kind === 'cancel') return null;
  if (resp.kind !== 'payMana') return null;
  const lifeAllowed = !cantPayLife(g, player);
  let useTaps: { src: ManaSource; option: number; feed?: ManaSymbol[]; exact?: ManaSymbol[] }[] = [];
  let poolAvail: ManaPool = { ...p.mana };
  let forcedLife = -1;
  if (resp.auto) {
    const sol = solveCost(slots, p.mana, solverSources(srcs), { life: p.life, allowLife: lifeAllowed });
    if (!sol) return null;
    useTaps = sol.taps.map((t) => ({ src: srcs[t.src], option: t.option, feed: t.feed }));
  } else {
    useTaps = [];
    const taken = new Set<number>();
    for (const t of resp.tap) {
      const si = srcs.findIndex((s, i) => !taken.has(i) && s.obj.id === t.id && s.abIdx === t.ability);
      if (si < 0) return null;
      taken.add(si);
      const src = srcs[si];
      // a colour split from the Pay box's picker (any combination the source allows, not only the listed options)
      if (t.mana && src.pick && !src.unit) {
        if (!validManaPick(src.pick, t.mana)) return null;
        useTaps.push({ src, option: -1, exact: [...t.mana] });
        continue;
      }
      useTaps.push({ src, option: t.option });
    }
    poolAvail = { ...emptyPool() };
    for (const sy of MANA_SYMBOLS) poolAvail[sy] = Math.min(resp.usePool[sy] ?? 0, p.mana[sy]);
    forcedLife = resp.phyrexianLife;
  }
  // storage units of one ability become a single activation: X = units used, producing exactly the chosen symbols
  const unitTaps = new Map<string, { src: ManaSource; syms: ManaSymbol[] }>();
  useTaps = useTaps.filter((t) => {
    if (!t.src.unit) return true;
    const u = unitTaps.get(t.src.unit.key) ?? { src: t.src, syms: [] };
    u.syms.push(t.src.options[t.option]?.[0] ?? t.src.options[0][0]);
    unitTaps.set(t.src.unit.key, u);
    return false;
  });
  const before = { ...p.mana };
  for (const u of unitTaps.values()) {
    const o = g.obj(u.src.obj.id);
    if (!o) return null;
    const ok = yield* activateManaAbility(g, player, o, u.src.abIdx, -1, undefined, u.syms.length, u.syms);
    if (!ok) return null;
  }
  // Run the taps. A filter source can only be activated once the mana for its cost is in the pool, so run whatever is runnable (plain
  // sources first); the solver guarantees an order exists.
  const todo = useTaps.slice();
  const pool = () => g.player(player).mana;
  const feedFor = (t: { src: ManaSource; feed?: ManaSymbol[] }): ManaSymbol[] | null => {
    if (!t.src.inputs) return [];
    if (t.feed) return t.feed;
    // manual payment: pay the filter's cost from the pool as it stands (generic prefers colourless, then the least useful colours)
    // spend what the rest of the cost needs least: order symbols by surplus (pool count minus coloured slots of the cost)
    const need = emptyPool();
    for (const sl of slots) if (sl.t === 'color') need[sl.c]++;
    const symOrder = [...MANA_SYMBOLS].sort((a, b) => (pool()[b] - need[b]) - (pool()[a] - need[a]));
    const sol = solveCost(t.src.inputs, pool(), [], { life: p.life, allowLife: false, symOrder });
    if (!sol) return null;
    const feed: ManaSymbol[] = [];
    for (const sy of MANA_SYMBOLS) for (let k = 0; k < sol.poolUse[sy]; k++) feed.push(sy);
    return feed;
  };
  const have = (feed: ManaSymbol[]): boolean => {
    const need = emptyPool();
    for (const sy of feed) need[sy]++;
    return MANA_SYMBOLS.every((sy) => pool()[sy] >= need[sy]);
  };
  while (todo.length) {
    let idx = todo.findIndex((t) => !t.src.inputs);
    if (idx < 0) idx = todo.findIndex((t) => { const f = feedFor(t); return !!f && have(f); });
    if (idx < 0) return null;
    const t = todo.splice(idx, 1)[0];
    const o = g.obj(t.src.obj.id);
    if (!o) continue;
    const ok = yield* activateManaAbility(g, player, o, t.src.abIdx, t.option, t.src.inputs ? feedFor(t) ?? [] : undefined, 0, t.exact);
    if (!ok) return null;
  }
  // mana added by taps (and by mana triggers)
  const pnow = g.player(player).mana;
  const added = emptyPool();
  for (const sy of MANA_SYMBOLS) added[sy] = pnow[sy] - before[sy];
  if (!resp.auto) for (const sy of MANA_SYMBOLS) poolAvail[sy] = Math.max(0, Math.min(pnow[sy], poolAvail[sy] + Math.max(0, added[sy])));
  else for (const sy of MANA_SYMBOLS) poolAvail[sy] = pnow[sy];
  const sol2 = solveCost(slots, poolAvail, [], { life: p.life, allowLife: forcedLife !== 0 });
  if (!sol2) return null;
  const kinds = spendKinds(g, player, pnow, sol2.poolUse);
  let total = 0;
  const colors = new Set<Color>();
  for (const sy of MANA_SYMBOLS) {
    pnow[sy] -= sol2.poolUse[sy];
    total += sol2.poolUse[sy];
    if (sol2.poolUse[sy] > 0 && sy !== 'C') colors.add(sy as Color);
  }
  if (sol2.phyLife > 0) yield* payLife(g, player, sol2.phyLife * 2);
  fireSpentHooks(g, player, sol2.poolUse, spell);
  g.touch();
  const byColor = Object.fromEntries([...colors].map((c) => [c, sol2.poolUse[c as ManaSymbol]]));
  return { total, colors: [...colors], ...(kinds ? { kinds } : {}), ...(colors.size ? { byColor } : {}), ...(sol2.phyLife > 0 ? { phyLife: sol2.phyLife } : {}) };
}

/** "When that mana is spent to cast ..." (TriggersWhenSpent$): spending a symbol that carries a rider uses the rider up; if it
 *  paid for a spell its SpellCast-style trigger (ValidCard$) is checked against that spell and queued. Pool mana has no
 *  identity here, so a spent symbol consumes the oldest rider of that symbol. */
function fireSpentHooks(g: G, player: PlayerId, used: ManaPool, spell: GameObject | undefined): void {
  const p = g.player(player);
  if (!p.spentHooks?.length) return;
  const left: Record<string, number> = { ...used };
  const keep: NonNullable<typeof p.spentHooks> = [];
  for (const h of p.spentHooks) {
    const idx = h.syms.findIndex((sy) => left[sy] > 0);
    if (idx < 0) { keep.push(h); continue; }
    left[h.syms[idx]]--;
    if (!spell) continue;
    if (h.addsKeywords) {
      const fc = filterCtxFor(g, h.controller, spell, h.svars);
      if (matchesFilter(fc, h.addsKeywords.valid.replace(/^Spell\./, 'Card.'), spell)) {
        const sp = (spell.special ??= {});
        sp.manaKw = [sp.manaKw, h.addsKeywords.kw].filter(Boolean).join(' & ');
        if (h.addsKeywords.eot) sp.manaKwEot = true;
      }
      continue;
    }
    if (h.noCounter) {
      if (matchesFilter(filterCtxFor(g, h.controller, spell, h.svars), h.noCounter, spell)) (spell.special ??= {}).uncounterable = true;
      continue;
    }
    if (h.addsCounters) {
      // Filter_TYPE_N: the spell enters with N more counters of that type (stack.ts reads special.etbc_<TYPE>)
      const m = /^(.*)_([A-Z0-9]+)_([^_]+)$/.exec(h.addsCounters);
      const src0 = g.obj(h.source) ?? g.s.lki[h.source]?.obj;
      if (!m || !src0) continue;
      const fc = filterCtxFor(g, h.controller, spell, h.svars);
      if (!matchesFilter(fc, m[1], spell)) continue;
      let n = 0;
      try { n = evalNum(ctxForSource(g, src0, h.svars), /^\d+$/.test(m[3]) ? m[3] : m[3]); } catch { n = 0; }
      if (n > 0) { const k = `etbc_${m[2]}`; (spell.special ??= {})[k] = Number(spell.special[k] ?? 0) + n; }
      continue;
    }
    const raw = h.svars[h.svar];
    const src = g.obj(h.source) ?? g.s.lki[h.source]?.obj;
    if (!raw || !src) continue;
    try {
      const trig = parseInlineScript(raw, 'T');
      if (!trig) continue;
      const fc = filterCtxFor(g, h.controller, src, h.svars);
      const vc = trig.params.ValidCard ?? trig.params.ValidSA;
      if (vc && !matchesFilter(fc, vc.replace(/^Spell\.?/, '') || 'Card', spell)) continue;
      const exec = trig.params.Execute ? svarAbility(h.svars, trig.params.Execute) : undefined;
      if (!exec) continue;
      g.s.pending.push({ id: ++g.s.nextMisc, source: src.id, controller: h.controller, ability: exec, trigger: trig, svars: h.svars, event: { type: 'SpellCast', card: spell.id, player } as never, desc: trig.params.TriggerDescription });
    } catch { /* an unreadable rider just doesn't fire */ }
  }
  p.spentHooks = keep.length ? keep : undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Timing helpers
// ---------------------------------------------------------------------------------------------------------------
export function sorceryTiming(g: G, player: PlayerId): boolean {
  const s = g.s;
  return s.activePlayer === player && (s.step === 'main1' || s.step === 'main2') && s.stack.length === 0;
}

export function canPlayLandNow(g: G, player: PlayerId, card?: GameObject): boolean {
  const p = g.player(player);
  if (queryStatic(g, 'CantPlayLand', player, { card })) return false;
  return sorceryTiming(g, player) && p.landsPlayed < 1 + p.landsPlayableExtra + staticAmount(g, 'AdditionalLandDrop', player) + extraLandPlays(g, player);
}

// ---------------------------------------------------------------------------------------------------------------
// Cast options
// ---------------------------------------------------------------------------------------------------------------
export interface CastOption {
  obj: GameObject;
  faceIndex: number;
  alt?: string;
  label: string;
  /** mana cost slots (before X, tax, modifiers) */
  slots: CostSlot[];
  hasX: boolean;
  extra: ParsedCosts | null; // non-mana costs (flashback sacrifice etc.)
  castFrom: GameObject['zone'];
  commander: boolean;
  /** 'sorcery': only when a sorcery could be cast (plot); 'instant': any time you have priority (MayFlashCost) */
  timing?: 'sorcery' | 'instant';
  /** a once-each-turn permission used by this option (tallied when cast) */
  limitKey?: string;
  /** "mana of any color (type) can be spent to cast it" (MayPlayIgnoreColor / Type) */
  anyMana?: 'color' | 'type';
}

/** 702.61 Split second: while a spell with split second is on the stack, players can't cast spells or activate abilities that
 *  aren't mana abilities. */
export function splitSecondActive(g: G): boolean {
  return g.s.stack.some((it) => it.kind === 'spell' && !!g.obj(it.id) && hasKeyword(chars(g, g.obj(it.id)!), 'Split second'));
}

function faceFor(g: G, obj: GameObject, idx: number): CardFace | undefined {
  const d = g.def(obj);
  if (!d) return obj.token ? obj.token.face : undefined;
  return d.faces[idx];
}

// ---------------------------------------------------------------------------------------------------------------
// MayPlay statics ("You may play lands from your graveyard", "you may cast the top card of your library", ...)
// ---------------------------------------------------------------------------------------------------------------
export interface MayPlayGrant { free: boolean; /** MayPlayWithFlash$ */ flash?: boolean; /** MayPlayLimit$: turn tally key counting uses of this static */ limitKey?: string; /** the object granting it */ source?: ObjectId; /** MayPlayAltManaCost$: paid instead of the mana cost (Bolas's Citadel) */ altCost?: string; /** RaiseCost$: an additional cost to cast it this way (Into the Pit, Dragon Man) */ raiseCost?: string; /** MayPlayIgnoreColor / IgnoreType */ anyMana?: 'color' | 'type'; /** ValidSA$ Spell.Blitz / Bestow / Warp / Mutate: only by casting it that way (Sabin, Brokkos) */ onlyAlt?: string; /** ReplaceGraveyard$ Exile (Kess): exiled instead of going to the graveyard */ exileAfter?: boolean }
const MAYPLAY_OK = new Set(['Mode', 'MayPlay', 'Affected', 'AffectedZone', 'EffectZone', 'MayPlayWithoutManaCost', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'PresentPlayer', 'MayPlayLimit', 'MayPlayAltManaCost', 'ValidAfterStack', 'RaiseCost', 'MayPlayText', 'MayPlayIgnoreColor', 'MayPlayIgnoreType', 'MayPlayWithFlash', 'ValidSA', 'MayPlayPlayer', 'ReplaceGraveyard']);
/** Whose permission a MayPlay static is: its controller's, or (MayPlayPlayer$) everyone's, the active player's, the card owner's. */
function mayPlayFor(g: G, src: GameObject, who: string | undefined, player: PlayerId, card: GameObject): boolean {
  switch (who) {
    case undefined: return src.controller === player;
    case 'Player': return true;
    case 'Player.Active': case 'ActivePlayer': return g.s.activePlayer === player;
    case 'CardOwner': return card.owner === player;
    default: return false;
  }
}
const anyManaOf = (p: Record<string, string>): 'color' | 'type' | undefined => (p.MayPlayIgnoreType === 'True' ? 'type' : p.MayPlayIgnoreColor === 'True' ? 'color' : undefined);
const mayPlayCache = new WeakMap<G, { ver: number; player: PlayerId; map: Map<ObjectId, MayPlayGrant> }>();

/** Objects `player` may play/cast from where they are because of a supported `Continuous | MayPlay$ True` static. */
export function mayPlayGrants(g: G, player: PlayerId): Map<ObjectId, MayPlayGrant> {
  const hit = mayPlayCache.get(g);
  if (hit && hit.ver === g.s.ver && hit.player === player) return hit.map;
  const map = new Map<ObjectId, MayPlayGrant>();
  const sources: GameObject[] = [...g.s.battlefield.map((id) => g.s.objects[id]), ...g.s.seatOrder.flatMap((p) => ['command', 'graveyard', 'exile', 'hand'].flatMap((z) => g.s.lists[p][z as 'hand'].map((id) => g.s.objects[id])))].filter(Boolean);
  for (const src of sources) {
    if (src.phasedOut) continue;
    const onBf = src.zone === 'battlefield';
    if (!onBf && src.controller !== player && src.owner !== player) continue;
    const def = g.def(src);
    if (!onBf && !def?.faces.some((f) => f.statics.some((s) => s.params.MayPlay))) continue;
    const sts = onBf ? chars(g, src).statics : (g.face(src).statics);
    const svars = onBf ? chars(g, src).svars : g.face(src).svars;
    for (let si = 0; si < sts.length; si++) {
      const st = sts[si];
      if (st.api !== 'Continuous' || st.params.MayPlay !== 'True') continue;
      if (st.params.ValidSA !== undefined && !/^Spell\.(Blitz|Bestow|Warp|Mutate)$/.test(st.params.ValidSA)) continue;
      if (Object.keys(st.params).some((k) => !MAYPLAY_OK.has(k))) continue; // limits, alt costs, raise costs...: not automated
      const ez = (st.params.EffectZone ?? 'Battlefield').toLowerCase();
      if (ez !== 'all' && !ez.split(',').includes(src.zone)) continue;
      const cx = ctxForSource(g, src, svars);
      try { if (!conditionOk(cx, st.params)) continue; } catch { continue; }
      const who = st.params.MayPlayPlayer;
      if (!who && src.controller !== player) continue;
      // only an added way to pay for cards that could be cast anyway: see staticAlternativeCosts
      if (st.params.MayPlayDontGrantZonePermissions === 'True') continue;
      // "Once during each of your turns, you may cast ...": counted per source static per turn
      const limitKey = st.params.MayPlayLimit ? `mayplay:${src.id}:${si}${who ? `:${player}` : ''}` : undefined;
      if (limitKey && (g.s.turnInfo.tally?.[limitKey] ?? 0) >= (parseInt(st.params.MayPlayLimit, 10) || 1)) continue;
      const fc = filterCtxFor(g, src.controller, src, svars);
      const zones = (st.params.AffectedZone ?? 'Battlefield').toLowerCase().split(',').map((z) => z.trim());
      for (const z of zones) {
        if (z === 'battlefield' || z === 'stack') continue;
        for (const p of g.s.seatOrder) {
          const list = z === 'library' ? g.s.lists[p].library.slice(-1) : g.s.lists[p][z as 'hand'] ?? [];
          for (const id of list) {
            const cand = g.s.objects[id];
            if (!cand || !mayPlayFor(g, src, who, player, cand) || !matchesFilter(fc, st.params.Affected ?? 'Card.Self', cand)) continue;
            // ValidAfterStack$: what the spell must be once cast (Serra Paragon: mana value 3 or less); lands are played, not cast
            const vas = st.params.ValidAfterStack;
            if (vas && !(g.def(cand)?.faces[0]?.types.cardTypes.includes('Land')) && !matchesFilter(fc, vas.replace(/^Spell\b/, 'Card').replace(/,Spell\b/g, ',Card'), cand)) continue;
            const prev = map.get(cand.id);
            if (st.params.ValidSA) { if (!prev) map.set(cand.id, { free: false, source: src.id, onlyAlt: st.params.ValidSA.slice(6).toLowerCase() }); continue; }
            map.set(cand.id, { ...(st.params.ReplaceGraveyard === 'Exile' && !prev ? { exileAfter: true } : {}), ...(st.params.MayPlayWithFlash === 'True' || prev?.flash ? { flash: true } : {}), free: st.params.MayPlayWithoutManaCost === 'True' || !!prev?.free, limitKey: prev && !prev.limitKey ? undefined : limitKey, source: prev?.source ?? src.id, ...(st.params.MayPlayAltManaCost && !prev ? { altCost: st.params.MayPlayAltManaCost } : {}), ...(st.params.RaiseCost && !prev ? { raiseCost: st.params.RaiseCost } : {}), ...(prev?.anyMana ?? anyManaOf(st.params) ? { anyMana: prev?.anyMana ?? anyManaOf(st.params) } : {}) });
          }
        }
      }
    }
  }
  // permissions a resolved effect keeps live over another player's hand or library top (Sen Triplets, Xanathar)
  for (const e of g.s.effects) {
    const sp = e.st?.line.params;
    if (!e.st || !sp || sp.MayPlay !== 'True' || e.controller !== player) continue;
    const src = e.source ? g.s.objects[e.source] ?? g.s.lki[e.source]?.obj : undefined;
    const fc = withRemembered(filterCtxFor(g, player, src, e.st.svars), e.st.remembered);
    for (const z of (sp.AffectedZone ?? '').toLowerCase().split(',').map((x) => x.trim())) {
      for (const p of g.s.seatOrder) {
        for (const id of z === 'library' ? g.s.lists[p].library.slice(-1) : z === 'hand' ? g.s.lists[p].hand : []) {
          const cand = g.s.objects[id];
          if (!cand || !matchesFilter(fc, sp.Affected ?? 'Card', cand)) continue;
          const prev = map.get(id);
          map.set(id, { ...prev, free: sp.MayPlayWithoutManaCost === 'True' || !!prev?.free, source: prev?.source ?? e.source, ...(prev?.anyMana ?? anyManaOf(sp) ? { anyMana: prev?.anyMana ?? anyManaOf(sp) } : {}) });
        }
      }
    }
  }
  // one-shot permissions from resolved effects (impulse draw)
  for (const gr of g.s.playGrants ?? []) {
    if (gr.player !== player || !playGrantActive(g, gr)) continue;
    if (gr.ownTurn && g.s.activePlayer !== player) continue;
    const left = gr.objs.filter((id) => g.s.objects[id]);
    if (gr.limit !== undefined && gr.objs.length - left.length >= gr.limit) continue;
    if (gr.check) {
      const src = gr.source ? g.s.objects[gr.source] ?? g.s.lki[gr.source]?.obj : undefined;
      const cx = ctxForSource(g, src, gr.check.svars);
      cx.controller = player;
      try { if (!conditionOk(cx, { CheckSVar: gr.check.svar, ...(gr.check.cmp ? { SVarCompare: gr.check.cmp } : {}) })) continue; } catch { continue; }
    }
    for (const id of left) { const prev = map.get(id); map.set(id, { free: gr.free || !!prev?.free, source: prev?.source ?? gr.source, ...(gr.altCost && !prev ? { altCost: gr.altCost } : {}), ...(prev?.anyMana ?? gr.anyMana ? { anyMana: prev?.anyMana ?? gr.anyMana } : {}) }); }
  }
  // "the next X spell you cast this turn can be cast without paying its mana cost"
  for (const gr of g.s.nextSpellGrants ?? []) {
    if (!gr.free || gr.controller !== player || gr.turn !== g.s.turn) continue;
    const fc = filterCtxFor(g, player, undefined);
    for (const z of gr.free) {
      for (const id of z === 'library' ? g.s.lists[player].library.slice(-1) : g.s.lists[player][z as 'hand'] ?? []) {
        const c = g.s.objects[id];
        if (c && !g.def(c)?.faces[0]?.types.cardTypes.includes('Land') && matchesFilter(fc, gr.filter, c)) map.set(id, { ...map.get(id), free: true, source: gr.source });
      }
    }
  }
  mayPlayCache.set(g, { ver: g.s.ver, player, map });
  return map;
}

export function playGrantActive(g: G, gr: import('./state.js').PlayGrant): boolean {
  const taken = g.s.turnsTaken[gr.timer ?? gr.player] ?? 0;
  switch (gr.until) {
    case 'forever': return true;
    case 'eot': return g.s.turn === gr.turn;
    case 'yourNextTurn': return taken === gr.taken;
    case 'endOfYourNextTurn': return taken <= gr.taken + 1;
    case 'whileSource': return !!gr.source && g.s.objects[gr.source]?.zone === 'battlefield';
  }
}

/** Drop permissions that can no longer be used (called at cleanup). */
export function prunePlayGrants(g: G): void {
  if (!g.s.playGrants?.length) return;
  const keep = g.s.playGrants.filter((gr) => gr.objs.some((id) => g.s.objects[id]) && (gr.until === 'eot' ? false : playGrantActive(g, gr)));
  if (keep.length !== g.s.playGrants.length) { g.s.playGrants = keep; g.touch(); }
}

/** Alternative costs granted by `S:Mode$ AlternativeCost` lines (on the spell itself or on permanents you control). */
function staticAlternativeCosts(g: G, player: PlayerId, obj: GameObject): { cost: string; label: string; limitKey?: string; flash?: boolean }[] {
  const out: { cost: string; label: string; limitKey?: string; flash?: boolean }[] = [];
  const consider = (st: ScriptAbility, src: GameObject, svars: Record<string, string>, si = 0) => {
    const p = st.params;
    // "Once each turn, you may pay {0} rather than pay the mana cost for a spell ..." (As Foretold, Darksteel Monolith): a
    // MayPlay static that grants no zone permission, only an alternative cost
    if (st.api === 'Continuous' && p.MayPlay === 'True' && p.MayPlayDontGrantZonePermissions === 'True' && (p.MayPlayAltManaCost !== undefined || p.MayPlayWithoutManaCost === 'True')) {
      if (!mayPlayFor(g, src, p.MayPlayPlayer, player, obj) || src.zone !== (p.EffectZone ?? 'Battlefield').toLowerCase()) return;
      const zones = (p.AffectedZone ?? 'Hand').toLowerCase().split(',');
      if (!zones.includes('all') && !zones.includes(obj.zone)) return;
      const fc = filterCtxFor(g, src.controller, src, svars);
      if (!matchesFilter(fc, p.Affected ?? 'Card', obj)) return;
      try { if (!conditionOk(ctxForSource(g, src, svars), p)) return; } catch { return; }
      const limitKey = p.MayPlayLimit ? `mayplay:${src.id}:alt${si}` : undefined;
      if (limitKey && (g.s.turnInfo.tally?.[limitKey] ?? 0) >= (parseInt(p.MayPlayLimit, 10) || 1)) return;
      const flash = p.MayPlayWithFlash === 'True';
      if (p.MayPlayAltManaCost === undefined) { out.push({ cost: '0', label: `${g.nameOf(src)}: without paying its mana cost`, limitKey, flash }); return; }
      const cost = p.MayPlayAltManaCost.trim();
      out.push({ cost: cost === '0' ? '0' : cost, label: `${g.nameOf(src)}: pay ${parseCosts(cost).manaText || cost}`, limitKey, flash });
      return;
    }
    if (!st.api.split(',').includes('AlternativeCost') || !p.Cost) return;
    if (p.ValidSA && p.ValidSA !== 'Spell' && p.ValidSA !== 'Spell.Self') return;
    const fc = filterCtxFor(g, src.controller, src, svars);
    fc.selfIds = [src.id];
    if (p.ValidCard && !matchesFilter(fc, p.ValidCard, obj)) return;
    if (p.ValidSA === 'Spell.Self' && src.id !== obj.id) return;
    if (p.ValidPlayer && !matchesFilter(fc, p.ValidPlayer, player)) return;
    const ez = (p.EffectZone ?? 'Battlefield').toLowerCase();
    if (ez !== 'all' && !ez.split(',').includes(src.zone)) return;
    try { if (!conditionOk(ctxForSource(g, src, svars), p)) return; } catch { return; }
    out.push({ cost: p.Cost, label: p.Description ?? 'alternative cost' });
  };
  const c0 = chars(g, obj);
  for (const st of c0.statics) consider(st, obj, c0.svars);
  for (const id of g.s.battlefield) {
    const src = g.s.objects[id];
    if (!src || src.id === obj.id || (src.controller !== player && !chars(g, src).statics.some((s) => s.params.MayPlayPlayer))) continue;
    const c = chars(g, src);
    c.statics.forEach((st, si) => consider(st, src, c.svars, si));
  }
  return out;
}

/** Set by the Play effect while it casts a card during resolution (608.2g: timing restrictions are ignored; the card may be in hand, exile, ...). */
export const forcedPlay: { objId: ObjectId | null; free: boolean; cost?: string; alt?: string; anyMana?: 'color' | 'type'; less?: number; more?: string } = { objId: null, free: false };

/** Layouts whose other face can be cast from the hand (split halves, Adventures, Omens, the back of a modal card). */
const TWO_SPELLS = new Set<string>(['modal_dfc', 'split', 'adventure', 'omen']);

export function castOptionsFor(g: G, player: PlayerId, obj: GameObject): CastOption[] {
  if (obj.variant) return []; // planes and schemes are never cast
  if (forcedPlay.objId === obj.id && g.def(obj) && !obj.isToken) {
    const d0 = g.def(obj)!;
    const fcount = TWO_SPELLS.has(d0.layout) ? d0.faces.length : 1;
    const forced: CastOption[] = [];
    // "you may cast it ... by paying {R}{R} in addition" / "that copy costs {2} less to cast"
    const adjusted = (slots: CostSlot[]) => addGeneric(forcedPlay.more ? [...slots, ...parseManaCost(forcedPlay.more.split(/\s+/).map((s) => `{${s}}`).join('')).slots] : slots, -(forcedPlay.less ?? 0));
    // a prepared copy is cast as its prepare spell (the last face)
    const faceList = forcedPlay.alt === 'prepared' ? [d0.faces.length - 1] : Array.from({ length: fcount }, (_, i) => i);
    for (const fi of faceList) {
      const f = d0.faces[fi];
      if (!f || f.types.cardTypes.includes('Land')) continue;
      const pc = parseManaCost(f.manaCost);
      if (forcedPlay.cost !== undefined) {
        // an alternative cost given by the effect (madness)
        const pcs = parseCosts(forcedPlay.cost);
        if (pcs.unsupported.length) continue;
        forced.push({ obj, faceIndex: fi, alt: forcedPlay.alt ?? 'altcost', label: f.name, slots: pcs.slots, hasX: pcs.hasX, extra: pcs.parts.length ? pcs : null, castFrom: obj.zone, commander: false });
        continue;
      }
      forced.push({ obj, faceIndex: fi, alt: forcedPlay.alt ?? (forcedPlay.free ? 'free' : 'mayplay'), label: f.name, slots: forcedPlay.free ? [] : adjusted(pc.slots), hasX: !forcedPlay.free && pc.hasX, extra: null, castFrom: obj.zone, commander: false, ...(forcedPlay.anyMana ? { anyMana: forcedPlay.anyMana } : {}) });
    }
    return forced;
  }
  if (commanderLocked(g, player, obj)) return [];
  const out: CastOption[] = [];
  const freeFromHand = obj.zone === 'hand' && (g.s.nextSpellGrants ?? []).some((x) => x.free?.includes('hand') && x.controller === player);
  const grant = (obj.zone === 'hand' && obj.owner === player && !freeFromHand) || obj.zone === 'command' ? undefined : mayPlayGrants(g, player).get(obj.id);
  if (grant && !grant.onlyAlt && g.def(obj) && !obj.isToken) {
    const before = out.length;
    const d0 = g.def(obj)!;
    const fcount = TWO_SPELLS.has(d0.layout) ? d0.faces.length : 1;
    for (let fi = 0; fi < fcount; fi++) {
      const f = d0.faces[fi];
      if (!f || f.types.cardTypes.includes('Land')) continue;
      const pc = parseManaCost(f.manaCost);
      if (grant.altCost && !grant.free) {
        const apc = parseCosts(grant.altCost.trim().replace('ConvertedManaCost', String(chars(g, obj).cmc)));
        if (apc.unsupported.length || apc.tap || apc.untap) continue;
        out.push({ obj, faceIndex: fi, alt: 'mayplay', label: `${f.name} (from ${obj.zone}, ${grant.altCost.includes('PayLife') ? 'pay life' : apc.manaText || grant.altCost})`, slots: apc.slots, hasX: apc.hasX, extra: apc.parts.length ? apc : null, castFrom: obj.zone, commander: false });
        continue;
      }
      if (grant.raiseCost) {
        const rpc = parseCosts(grant.raiseCost.trim());
        if (rpc.unsupported.length || rpc.tap || rpc.untap) continue;
        out.push({ obj, faceIndex: fi, alt: grant.free ? 'free' : 'mayplay', label: `${f.name} (from ${obj.zone}, with an additional cost)`, slots: [...(grant.free ? [] : pc.slots), ...rpc.slots], hasX: !grant.free && pc.hasX, extra: rpc.parts.length ? rpc : null, castFrom: obj.zone, commander: false });
        continue;
      }
      out.push({ obj, faceIndex: fi, alt: grant.free ? 'free' : 'mayplay', label: `${f.name} (from ${obj.zone})`, slots: grant.free ? [] : pc.slots, hasX: !grant.free && pc.hasX, extra: null, castFrom: obj.zone, commander: false });
    }
    if (grant.anyMana) for (const o of out.slice(before)) o.anyMana = grant.anyMana;
    if (grant.flash) for (const o of out.slice(before)) o.timing = 'instant';
  }
  const d = g.def(obj);
  if (!d || obj.isToken) return out;
  const zone = obj.zone;
  // printed keywords plus keywords granted to the card where it is (Ashling gives hand cards evoke, Underworld Breach gives graveyard cards escape)
  const kwsOf = (f: { keywords: string[] }): string[] => (f === d.faces[0] && obj.faceIndex === 0 ? [...new Set([...f.keywords, ...chars(g, obj).keywords, ...grantedAsSpell()])] : f.keywords);
  // "Each creature spell you cast with mana value 4 or greater has blitz" (Henzie: Blitz:<cost>:<which spells>)
  const grantedAsSpell = (): string[] => asSpellChars(g, player, obj, /Blitz|Evoke|Dash/).keywords.filter((k) => {
    const only = keywordName(k) === 'Blitz' ? keywordArg(k).split(':')[1] : undefined;
    return !only || matchesFilter(filterCtxFor(g, player, obj), only.replace(/^Spell\./, 'Card.'), obj);
  }).map((k) => k.replace(/\bCardManaCost\b/, (d.faces[0].manaCost ?? '').replace(/\{([^}]+)\}/g, ' $1').trim()));
  const faces: number[] = [];
  if (zone === 'hand' || zone === 'command') {
    if (TWO_SPELLS.has(d.layout)) faces.push(...d.faces.map((_, i) => i));
    else faces.push(0);
  } else if (zone === 'exile' && obj.onAdventure) faces.push(0);
  for (const fi of faces) {
    const f = d.faces[fi];
    if (!f) continue;
    if (f.types.cardTypes.includes('Land')) continue;
    // Aftermath (702.127): that half can be cast only from a graveyard
    if (f.keywords.some((k) => keywordName(k) === 'Aftermath')) continue;
    const pc = parseManaCost(f.manaCost);
    out.push({
      obj, faceIndex: fi, label: fi === 0 ? f.name : f.name, slots: pc.slots, hasX: pc.hasX, extra: null, castFrom: zone,
      commander: inCommandZone(obj), alt: undefined,
    });
  }
  // static alternative costs (Force of Will, Fireblast, Fist of Suns, ...)
  if ((zone === 'hand' || zone === 'command') && !obj.faceDown) {
    for (const alt of staticAlternativeCosts(g, player, obj)) {
      const pcs = parseCosts(alt.cost);
      if (pcs.unsupported.length || pcs.tap || pcs.untap) continue;
      const f = d.faces[0];
      if (f.types.cardTypes.includes('Land')) continue;
      out.push({ obj, faceIndex: 0, alt: 'altcost', label: `${f.name} (${alt.label.replace(/\s*\(.*\)\s*$/, '').slice(0, 60).replace(/\{[^}]*$/, '')})`, slots: pcs.slots, hasX: pcs.hasX, extra: pcs.parts.length ? pcs : null, castFrom: zone, commander: inCommandZone(obj), ...(alt.limitKey ? { limitKey: alt.limitKey } : {}), ...(alt.flash ? { timing: 'instant' as const } : {}) });
    }
  }
  // Morph / Megamorph / Disguise (702.37, 702.168): cast face down as a 2/2 creature spell for {3}
  if ((zone === 'hand' || zone === 'command') && d.faces[0] && !obj.faceDown) {
    const f0 = d.faces[0];
    if (f0.keywords.some((k) => ['Morph', 'Megamorph', 'Disguise'].includes(keywordName(k)))) {
      out.push({ obj, faceIndex: 0, alt: 'facedown', label: `Face-down creature (${f0.name})`, slots: parseManaCost('{3}').slots, hasX: false, extra: null, castFrom: zone, commander: inCommandZone(obj) });
    }
  }
  // Buyback (702.27): an additional cost; the spell returns to its owner's hand as it resolves (stack.ts)
  if ((zone === 'hand' || zone === 'command') && !obj.faceDown) {
    const f = d.faces[0];
    for (const k of kwsOf(f)) {
      if (keywordName(k) !== 'Buyback') continue;
      const bpcs = parseCosts(keywordArg(k));
      if (bpcs.unsupported.length || bpcs.tap || bpcs.untap) continue;
      const pc = parseManaCost(f.manaCost);
      out.push({ obj, faceIndex: 0, alt: 'buyback', label: `${f.name} (with buyback)`, slots: [...pc.slots, ...bpcs.slots], hasX: pc.hasX || bpcs.hasX, extra: bpcs.parts.length ? bpcs : null, castFrom: zone, commander: inCommandZone(obj) });
    }
  }
  // Evoke (702.74): an alternative cost; the permanent is sacrificed when it enters (keywords/combatKw.ts trigger)
  if ((zone === 'hand' || zone === 'command') && !obj.faceDown) {
    const f = d.faces[0];
    for (const k of kwsOf(f)) {
      if (keywordName(k) !== 'Evoke') continue;
      const epcs = parseCosts(keywordArg(k).split(':')[0]);
      if (epcs.unsupported.length || epcs.tap || epcs.untap) continue;
      out.push({ obj, faceIndex: 0, alt: 'evoke', label: `${f.name} (evoke)`, slots: epcs.slots, hasX: epcs.hasX, extra: epcs.parts.length ? epcs : null, castFrom: zone, commander: inCommandZone(obj) });
    }
  }
  // Blitz (702.152): an alternative cost; haste, "dies: draw a card", sacrificed at the next end step (keywords/combatKw.ts)
  if ((zone === 'hand' || zone === 'command' || grant?.onlyAlt === 'blitz') && !obj.faceDown) {
    const f = d.faces[0];
    for (const k of kwsOf(f)) {
      if (keywordName(k) !== 'Blitz') continue;
      const bpcs = parseCosts(keywordArg(k).split(':')[0]);
      if (bpcs.unsupported.length || bpcs.tap || bpcs.untap) continue;
      out.push({ obj, faceIndex: 0, alt: 'blitz', label: `${f.name} (blitz)`, slots: bpcs.slots, hasX: bpcs.hasX, extra: bpcs.parts.length ? bpcs : null, castFrom: zone, commander: inCommandZone(obj) });
    }
  }
  // Overload (702.96): an alternative cost; "target" becomes "each" (overloadAbility)
  if ((zone === 'hand' || zone === 'command') && !obj.faceDown) {
    const f = d.faces[0];
    for (const k of kwsOf(f)) {
      if (keywordName(k) !== 'Overload') continue;
      const opcs = parseCosts(keywordArg(k));
      if (opcs.unsupported.length || opcs.tap || opcs.untap) continue;
      out.push({ obj, faceIndex: 0, alt: 'overload', label: `${f.name} (overload)`, slots: opcs.slots, hasX: opcs.hasX, extra: opcs.parts.length ? opcs : null, castFrom: zone, commander: inCommandZone(obj) });
    }
  }
  // Hand alternative costs (batch 24): Dash, Spectacle, Surge, Prowl, Emerge, Warp, Bestow; MayFlashCost (cast as though it had flash)
  if ((zone === 'hand' || zone === 'command' || grant?.onlyAlt) && !obj.faceDown && d.faces[0] && !d.faces[0].types.cardTypes.includes('Land')) {
    const f = d.faces[0];
    const ti = g.s.turnInfo;
    for (const k of kwsOf(f)) {
      const kn = keywordName(k);
      const cost = keywordArg(k).split(':')[0];
      let alt = '';
      let ok = true;
      let timing: CastOption['timing'];
      let costStr = cost;
      if (kn === 'Dash') alt = 'dash';
      else if (kn === 'Prototype') alt = 'prototype';
      else if (kn === 'Awaken') { alt = 'awaken'; costStr = keywordArg(k).split(':')[1] ?? ''; }
      else if (kn === 'Mutate') alt = 'mutate';
      else if (kn === 'Warp') alt = 'warp';
      else if (kn === 'Bestow') alt = 'bestow';
      // Impending N (702.176): a cheaper cost; it arrives with N time counters and isn't a creature until the last is gone
      else if (kn === 'Impending') { alt = 'impending'; costStr = keywordArg(k).split(':')[1] ?? ''; }
      else if (kn === 'Emerge') alt = 'emerge';
      // Spectacle (702.137): if an opponent lost life this turn
      else if (kn === 'Spectacle') { alt = 'spectacle'; ok = g.opponents(player).some((p) => g.player(p).lifeLost > 0); }
      // Surge (702.117): if you or a teammate cast another spell this turn
      else if (kn === 'Surge') { alt = 'surge'; ok = (ti.cast[player] ?? []).length > 0; }
      // Prowl (702.76): if you dealt combat damage to a player this turn with a creature that shares a creature type with it
      else if (kn === 'Prowl') {
        alt = 'prowl';
        const types = new Set(f.types.subtypes);
        ok = (ti.combatDamageDealtBy ?? []).some((id) => {
          const o = g.obj(id) ?? g.s.lki[id]?.obj;
          if (!o || o.controller !== player) return false;
          const c = chars(g, o);
          return c.subtypes.some((st) => types.has(st)) || c.keywords.includes('Changeling');
        }) && Object.values(ti.damageDealtToPlayers ?? {}).some((n) => n > 0);
      }
      // Freerunning (702.173): if you dealt combat damage to a player this turn with an Assassin or a commander
      else if (kn === 'Freerunning') {
        alt = 'freerunning';
        ok = Object.values(ti.damageDealtToPlayers ?? {}).some((n) => n > 0) && (ti.combatDamageDealtBy ?? []).some((id) => {
          const o = g.obj(id) ?? g.s.lki[id]?.obj;
          if (!o || o.controller !== player) return false;
          return !!o.commanderKey || chars(g, o).subtypes.includes('Assassin') || chars(g, o).keywords.includes('Changeling');
        });
      }
      // Sneak (702.190): cast for its sneak cost during the declare blockers step by also returning an unblocked attacker you control
      else if (kn === 'Sneak') {
        alt = 'sneak'; timing = 'instant';
        ok = g.s.step === 'declareBlockers' && !!g.s.combat?.attackers.some((a) => !a.blocked && g.obj(a.id)?.controller === player);
        costStr = `${cost} Return<1/Creature.attacking+unblocked+YouCtrl/unblocked attacker you control>`;
      }
      // Web-slinging: cast for its web-slinging cost by also returning a tapped creature you control to its owner's hand
      else if (kn === 'Web-slinging') { alt = 'webslinging'; costStr = `${cost} Return<1/Creature.tapped+YouCtrl/tapped creature you control>`; }
      // MayFlashCost: "You may cast this spell as though it had flash if you pay {N} more to cast it."
      else if (kn === 'MayFlashCost') { alt = 'flashcost'; timing = 'instant'; costStr = ''; }
      // MayFlashSac (Ward of Lights, Mystic Veil): flash, but cast when a sorcery couldn't be cast, it is sacrificed at the next cleanup step
      else if (kn === 'MayFlashSac') { alt = 'flashsac'; timing = 'instant'; costStr = ''; ok = !sorceryTiming(g, player); }
      // Offering (702.48): cast as though it had flash by sacrificing a permanent of the type; its mana cost reduces this card's cost
      else if (kn === 'Offering') {
        const want = keywordArg(k).split(':')[0];
        const fc0 = filterCtxFor(g, player, obj);
        if (g.battlefieldOf(player).some((o) => matchesFilter(fc0, want.includes('.') ? want : `${want}.YouCtrl`, o) || chars(g, o).subtypes.includes(want))) {
          const pc = parseManaCost(f.manaCost);
          out.push({ obj, faceIndex: 0, alt: 'offering', label: `${f.name} (offering a ${want.toLowerCase()})`, slots: pc.slots, hasX: pc.hasX, extra: null, castFrom: zone, commander: inCommandZone(obj), timing: 'instant' });
        }
        continue;
      }
      if (!alt || !ok || (zone !== 'hand' && zone !== 'command' && alt !== grant?.onlyAlt)) continue;
      if (alt === 'flashcost' || alt === 'flashsac') {
        const extra = parseCosts(alt === 'flashsac' ? '' : keywordArg(k));
        if (extra.unsupported.length || extra.tap || extra.untap) continue;
        const pc = parseManaCost(f.manaCost);
        out.push({ obj, faceIndex: 0, alt, label: alt === 'flashsac' ? `${f.name} (flash: sacrificed at cleanup)` : `${f.name} (as though it had flash)`, slots: [...pc.slots, ...extra.slots], hasX: pc.hasX, extra: extra.parts.length ? extra : null, castFrom: zone, commander: inCommandZone(obj), timing });
        continue;
      }
      const pcs = parseCosts(costStr);
      if (pcs.unsupported.length || pcs.tap || pcs.untap) continue;
      out.push({ obj, faceIndex: 0, alt, label: `${f.name} (${kn.toLowerCase()})`, slots: pcs.slots, hasX: pcs.hasX, extra: pcs.parts.length ? pcs : null, castFrom: zone, commander: inCommandZone(obj), timing });
    }
  }
  // Fuse (702.102): cast both halves of a split card from hand, paying both costs; the right half's effects follow the left's
  if (zone === 'hand' && !obj.faceDown && d.faces.length === 2 && d.faces[0].keywords.includes('Fuse')) {
    const a = parseManaCost(d.faces[0].manaCost), b = parseManaCost(d.faces[1].manaCost);
    out.push({ obj, faceIndex: 0, alt: 'fuse', label: `${d.faces[0].name} // ${d.faces[1].name} (fused)`, slots: [...a.slots, ...b.slots], hasX: a.hasX || b.hasX, extra: null, castFrom: zone, commander: false });
  }
  // Plot (702.170): a plotted card may be cast from exile without paying its mana cost on a later turn, as a sorcery.
  // Warp (702.185): a card exiled by its warp ability may be cast from exile on a later turn.
  if (zone === 'exile' && obj.owner === player && d.faces[0]) {
    const f = d.faces[0];
    if (typeof obj.special?.plotted === 'number' && obj.special.plotted < g.s.turn) out.push({ obj, faceIndex: 0, alt: 'plot', label: `${f.name} (plotted)`, slots: [], hasX: false, extra: null, castFrom: 'exile', commander: false, timing: 'sorcery' });
    if (typeof obj.special?.warpedTurn === 'number' && obj.special.warpedTurn < g.s.turn) {
      const pc = parseManaCost(f.manaCost);
      out.push({ obj, faceIndex: 0, alt: 'warped', label: `${f.name} (from exile)`, slots: pc.slots, hasX: pc.hasX, extra: null, castFrom: 'exile', commander: false });
    }
  }
  // Foretell (702.143): a foretold card may be cast from exile for its foretell cost on a later turn
  if (zone === 'exile' && obj.foretoldTurn !== undefined && obj.foretoldTurn < g.s.turn && obj.owner === player) {
    const f = d.faces[0];
    for (const k of f.keywords) {
      if (keywordName(k) !== 'Foretell') continue;
      const pcs = parseCosts(keywordArg(k));
      if (pcs.unsupported.length) continue;
      out.push({ obj, faceIndex: 0, alt: 'foretell', label: `${f.name} (foretold)`, slots: pcs.slots, hasX: pcs.hasX, extra: pcs.parts.length ? pcs : null, castFrom: 'exile', commander: false });
    }
    // "It becomes foretold. Its foretell cost is its mana cost reduced by {2}" (Ethereal Valkyrie): any card, no Foretell keyword needed
    const red = obj.special?.foretoldReduce as number | undefined;
    if (red && !f.types.cardTypes.includes('Land') && !out.some((o) => o.obj === obj && o.alt === 'foretell')) {
      const cost = (f.manaCost ?? '').replace(/\{(\d+)\}/, (_m, n) => (parseInt(n, 10) - red > 0 ? `{${parseInt(n, 10) - red}}` : ''));
      const pc = parseManaCost(cost);
      out.push({ obj, faceIndex: 0, alt: 'foretell', label: `${f.name} (foretold)`, slots: pc.slots, hasX: pc.hasX, extra: null, castFrom: 'exile', commander: false });
    }
  }
  // Disturb (702.146): cast the back face from the graveyard; if it would go to a graveyard later, exile it instead (ops.moveObject)
  if (zone === 'graveyard' && d.layout === 'transform' && d.faces[1]) {
    for (const k of d.faces[0].keywords) {
      if (keywordName(k) !== 'Disturb') continue;
      const pcs = parseCosts(keywordArg(k));
      if (pcs.unsupported.length) continue;
      out.push({ obj, faceIndex: 1, alt: 'disturb', label: `${d.faces[1].name} (disturb)`, slots: pcs.slots, hasX: pcs.hasX, extra: pcs.parts.length ? pcs : null, castFrom: 'graveyard', commander: false });
    }
  }
  // More Than Meets the Eye (702.162): cast the card converted (its back face) from hand for this cost
  if ((zone === 'hand' || zone === 'command') && d.layout === 'transform' && d.faces[1] && !obj.faceDown) {
    for (const k of d.faces[0].keywords) {
      if (keywordName(k) !== 'More Than Meets the Eye') continue;
      const pcs = parseCosts(keywordArg(k));
      if (pcs.unsupported.length) continue;
      out.push({ obj, faceIndex: 1, alt: 'mtmte', label: `${d.faces[1].name} (converted)`, slots: pcs.slots, hasX: pcs.hasX, extra: pcs.parts.length ? pcs : null, castFrom: zone, commander: inCommandZone(obj) });
    }
  }
  // Flashback
  if (zone === 'graveyard') {
    const f = d.faces[0];
    // printed flashback, plus flashback granted to the card (Snapcaster Mage, Past in Flames: "equal to its mana cost")
    const kws = [...new Set([...f.keywords, ...(obj.faceIndex === 0 ? chars(g, obj).keywords : [])])];
    for (const k of kws) {
      if (keywordName(k) !== 'Flashback') continue;
      const cost = keywordArg(k) || (f.manaCost ?? '').replace(/\{([^}]+)\}/g, ' $1').trim();
      const pcs = parseCosts(cost);
      if (pcs.unsupported.length) continue;
      out.push({ obj, faceIndex: 0, alt: 'flashback', label: `${f.name} (flashback)`, slots: pcs.slots, hasX: pcs.hasX, extra: pcs, castFrom: 'graveyard', commander: false });
    }
    // Beam me up {cost}: cast it from the graveyard for that cost by also returning a creature you control to its owner's hand; it is then exiled
    for (const k of f.keywords) {
      if (keywordName(k) !== 'Beam me up') continue;
      const own = keywordArg(k).split(':')[0] || (f.manaCost ?? '').replace(/\{([^}]+)\}/g, ' $1').trim(); // Scotty: "equal to that spell's mana cost"
      const pcs = parseCosts(`${own} Return<1/Creature.YouCtrl+canBeBeamedUp/creature you control>`);
      if (pcs.unsupported.length) continue;
      out.push({ obj, faceIndex: 0, alt: 'beammeup', label: `${f.name} (beam me up)`, slots: pcs.slots, hasX: pcs.hasX, extra: pcs, castFrom: 'graveyard', commander: false });
    }
    // Escape (702.138): cast it from the graveyard for its escape cost (usually mana plus exiling other cards from your graveyard)
    // Retrace (702.81): cast it from the graveyard by discarding a land card in addition to its other costs
    // Jump-start (702.133): cast it from the graveyard by discarding a card in addition; then exile it
    // Mayhem: "you may cast this card from your graveyard for its mayhem cost if you discarded it this turn"
    const mc0 = parseManaCost(f.manaCost);
    // keywords granted to a card in the graveyard count too (Underworld Breach gives every nonland card escape)
    const gyKeywords = [...f.keywords, ...chars(g, obj).keywords.filter((k) => !f.keywords.includes(k))];
    for (const k of gyKeywords) {
      const kn = keywordName(k);
      let pcs: ParsedCosts | null = null; let alt = ''; let slots: CostSlot[] = []; let hasX = false;
      // "Escape:CardManaCost ExileFromGrave<3/Card.Other/other>": the escape cost is the card's own mana cost plus the exile
      if (kn === 'Escape') { pcs = parseCosts(keywordArg(k).split(':')[0].replace(/\bCardManaCost\b/, (f.manaCost ?? '').replace(/\{([^}]+)\}/g, ' $1').trim())); alt = 'escape'; slots = pcs.slots; hasX = pcs.hasX; }
      else if (kn === 'Retrace') { pcs = parseCosts('Discard<1/Land/land card>'); alt = 'retrace'; slots = mc0.slots; hasX = mc0.hasX; }
      else if (kn === 'Jump-start') { pcs = parseCosts('Discard<1/Card/card>'); alt = 'jumpstart'; slots = mc0.slots; hasX = mc0.hasX; }
      else if (kn === 'Mayhem' && obj.flags.discardedThisTurn) { pcs = parseCosts(keywordArg(k).split(':')[0]); alt = 'mayhem'; slots = pcs.slots; hasX = pcs.hasX; }
      if (!pcs || pcs.unsupported.length || pcs.tap || pcs.untap || f.types.cardTypes.includes('Land')) continue;
      out.push({ obj, faceIndex: 0, alt, label: `${f.name} (${kn.toLowerCase()})`, slots, hasX, extra: pcs.parts.length ? pcs : null, castFrom: 'graveyard', commander: false });
    }
    // Aftermath: the second half of a split card, from the graveyard; exiled afterwards
    if (d.layout === 'split') d.faces.forEach((af, fi) => {
      if (!af.keywords.some((k) => keywordName(k) === 'Aftermath')) return;
      const pc = parseManaCost(af.manaCost);
      out.push({ obj, faceIndex: fi, alt: 'aftermath', label: `${af.name} (aftermath)`, slots: pc.slots, hasX: pc.hasX, extra: null, castFrom: 'graveyard', commander: false });
    });
    // Harmonize (702.180): cast from the graveyard for its harmonize cost, then exile it; castSpell offers the creature tap
    for (const k of f.keywords) {
      if (keywordName(k) !== 'Harmonize') continue;
      const pcs = parseCosts(keywordArg(k));
      if (pcs.unsupported.length || pcs.tap || pcs.untap) continue;
      out.push({ obj, faceIndex: 0, alt: 'harmonize', label: `${f.name} (harmonize)`, slots: pcs.slots, hasX: pcs.hasX, extra: pcs.parts.length ? pcs : null, castFrom: 'graveyard', commander: false });
    }
  }
  return out;
}

function isInstantSpeed(c: Chars, g: G, obj: GameObject, player: PlayerId): boolean {
  return c.types.includes('instant') || hasKeyword(c, 'Flash') || queryStatic(g, 'CastWithFlash', obj, { player });
}

/** The "as though it had flash if ..." this player could cast the card under, if any. */
function flashCondition(g: G, obj: GameObject, player: PlayerId): string | null {
  return FLASH_IF_READ.find((c) => queryStatic(g, 'CastWithFlash', obj, { player, conditional: c })
    && (!c.startsWith('Spell.IsTargeting ') || g.inZone('battlefield').some((o) => matchesFilter(filterCtxFor(g, player, obj), c.slice('Spell.IsTargeting Valid '.length), o)))) ?? null;
}

function faceChars(g: G, obj: GameObject, fi: number): Chars {
  if (obj.faceIndex === fi) return chars(g, obj);
  const d = g.def(obj);
  const f = d!.faces[fi];
  return {
    name: f.name, manaCost: f.manaCost, cmc: parseManaCost(f.manaCost).cmc, colors: [...f.colors], supertypes: [...f.types.supertypes],
    types: f.types.cardTypes.map((t) => t.toLowerCase()), subtypes: [...f.types.subtypes], power: null, toughness: null, loyalty: null, defense: null,
    keywords: [...f.keywords], abilities: [...f.abilities], triggers: [...f.triggers], statics: [...f.statics], replacements: [...f.replacements], svars: { ...f.svars },
    controller: obj.controller, text: f.oracle, abilitiesLost: false, faceDown: false,
  };
}

export function totalCastSlots(g: G, player: PlayerId, opt: CastOption, x: number, kickerExtra: CostSlot[] = [], targets?: string[], onStack?: Chars): CostSlot[] {
  if (opt.alt === 'free') return setCostFloor(g, player, opt.obj, []);
  let slots = [...opt.slots, ...kickerExtra];
  slots = resolveX(slots, x, x ? xColor(g.face(opt.obj)?.abilities.find((a) => a.kind === 'SP' && a.params.XColor)?.params.XColor) : undefined);
  slots = addGeneric(slots, commanderTax(g, player, opt.obj) + costModifiers(g, player, opt.obj, targets, opt.alt));
  for (const rc of coloredRaises(g, player, opt.obj, targets, opt.alt)) slots = [...slots, ...parseManaCost(rc.trim().split(/\s+/).map((s) => `{${s.replace(/[{}]/g, '')}}`).join('')).slots];
  slots = strikeColors(g, player, opt.obj, slots, targets, opt.alt);
  // the spell's keywords, including ones it only has as a spell ("the next spell you cast has affinity for artifacts")
  const asSpell = onStack ?? asSpellChars(g, player, opt.obj, /Undaunted|Affinity/);
  const granted = opt.alt === 'mayplay' ? (g.s.playGrants ?? []).filter((gr) => gr.player === player && (gr.affinity || gr.undaunted) && gr.objs.includes(opt.obj.id) && playGrantActive(g, gr)).map((gr) => (gr.affinity ? `Affinity:${gr.affinity}` : 'Undaunted')) : [];
  // Undaunted (702.125): costs {1} less for each opponent you have
  if (opt.alt !== 'facedown' && (hasKeyword(asSpell, 'Undaunted') || granted.includes('Undaunted'))) slots = addGeneric(slots, -g.opponents(player).filter((p) => g.player(p).status === 'playing').length);
  // Affinity for X (702.41): costs {1} less for each matching permanent you control
  if (opt.alt !== 'facedown') {
    for (const k of [...asSpell.keywords, ...granted]) {
      if (keywordName(k) !== 'Affinity') continue;
      const fc = filterCtxFor(g, player, opt.obj);
      const n = g.battlefieldOf(player).filter((o) => matchesFilter(fc, keywordArg(k).split(':')[0] || 'Permanent', o)).length;
      slots = addGeneric(slots, -n);
    }
  }
  // ManaConvert (Chromatic Orrery, Mycosynth Lattice...): "spend mana as though it were mana of any color/type": coloured and colourless
  // symbols of the cost are paid like generic mana
  const conv = opt.alt !== 'facedown' ? opt.anyMana ?? manaAsAnyType(g, player, opt.obj) : null;
  if (conv) slots = slots.map((sl) => (sl.t === 'color' || (conv === 'type' && sl.t === 'colorless') ? { t: 'generic' as const, n: 1 } : sl));
  // "You may spend white mana as though it were mana of any color" (False Dawn)
  else if (opt.alt !== 'facedown' && activeStatics(g, 'ManaConvert').some((sc) => sc.st.params.ManaConversion === 'White->AnyColor' && (sc.st.params.ValidPlayer === undefined || matchesFilter(staticFc(sc), sc.st.params.ValidPlayer, player)))) {
    slots = slots.map((sl): CostSlot => (sl.t === 'color' && sl.c !== 'W' ? { t: 'hybrid', opts: [sl.c, 'W'] } : sl));
  }
  return setCostFloor(g, player, opt.obj, slots);
}

/** "Each spell that would cost less than three mana costs three" (Trinisphere, Mode$ SetCost): applied after every other change. */
function setCostFloor(g: G, player: PlayerId, obj: GameObject, slots: CostSlot[]): CostSlot[] {
  let floor = 0;
  for (const sc of activeStatics(g, 'SetCost')) {
    const p = sc.st.params;
    if (p.RaiseTo !== 'True' || (p.ValidCard && !matchesFilter(staticFc(sc), p.ValidCard, obj))) continue;
    floor = Math.max(floor, parseInt(p.Amount ?? '0', 10) || 0);
  }
  if (!floor) return slots;
  const total = slots.reduce((a, sl) => a + (sl.t === 'generic' ? sl.n : sl.t === 'x' ? 0 : sl.t === 'twobrid' ? 2 : 1), 0);
  return total < floor ? addGeneric(slots.map((x) => ({ ...x })), floor - total) : slots;
}

function manaAsAnyType(g: G, player: PlayerId, obj: GameObject): 'color' | 'type' | null {
  let best: 'color' | 'type' | null = null;
  for (const sc of activeStatics(g, 'ManaConvert')) {
    const p = sc.st.params;
    if (!/^AnyType->Any(Color|Type)$/.test(p.ManaConversion ?? '') || p.Optional === 'True') continue;
    if (p.ValidPlayer !== undefined && !matchesFilter(staticFc(sc), p.ValidPlayer, player)) continue;
    if (p.ValidSA && !p.ValidSA.split(',').includes('Spell') && !p.ValidSA.split(',').some((x) => x.startsWith('Spell'))) continue;
    if (p.ValidCard && !matchesFilter(staticFc(sc), p.ValidCard, obj)) continue;
    best = p.ManaConversion!.endsWith('Type') ? 'type' : best ?? 'color';
  }
  return best;
}

type PayKind = 'Convoke' | 'Delve' | 'Improvise';
/** Resources that can pay generic (and, for convoke, colored) mana: tap creatures / tap artifacts / exile graveyard cards. */
function resourceCandidates(g: G, player: PlayerId, kind: PayKind, source: GameObject): GameObject[] {
  if (kind === 'Delve') return g.inZone('graveyard', player);
  const fc = filterCtxFor(g, player, source);
  return g.battlefieldOf(player).filter((o) => !o.tapped && matchesFilter(fc, kind === 'Convoke' ? 'Creature' : 'Artifact', o));
}
function payKindsOf(c: Chars): PayKind[] {
  const out: PayKind[] = [];
  for (const k of ['Convoke', 'Delve', 'Improvise'] as const) if (hasKeyword(c, k)) out.push(k);
  return out;
}
/** Keyword grants from resolved effects ("the next spell you cast has ...") that reach this spell. */
function spellGrantsFor(g: G, player: PlayerId, spell: GameObject) {
  const fc = filterCtxFor(g, player, undefined);
  return (g.s.nextSpellGrants ?? []).filter((x) => x.controller === player && (x.forever || x.turn === g.s.turn) && matchesFilter(fc, x.filter, spell));
}
/** "Creature spells you cast have blitz / convoke" (Henzie, Chief Engineer) is only true once the card is a spell: look at it as one. */
const ANY_MANA_COUNTERS = /^As an additional cost to cast creature spells, you may pay any amount of mana/;
function asSpellChars(g: G, player: PlayerId, o: GameObject, kw: RegExp): Chars {
  const granted = (g.s.nextSpellGrants ?? []).some((x) => x.controller === player && (x.forever || x.turn === g.s.turn) && x.keywords.some((k) => kw.test(k)));
  if (o.zone === 'stack' || (!granted && !activeStatics(g, 'Continuous').some((sc) => sc.st.params.AffectedZone === 'Stack' && kw.test(sc.st.params.AddKeyword ?? '')))) return chars(g, o);
  const probe: GameObject = { ...o, id: `${o.id}~cast`, zone: 'stack', controller: player, cast: { from: o.zone, x: 0, kicked: 0, manaSpent: 0, colorsSpent: [] } };
  g.s.objects[probe.id] = probe;
  try {
    g.charCache.delete(probe.id);
    const c = structuredClone(chars(g, probe));
    for (const gr of spellGrantsFor(g, player, probe)) c.keywords.push(...gr.keywords);
    return c;
  } finally { delete g.s.objects[probe.id]; g.charCache.delete(probe.id); }
}
/** Upper bound of generic mana that convoke / delve / improvise could pay (used for affordability checks only). */
function potentialResourceReduction(g: G, player: PlayerId, obj: GameObject, c: Chars): number {
  let n = 0;
  for (const k of payKindsOf(c)) n += resourceCandidates(g, player, k, obj).length;
  return n;
}
/** Optimistic cost for the "can I cast this" check: convoke can also pay colored symbols (the exact split is chosen at payment). */
/** "You may pay 2 life; those spells cost {U} less" (the Defilers): permanents offering an optional cost to other spells. */
function defilers(g: G, player: PlayerId, obj: GameObject): StaticCtx[] {
  return activeStatics(g, 'OptionalCost').filter((sc) => sc.source.id !== obj.id && sc.st.params.ReduceColor && sc.st.params.ValidCard !== 'Card.Self'
    && (sc.st.params.Activator !== 'You' || sc.controller === player) && matchesFilter(staticFc(sc), sc.st.params.ValidCard ?? 'Card', obj));
}
/** Removes one mana symbol of that colour, if the cost has one (the reduction never touches generic mana). */
function strikeOne(slots: CostSlot[], color: string): CostSlot[] {
  const i = slots.findIndex((sl) => sl.t === 'color' && sl.c === color);
  return i < 0 ? slots : [...slots.slice(0, i), ...slots.slice(i + 1)];
}

function reduceForAffordability(g: G, player: PlayerId, o: GameObject, slots: CostSlot[]): CostSlot[] {
  // "costs {1} less for each creature it targets" (Battlefield Thaumaturge): a spell that can only target creatures has at
  // least one such target, so it counts when asking whether the spell can be paid for
  const printed = g.face(o).abilities.find((x) => x.kind === 'SP' && x.params.ValidTgts);
  if (printed && printed.params.ValidTgts.split(',').every((t) => t.startsWith('Creature'))) {
    for (const sc of activeStatics(g, 'ReduceCost')) {
      if (sc.st.params.Relative === 'True' && /^TargetedObjects/.test(sc.svars[sc.st.params.Amount ?? ''] ?? '') && matchesFilter(staticFc(sc), sc.st.params.ValidCard ?? 'Card', o)) slots = addGeneric(slots.map((x) => ({ ...x })), -1);
    }
  }
  const c = asSpellChars(g, player, o, /Convoke|Delve|Improvise/);
  const kinds = payKindsOf(c);
  if (!kinds.length) return slots;
  let out = addGeneric(slots, -potentialResourceReduction(g, player, o, c));
  if (kinds.includes('Convoke')) {
    let left = Math.max(0, resourceCandidates(g, player, 'Convoke', o).length - slots.reduce((a, s) => a + (s.t === 'generic' ? s.n : 0), 0));
    out = out.filter((s) => { if (s.t === 'color' && left > 0) { left--; return false; } return true; });
  }
  return out;
}
function slotCount(slots: CostSlot[]): number {
  let n = 0;
  for (const s of slots) n += s.t === 'generic' ? s.n : s.t === 'x' ? 0 : 1;
  return n;
}
/** The fewest cards that must pay with `kind` before the mana this player has covers the rest (0 when no number is enough, so nothing is forced on a wrong guess). */
function leastResources(g: G, player: PlayerId, obj: GameObject, c: Chars, slots: CostSlot[], kind: PayKind, max: number): number {
  if (payKindsOf(c).length > 1) return 0; // another keyword can still pay for the rest
  for (let n = 0; n <= max; n++) {
    const generic = slots.reduce((a, s) => a + (s.t === 'generic' ? s.n : 0), 0);
    let rest = addGeneric(slots, -Math.min(n, generic));
    let left = kind === 'Convoke' ? n - generic : 0;
    rest = rest.filter((s) => { if (s.t === 'color' && left > 0) { left--; return false; } return true; });
    if (canAffordSlots(g, player, rest, undefined, obj)) return n;
  }
  return 0;
}
/** Let the player pay part of the cost with convoke / delve / improvise (601.2h). Returns the remaining slots, or null when cancelled. */
function* payWithResources(g: G, player: PlayerId, obj: GameObject, c: Chars, slots: CostSlot[], label: string): Gen<CostSlot[] | null> {
  let cur = slots;
  for (const kind of payKindsOf(c)) {
    const cands = resourceCandidates(g, player, kind, obj);
    const room = slotCount(cur);
    if (!cands.length || room <= 0) continue;
    const verb = kind === 'Delve' ? 'exile from your graveyard' : 'tap';
    const max = Math.min(room, cands.length);
    // without enough mana for the rest the spell could not be paid for any more, so say how many cards it takes
    const min = leastResources(g, player, obj, c, cur, kind, max);
    const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player, prompt: `${kind} for ${label}: choose cards to ${verb} (each pays for {1}${kind === 'Convoke' ? ' or one mana of its color' : ''})${min ? `. You need at least ${min}, because your mana does not cover the rest` : ''}`, sourceId: obj.id, from: cands.map((o) => o.id), min, max, cancellable: true };
    if (resp.kind === 'cancel') return null;
    const chosen = resp.kind === 'cards' ? resp.cards.slice(0, room).map((id) => g.mustObj(id)) : [];
    for (const o of chosen) {
      if (kind === 'Delve') { yield* moveObject(g, o.id, 'exile', { cause: 'delve' }); cur = addGeneric(cur, -1); continue; }
      const oc = chars(g, o);
      tapObject(g, o, true);
      if (kind === 'Convoke') { const sp = (obj.special ??= {}); sp.convoked = [...(typeof sp.convoked === 'string' && sp.convoked ? sp.convoked.split(',') : []), o.id].join(','); } // "each creature that convoked it" (Venerated Loxodon, Lethal Scheme)
      if (kind === 'Convoke') {
        const i = cur.findIndex((s) => s.t === 'color' && oc.colors.includes(s.c));
        if (i >= 0) { cur = cur.filter((_, j) => j !== i); continue; }
      }
      cur = addGeneric(cur, -1);
    }
  }
  return cur;
}

/**
 * Non-mana additional costs written into the spell's own Cost$ ("As an additional cost to cast this spell, discard a card / sacrifice a
 * creature": Tormenting Voice, Village Rites, Deadly Dispute, Fling). The mana part comes from the mana cost (or the alternative cost); these
 * parts are paid on top of whichever cost is used (601.2f). Before this they were never paid.
 */
export function spellAdditionalParts(face: CardFace | Chars): ParsedCosts | null {
  const sp = face.abilities.find((a) => a.kind === 'SP');
  if (!sp?.params.Cost) return null;
  const pc = parseCosts(sp.params.Cost);
  if (!pc.parts.length) return null;
  return { ...pc, manaText: '', slots: [], hasX: false, tap: false, untap: false };
}

/** Spell abilities root for a face (first SP) or a synthetic permanent-spell marker. */
export function spellRoot(face: CardFace | Chars): ScriptAbility {
  const sp = face.abilities.find((a) => a.kind === 'SP');
  // "SP$ PermanentCreature | Cost$ 2 W tapXType<...>": a permanent spell whose line only carries extra costs (paid via spellAdditionalParts)
  if (sp && /^Permanent(Creature|Noncreature)$/.test(sp.api)) return { kind: 'SP', api: '__Permanent', params: {}, raw: '' };
  if (sp) return sp;
  // an instant or sorcery with haunt: its spell ability is the haunt effect itself
  const hk = (face.keywords ?? []).map((k) => /^Haunt:(\w+)$/.exec(k)?.[1]).find(Boolean);
  const hs = hk ? face.svars?.[hk] : undefined;
  if (hs) { const h = parseInlineScript(hs.replace(/^DB\$/, 'SP$'), 'SP'); if (h) return h; }
  return { kind: 'SP', api: '__Permanent', params: {}, raw: '' };
}

function auraSpec(c: Chars): string | null {
  if (!c.subtypes.includes('Aura')) return null;
  for (const k of c.keywords) if (keywordName(k) === 'Enchant') return keywordArg(k).split(':')[0] || 'Permanent';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Legal actions
// ---------------------------------------------------------------------------------------------------------------
export interface ActionAux {
  action: LegalAction;
  kind: 'pass' | 'playLand' | 'cast' | 'activate' | 'special';
  objId?: ObjectId;
  faceIndex?: number;
  alt?: string;
  abIdx?: number;
  optionKey?: number; // index into cast options for obj
  until?: 'stackResolves' | 'groupResolves' | 'endOfTurn' | 'myTurn';
  /** a special action given by an effect (effectAbilities.ts) */
  effectId?: number;
}

/** The run of interchangeable items on top of the stack, next to resolve first (five triggers of the same card, aimed the same way). */
export function topStackGroup(stack: readonly StackItem[]): StackItem[] {
  const key = (it: StackItem) => JSON.stringify([it.kind, it.sourceName, it.controller, it.text, it.x, it.modes, it.alt ?? '', !!it.manual, it.targets]);
  const out: StackItem[] = [];
  for (let i = stack.length - 1; i >= 0; i--) {
    if (out.length && key(stack[i]!) !== key(out[0]!)) break;
    out.push(stack[i]!);
  }
  return out;
}

export function legalActions(g: G, player: PlayerId): ActionAux[] {
  const s = g.s;
  const out: ActionAux[] = [];
  let n = 0;
  const id = () => `a${n++}`;
  const p = g.player(player);
  out.push({ kind: 'pass', action: { id: id(), type: 'pass', label: 'Pass priority' } });
  // yields
  if (s.stack.length > 0) out.push({ kind: 'pass', until: 'stackResolves', action: { id: id(), type: 'pass', label: 'Pass until stack resolves', until: 'stackResolves' } });
  out.push({ kind: 'pass', until: 'endOfTurn', action: { id: id(), type: 'pass', label: 'Pass until end of turn', until: 'endOfTurn' } });
  if (s.activePlayer !== player) out.push({ kind: 'pass', until: 'myTurn', action: { id: id(), type: 'pass', label: 'Pass until my turn', until: 'myTurn' } });

  const landOk = canPlayLandNow(g, player);
  // hand
  for (const o of g.inZone('hand', player)) {
    const d = g.def(o);
    if (!d) continue;
    if (landOk && !queryStatic(g, 'CantPlayLand', player, { card: o })) {
      for (let fi = 0; fi < (d.layout === 'modal_dfc' ? d.faces.length : 1); fi++) {
        const f = d.faces[fi];
        if (f?.types.cardTypes.includes('Land')) {
          out.push({ kind: 'playLand', objId: o.id, faceIndex: fi, action: { id: id(), type: 'playLand', card: o.id, faceIndex: fi, label: `Play ${f.name}` } });
        }
      }
    }
  }
  const grants = mayPlayGrants(g, player);
  const granted = [...grants.keys()].map((id) => g.obj(id)).filter((o): o is GameObject => !!o && (o.zone !== 'hand' || o.owner !== player) && o.zone !== 'command');
  if (landOk) {
    for (const o of granted) {
      if (queryStatic(g, 'CantPlayLand', player, { card: o })) continue;
      const f = g.def(o)?.faces[0];
      if (f?.types.cardTypes.includes('Land') && !o.isToken) out.push({ kind: 'playLand', objId: o.id, faceIndex: 0, action: { id: id(), type: 'playLand', card: o.id, faceIndex: 0, label: `Play ${f.name} (from ${o.zone})` } });
    }
  }
  const castable = [...new Set([...g.inZone('hand', player), ...g.inZone('command', player), ...g.inZone('graveyard', player), ...g.inZone('exile', player).filter((o) => o.onAdventure || o.foretoldTurn !== undefined || o.special?.plotted !== undefined || o.special?.warpedTurn !== undefined), ...granted])];
  const splitSecond = splitSecondActive(g);
  /** `from`: the prepared creature this spell belongs to; the action is offered on it */
  const offerCasts = (o: GameObject, from?: GameObject): void => {
    const opts = signatureWaits(g, player, o) ? [] : castOptionsFor(g, player, o);
    for (let oi = 0; oi < opts.length; oi++) {
      const opt = opts[oi];
      const fc = faceChars(g, o, opt.faceIndex);
      const instant = opt.timing === 'instant' || (opt.timing !== 'sorcery' && isInstantSpeed(fc, g, o, player));
      if (!instant && !sorceryTiming(g, player) && (opt.timing === 'sorcery' || !flashCondition(g, o, player))) continue;
      { const sp = fc.abilities.find((a) => a.kind === 'SP'); if (sp && !phaseRestrictionOk(g, sp.params)) continue; }
      if (g.player(player).epic?.length || queryStatic(g, 'CantBeCast', o, { player })) continue;
      let slots0 = totalCastSlots(g, player, opt, 0);
      if (opt.alt !== 'facedown') slots0 = reduceForAffordability(g, player, o, slots0);
      if (opt.alt === 'harmonize') slots0 = addGeneric(slots0, -Math.max(0, ...g.battlefieldOf(player).filter((c) => !c.tapped && chars(g, c).types.includes('creature')).map((c) => chars(g, c).power ?? 0)));
      // X spells: assume X=0 for affordability
      // "costs {2} less to cast if it's bargained": affordable that way counts, when there is something to sacrifice
      if (!canAffordSlots(g, player, slots0, undefined, o) && hasKeyword(chars(g, o), 'Bargain') && g.battlefieldOf(player).some((x) => matchesFilter(filterCtxFor(g, player, o), 'Artifact,Enchantment,Card.token', x))) {
        const had = o.special;
        o.special = { ...had, bargaining: true };
        slots0 = totalCastSlots(g, player, opt, 0);
        if (had) o.special = had; else delete o.special;
      }
      if (!canAffordSlots(g, player, slots0, undefined, o)) {
        const reduced = opt.alt === 'facedown' ? slots0 : defilers(g, player, o).filter((sc) => canPayParts(g, player, o, parseCosts(sc.st.params.Cost))).reduce((s, sc) => strikeOne(s, sc.st.params.ReduceColor!), slots0);
        if (reduced.length === slots0.length || !canAffordSlots(g, player, reduced, undefined, o)) continue;
      }
      // extra costs
      if (opt.extra && !canPayParts(g, player, o, opt.extra)) continue;
      const addl = opt.alt === 'facedown' ? null : addedCostParts(g, player, o, fc, undefined, opt.alt);
      if (addl && (addl.unsupported.length || !canPayParts(g, player, o, addl))) continue;
      // targets must exist for required target abilities
      if (!hasLegalTargetsToCast(g, player, o, opt, fc)) continue;
      const tax = commanderTax(g, player, o);
      const label = opt.commander ? `Cast ${opt.label} from command zone` : `Cast ${opt.label}`;
      const cost = slotsToText(slots0) + (opt.hasX ? ' + X' : '');
      out.push({
        kind: 'cast', objId: from?.id ?? o.id, faceIndex: opt.faceIndex, alt: opt.alt, optionKey: oi,
        action: { id: id(), type: 'cast', card: from?.id ?? o.id, faceIndex: opt.faceIndex, alt: opt.alt ?? (opt.commander ? 'commander' : undefined), label, costText: cost + (tax ? ` (incl. {${tax}} tax)` : '') },
      });
    }
  };
  if (!splitSecond) for (const o of castable) offerCasts(o);
  // activated abilities on battlefield (and hand/graveyard via ActivationZone)
  // "Any player may activate this ability" / "Only your opponents may activate" (Activator$: Xantcha, Oft-Nabbed Goat)
  const othersWithActivator = g.inZone('battlefield').filter((o) => o.controller !== player && !o.phasedOut && activatedAbilities(chars(g, o)).some((a) => a.params.Activator));
  const abilityObjs: GameObject[] = [...g.battlefieldOf(player), ...othersWithActivator, ...g.inZone('hand', player), ...g.inZone('graveyard', player), ...g.inZone('exile', player), ...g.inZone('command', player)];
  for (const o of abilityObjs) {
    if (o.phasedOut) continue;
    const c = chars(g, o);
    const abs = activatedAbilities(c);
    for (let i = 0; i < abs.length; i++) {
      const ab = abs[i];
      if (!canActivate(g, player, o, c, ab, i)) continue;
      const pc = parseCosts(ab.params.Cost);
      const label = abilityLabel(g, o, ab);
      out.push({
        kind: 'activate', objId: o.id, abIdx: i,
        action: { id: id(), type: 'activate', card: o.id, ability: i, label, costText: costTextOf(ab, pc), isManaAbility: isManaAbility(ab) },
      });
    }
  }
  // special actions: turn a face-down permanent face up (116.2b)
  for (const o of g.battlefieldOf(player)) {
    if (!o.faceDown || o.phasedOut) continue;
    const opts = faceUpCosts(g, o, player);
    for (let i = 0; i < opts.length; i++) {
      const pcs = opts[i].pc;
      if (pcs.unsupported.length || !canPayParts(g, player, o, pcs, 0)) continue;
      if (pcs.slots.length && !canAffordSlots(g, player, pcs.slots)) continue;
      out.push({
        kind: 'special', objId: o.id, abIdx: i,
        action: { id: id(), type: 'special', card: o.id, special: 'turnFaceUp', label: `Turn ${g.def(o)?.faces[0]?.name ?? 'creature'} face up`, costText: opts[i].text },
      });
    }
  }
  // Planechase: roll the planar die (901.9), costs {N} where N = rolls already made this turn
  if (canRollPlanarDie(g, player) && g.s.priority === player) {
    const n = planarDieCost(g);
    const slots = n ? parseManaCost(`{${n}}`).slots : [];
    if (!slots.length || canAffordSlots(g, player, slots)) {
      out.push({
        kind: 'special', objId: g.s.variant!.plane!, abIdx: -1,
        action: { id: id(), type: 'special', card: g.s.variant!.plane!, special: 'planarDie', label: 'Roll the planar die', costText: n ? `{${n}}` : 'Free' },
      });
    }
  }
  void p;
  out.push(...effectAbilityActions(g, player, id));
  // the spells of prepared creatures: each is a copy in exile, cast like any other spell
  if (!splitSecond) for (const o of g.battlefieldOf(player)) {
    const copy = o.special?.prepared && !o.phasedOut ? preparedCard(g, o, player) : null;
    if (!copy) continue;
    s.objects[copy.id] = copy;
    forcedPlay.objId = copy.id; forcedPlay.free = false; forcedPlay.alt = 'prepared';
    try { offerCasts(copy, o); } finally {
      forcedPlay.objId = null; forcedPlay.alt = undefined;
      delete s.objects[copy.id]; g.charCache.delete(copy.id);
    }
  }
  // last, so the ids of every other action stay as they were
  const group = topStackGroup(s.stack).length;
  if (group > 1) out.push({ kind: 'pass', until: 'groupResolves', action: { id: id(), type: 'pass', label: `Let all ${group} resolve`, until: 'groupResolves', count: group } });
  return out;
}

interface FaceUpOption { pc: ParsedCosts; text: string; megamorph: boolean }
/** Costs to turn a face-down permanent face up (Morph / Megamorph / Disguise keywords of its real face). */
function faceUpCosts(g: G, o: GameObject, player: PlayerId): FaceUpOption[] {
  const out: FaceUpOption[] = [];
  const extra = staticAmount(g, 'RaiseCost', o, { player, morphUp: true }) - staticAmount(g, 'ReduceCost', o, { player, morphUp: true });
  const adj = (pc: ParsedCosts): ParsedCosts => (extra ? { ...pc, slots: addGeneric(pc.slots, extra) } : pc);
  const f = g.face(o);
  for (const k of f.keywords) {
    const n = keywordName(k);
    if (n !== 'Morph' && n !== 'Megamorph' && n !== 'Disguise') continue;
    const cost = keywordArg(k);
    const pc = adj(parseCosts(cost));
    out.push({ pc, text: extra ? slotsToText(pc.slots) : pc.manaText || cost, megamorph: n === 'Megamorph' });
  }
  // 701.40b: a manifested creature card can be turned face up for its mana cost
  if (o.manifested && f.types.cardTypes.includes('Creature') && f.manaCost) {
    const cost = (f.manaCost.match(/\{([^}]+)\}/g) ?? []).map((x) => x.slice(1, -1).replace('/', '')).join(' ');
    const pc = parseCosts(cost);
    if (!pc.unsupported.length) out.push({ pc, text: pc.manaText || f.manaCost, megamorph: false });
  }
  return out;
}

/** Perform a special action (turn face up). Costs are paid first; cancelling restores the pre-action state. */
export function* performSpecial(g: G, player: PlayerId, act: ActionAux): Gen<boolean> {
  if (act.effectId !== undefined) return yield* performEffectAbility(g, player, act.effectId, act.abIdx ?? 0);
  if (act.abIdx === -1) {
    if (!canRollPlanarDie(g, player)) return false;
    const n = planarDieCost(g);
    if (n) {
      const snap = structuredClone(g.s);
      const spent = yield* payManaSlots(g, player, parseManaCost(`{${n}}`).slots, g.obj(act.objId!), true, 'Roll the planar die');
      if (spent === null) { restoreSnapshot(g, snap); return false; }
    }
    yield* rollPlanarDie(g, player);
    return true;
  }
  const o = g.obj(act.objId!);
  if (!o || !o.faceDown || o.controller !== player) return false;
  const opt = faceUpCosts(g, o, player)[act.abIdx ?? 0];
  if (!opt) return false;
  const snap = structuredClone(g.s);
  const ctx = ctxForSource(g, o, g.face(o).svars);
  ctx.controller = player;
  const scratch: Record<string, unknown> = {};
  if (!(yield* payParts(g, player, o, opt.pc, 0, ctx, scratch, true))) { restoreSnapshot(g, snap); return false; }
  if (opt.pc.slots.length) {
    const spent = yield* payManaSlots(g, player, opt.pc.slots, o, true, g.face(o).name);
    if (spent === null) { restoreSnapshot(g, snap); return false; }
  }
  const cur = g.mustObj(o.id);
  cur.faceDown = false;
  g.touch();
  g.log(`${g.pn(player)} turns ${g.r(cur)} face up.`, { kind: 'action', player });
  if (opt.megamorph) addCounters(g, { kind: 'object', id: cur.id }, 'P1P1', 1);
  yield* turnedFaceUp(g, cur);
  emit(g, { type: 'TurnFaceUp', card: cur.id, player });
  return true;
}

/** "Put a counter on it; Destroy target creature" for a modal ability: its chosen modes, or all of them while it is only on offer. */
function modesText(svars: Record<string, string>, ab: ScriptAbility, modes?: string[]): string | undefined {
  if (ab.api !== 'Charm') return undefined;
  const names = modes ?? (ab.params.Choices ?? '').split(',').map((n) => n.trim());
  const texts = names.map((n) => svarAbility(svars, n)?.params.SpellDescription).filter(Boolean);
  if (!texts.length) return undefined;
  return modes ? texts.join(' ') : `Choose ${ab.params.CharmNum && ab.params.CharmNum !== '1' ? 'modes' : 'one'}: ${texts.map((x) => x!.replace(/\.$/, '')).join(' / ')}`;
}

function abilityLabel(g: G, o: GameObject, ab: ScriptAbility): string {
  const d = ab.params.SpellDescription ?? ab.params.StackDescription ?? modesText(chars(g, o).svars, ab) ?? ab.api;
  return `${g.nameOf(o)}: ${cleanText(d, { name: g.nameOf(o), base: ab.params.SpellDescription }).slice(0, ab.api === 'Charm' ? 240 : 120).replace(/\{[^}]*$/, '')}`;
}
function costTextOf(ab: ScriptAbility, pc: ParsedCosts): string {
  const bits: string[] = [];
  if (pc.manaText) bits.push(pc.manaText);
  if (pc.tap) bits.push('{T}');
  for (const p of pc.parts) bits.push(p.t === 'life' ? `Pay ${p.n} life` : p.t === 'sac' ? 'Sacrifice' : p.t === 'discard' ? 'Discard' : p.raw);
  return bits.join(', ') || '0';
}

function hasLegalTargetsToCast(g: G, player: PlayerId, o: GameObject, opt: CastOption, fc: Chars): boolean {
  const face = faceFor(g, o, opt.faceIndex);
  if (!face) return false;
  const root = spellRoot(face);
  if (root.api === 'Charm') return true;
  const ctx = ctxFor(g, { controller: player, source: o, svars: face.svars });
  const needs = collectNeeds(ctx, root);
  const aura = opt.alt === 'bestow' ? 'Creature' : opt.alt === 'mutate' ? 'Creature.nonHuman+YouOwn' : auraSpec(fc);
  if (aura && root.api === '__Permanent') {
    const ab = auraTargetAbility(aura);
    needs.push(...collectNeeds(ctx, ab));
  }
  return needs.every((n) => n.legal.length >= n.min);
}

/** ActivationPhases$ (steps or ranges like "Upkeep->Declare Blockers") and ActivationFirstCombat$, for abilities and spells (Berserk). */
export function phaseRestrictionOk(g: G, p: Record<string, string>): boolean {
  const s = g.s;
  if (p.ActivationPhases) {
    const names = p.ActivationPhases.split(',').map((x) => x.trim().toLowerCase().replace(/[^a-z0-9>-]/g, ''));
    const stepName = s.step.toLowerCase();
    const aliases: Record<string, string[]> = { main1: ['main1'], main2: ['main2'], beginCombat: ['begincombat'], declareAttackers: ['declareattackers'], declareBlockers: ['declareblockers'], upkeep: ['upkeep'], draw: ['draw'], end: ['end', 'endofturn'], combatDamage: ['combatdamage'], firstStrikeDamage: ['firststrikedamage', 'combatdamage'], endCombat: ['endcombat'] };
    const mine = aliases[s.step] ?? [stepName];
    // ranges like "Upkeep->Declare Blockers" (Berserk, Loyal Retainers): any step from the first to the last
    const ORDER = ['untap', 'upkeep', 'draw', 'main1', 'begincombat', 'declareattackers', 'declareblockers', 'firststrikedamage', 'combatdamage', 'endcombat', 'main2', 'end', 'cleanup'];
    const at = ORDER.indexOf(stepName.toLowerCase());
    const inRange = (n: string) => {
      const [a, b] = n.split('->').map((x) => ORDER.indexOf(x === 'endofturn' ? 'end' : x));
      return a >= 0 && b >= 0 && at >= a && at <= b;
    };
    if (!names.some((n) => (n.includes('->') ? inRange(n) : mine.includes(n)))) return false;
  }
  // "Cast this spell only during combat after blockers are declared" (Chaotic Strike, Aleatory)
  if (p.ActivationAfterBlockers === 'True' && !(s.combat?.blockersDeclared)) return false;
  // "Activate only before the first combat ends / during the first combat" (ActivationFirstCombat$: Berserk, Loyal Retainers)
  if (p.ActivationFirstCombat === 'True' && (s.turnInfo.tally?.combats ?? 0) > 1) return false;
  return true;
}

/**
 * Everything that says whether an ability may be activated at all (zone, controller, timing, limits, "activate only if ..."), apart
 * from paying its cost. Auto pay and the cast highlight read mana abilities through this too (Mox Jasper without a Dragon).
 */
export function activationAllowed(g: G, player: PlayerId, o: GameObject, c: Chars, ab: ScriptAbility, idx: number): boolean {
  const p = ab.params;
  const s = g.s;
  // Forecast (702.57): from your hand, only during your upkeep and only once each turn
  if (p.Forecast === 'True' && (s.step !== 'upkeep' || s.activePlayer !== player || (s.abilityUses[`act:${o.id}:${idx}@${s.turn}`] ?? 0) >= 1)) return false;
  const zones = ((p.ActivationZone ?? (p.Forecast === 'True' ? 'Hand' : 'Battlefield')) + (p.AdditionalActivationZone ? `,${p.AdditionalActivationZone}` : '')).toLowerCase().split(',').map((z) => z.trim());
  if (!zones.includes(o.zone)) return false;
  if (p.Activator) {
    if (o.zone !== 'battlefield' || !matchesFilter(filterCtxFor(g, o.controller, o, c.svars), p.Activator, player)) return false;
  } else {
    if (o.zone === 'battlefield' && o.controller !== player) return false;
    if (o.zone !== 'battlefield' && o.owner !== player) return false;
  }
  if (queryStatic(g, 'CantBeActivated', o, { player, ability: ab })) return false;
  // detained (701.35) and similar: "its activated abilities can't be activated" (mana abilities included)
  if (o.zone === 'battlefield' && c.keywords.includes("CARDNAME's activated abilities can't be activated.")) return false;
  const pc = parseCosts(p.Cost);
  if (pc.unsupported.length) return false;
  const mana = isManaAbility(ab);
  if (!mana && splitSecondActive(g)) return false;
  // timing
  if (!mana) {
    const loyalty = pc.parts.some((x) => (x.t === 'subCounter' || x.t === 'addCounter') && x.counter === 'LOYALTY');
    if (p.SorcerySpeed === 'True' || loyalty || p.Planeswalker === 'True') {
      if (!sorceryTiming(g, player) && !queryStatic(g, 'CastWithFlash', o, { player, ability: ab })) return false;
    }
    if (loyalty && (s.abilityUses[`pw:${o.id}@${s.turn}`] ?? 0) >= (queryStatic(g, 'NumLoyaltyAct', o) ? 2 : 1)) return false;
  }
  if (p.PlayerTurn === 'True' && s.activePlayer !== player && !(p.Foretold === 'True' && queryStatic(g, 'ForetellAnyTurn', player))) return false;
  if (p.OpponentTurn === 'True' && s.activePlayer === player) return false;
  if (!phaseRestrictionOk(g, p)) return false;
  // Power-up (702.183): activate only once (for this object); costs less by its mana cost if it entered this turn
  const more = (kind: string) => queryStatic(g, 'Activations', o, { player, kind });
  if (p.PowerUp === 'True' && (s.abilityUses[`pu:${o.id}:${idx}`] ?? 0) >= (more('PowerUp') ? 2 : 1)) return false;
  // Exhaust (702.177): activate each exhaust ability only once (for this object)
  if (p.Exhaust === 'True' && (s.abilityUses[`ex:${o.id}:${idx}`] ?? 0) >= 1 && !more('Exhaust')) return false;
  // "Activate only once" (GameActivationLimit$: Duggan, Guardian Archon, Emissary of Grudges)
  if (p.GameActivationLimit && (s.abilityUses[`game:${o.id}:${idx}`] ?? 0) >= (parseInt(p.GameActivationLimit, 10) || 1)) return false;
  // Boast (702.142): activate only if this creature attacked this turn and only once each turn
  if (p.Boast === 'True' && (!s.turnInfo.attacked.includes(o.id) || (s.abilityUses[`act:${o.id}:${idx}@${s.turn}`] ?? 0) >= (more('Boast') ? 2 : 1))) return false;
  if (p.ActivationLimit) {
    const lim = parseInt(p.ActivationLimit, 10);
    if ((s.abilityUses[`act:${o.id}:${idx}@${s.turn}`] ?? 0) >= lim) return false;
  }
  if (p.Threshold || p.Metalcraft) { /* conditions handled below */ }
  const ctx = ctxForSource(g, o, c.svars);
  ctx.controller = player;
  try {
    if (!conditionOk(ctx, p)) return false;
    // "Activation$ Threshold" (Cephalid Coliseum), Metalcraft, Hellbent, Delirium, Blessing, Solved: an ability word's condition
    if (p.Activation && !(p.Activation === 'Solved' ? !!o.special?.solved : conditionOk(ctx, { Condition: p.Activation }))) return false;
  } catch {
    return false;
  }
  return true;
}

export function canActivate(g: G, player: PlayerId, o: GameObject, c: Chars, ab: ScriptAbility, idx: number): boolean {
  if (!activationAllowed(g, player, o, c, ab, idx)) return false;
  const p = ab.params;
  const pc = parseCosts(p.Cost);
  const mana = isManaAbility(ab);
  const ctx = ctxForSource(g, o, c.svars);
  ctx.controller = player;
  if (!canPayParts(g, player, o, pc, 0, ctx)) return false;
  // mana
  if (pc.slots.length) {
    const exclude = new Set<ObjectId>();
    if (pc.tap || pc.parts.some((x) => x.t === 'sac' && x.filter === 'CARDNAME')) exclude.add(o.id);
    const slots = powerUpSlots(g, o, ab, resolveX(pc.slots, 0), player);
    if (!canAffordSlots(g, player, slots, exclude)) return false;
  }
  // targets
  if (p.ValidTgts !== undefined && !mana) {
    const cx = ctxFor(g, { controller: player, source: o, svars: c.svars });
    // "target card with mana value X": X isn't chosen yet, so offer the ability if some value of X would find a target (Gelatinous Cube)
    const anyX = c.svars.X === 'Count$xPaid' && /[.+](cmc|power|toughness)(EQ|LE|GE)X\b/.test(p.ValidTgts);
    const needs = collectNeeds(cx, anyX ? { ...ab, params: { ...p, ValidTgts: p.ValidTgts.replace(/[.+](cmc|power|toughness)(EQ|LE|GE)X\b/g, '') } } : ab);
    if (!needs.every((n) => n.legal.length >= n.min)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Playing a land
// ---------------------------------------------------------------------------------------------------------------
/** Cast the spell of a prepared creature: a copy of it is created in exile and cast from there, and the creature is no longer prepared. */
export function* castPrepared(g: G, player: PlayerId, objId: ObjectId): Gen<boolean> {
  const src = g.obj(objId);
  const spell = src && src.controller === player ? preparedCard(g, src, player) : null;
  if (!spell) return false;
  const before = structuredClone(g.s);
  const copy = newObject(g, { owner: player, controller: player, zone: 'exile', cardId: spell.cardId, faceIndex: spell.faceIndex });
  g.s.lists[player].exile.push(copy.id);
  g.touch();
  const ok = yield* castSpecial(g, player, copy, { alt: 'prepared' });
  if (!ok) {
    // backing out leaves no trace of the copy, object numbering included
    restoreSnapshot(g, before);
    return false;
  }
  // a copy of a card, so it goes nowhere once it has left the stack
  const item = [...g.s.stack].reverse().find((it) => it.kind === 'spell' && it.alt === 'prepared' && it.controller === player);
  if (item) { item.isCopy = true; const so = g.obj(item.id); if (so) so.isToken = true; }
  const now = g.obj(objId); // it may have been sacrificed to pay for the spell
  if (now?.special?.prepared) { delete now.special.prepared; g.log(`${g.r(now)} is no longer prepared.`); }
  g.touch();
  return true;
}

export function* playLand(g: G, player: PlayerId, objId: ObjectId, faceIndex: number): Gen<void> {
  const o = g.mustObj(objId);
  const name = g.def(o)?.faces[faceIndex]?.name ?? g.nameOf(o);
  const limKey = o.zone !== 'hand' ? mayPlayGrants(g, player).get(objId)?.limitKey : undefined;
  const landVia = o.zone !== 'hand' ? mayPlayGrants(g, player).get(objId)?.source : undefined;
  if (limKey) { const t = (g.s.turnInfo.tally ??= {}); t[limKey] = (t[limKey] ?? 0) + 1; }
  const moved = yield* moveObject(g, objId, 'battlefield', { faceIndex, controller: player, cause: 'landPlay', cast: { from: o.zone, x: 0, kicked: 0, manaSpent: 0, colorsSpent: [], ...(landVia ? { via: landVia } : {}) } });
  const p = g.player(player);
  p.landsPlayed++;
  g.s.turnInfo.landsPlayed++;
  g.log(`${g.pn(player)} plays ${moved ? g.r(moved) : name}.`, { kind: 'action', player });
  if (moved) emit(g, { type: 'LandPlayed', card: moved.id, player });
}

/** Overload: the spell's "target X" becomes "each X" (no targets at all, so hexproof and fizzling don't apply). Sub-abilities
 *  that say "Targeted" refer to the same objects. `svars` is rewritten in place. */
export function overloadAbility(root: ScriptAbility, svars: Record<string, string>): ScriptAbility {
  const spec = root.params.ValidTgts;
  if (!spec) return root;
  // a card in a graveyard ("each instant and sorcery card", Mizzix's Mastery) is looked for there, one alternative at a time
  const zone = /^(graveyard|exile|hand)$/i.exec(root.params.TgtZone ?? (root.api === 'ChangeZone' ? root.params.Origin ?? '' : ''))?.[1];
  const prefix = zone ? `Valid${zone[0].toUpperCase()}${zone.slice(1).toLowerCase()} ` : 'Valid ';
  const each = spec.split(',').map((x) => prefix + x.trim()).join(',');
  const params: Record<string, string> = { ...root.params, Defined: each };
  for (const k of ['ValidTgts', 'TgtPrompt', 'TargetMin', 'TargetMax', 'TargetType', 'TgtZone', 'TargetUnique']) delete params[k];
  for (const [k, v] of Object.entries(svars)) if (/\|\s*Defined\$\s*Targeted\s*(\||$)/.test(v)) svars[k] = v.replace(/Defined\$\s*Targeted\b/, `Defined$ ${each}`);
  return { ...root, params };
}

// ---------------------------------------------------------------------------------------------------------------
// Casting a spell (601.2)
// ---------------------------------------------------------------------------------------------------------------
export function* castSpell(g: G, player: PlayerId, objId: ObjectId, optionKey: number): Gen<boolean> {
  const obj0 = g.mustObj(objId);
  const opts = signatureWaits(g, player, obj0) ? [] : castOptionsFor(g, player, obj0);
  const opt = opts[optionKey];
  if (!opt) return false;
  const limKey = opt.limitKey ?? (opt.alt === 'mayplay' || opt.alt === 'free' ? mayPlayGrants(g, player).get(objId)?.limitKey : undefined);
  const viaSrc = opt.alt === 'mayplay' || opt.alt === 'free' ? mayPlayGrants(g, player).get(objId)?.source : undefined;
  const viaExile = !!viaSrc && !!mayPlayGrants(g, player).get(objId)?.exileAfter;
  const snap = structuredClone(g.s);
  const fail = (): boolean => {
    restoreSnapshot(g, snap);
    return false;
  };
  const faceIdx = opt.faceIndex;
  const fromZone = obj0.zone;
  // cast early under a condition: what is chosen below has to keep to it
  const early = opt.timing === undefined && !sorceryTiming(g, player) && !isInstantSpeed(faceChars(g, obj0, faceIdx), g, obj0, player) ? flashCondition(g, obj0, player) : null;
  const wasCommander = opt.commander;
  const cmdKey = obj0.commanderKey, sigKey = obj0.signatureKey;
  const tax = commanderTax(g, player, obj0);
  void tax;
  // 601.2a: move to stack
  const faceDownCast = opt.alt === 'facedown';
  const moved = yield* moveObject(g, objId, 'stack', { faceIndex: faceIdx, controller: player, raw: true, faceDown: faceDownCast });
  if (!moved) return fail();
  moved.controller = player;
  // provisional cast info so "wasCast" statics that grant the spell keywords (Djinn Illuminatus's replicate, Zinnia's offspring) already see it as cast; the real values are set below
  moved.cast = { from: fromZone, x: 0, kicked: 0, alt: opt.alt, manaSpent: 0, colorsSpent: [] };
  // one-shot "the next X spell you cast this turn has <keyword>" grants (Dark Apostle): consumed here so cost keywords and cast triggers see them
  if (g.s.nextSpellGrants?.length) {
    const hits = spellGrantsFor(g, player, moved);
    if (hits.length) {
      g.s.nextSpellGrants = g.s.nextSpellGrants.filter((x) => x.every || !hits.includes(x));
      for (const gr of hits) if (gr.keywords.length) addEffect(g, { controller: player, source: gr.source, duration: 'eot', objs: [moved.id], mods: { addKeywords: gr.keywords } });
    }
  }
  g.touch();
  const face = faceFor(g, moved, faceIdx)!;
  const mc = chars(g, moved);
  let root0 = faceDownCast ? spellRoot({ abilities: [] } as unknown as CardFace) : spellRoot(face);
  const castSvars: Record<string, string> = faceDownCast ? {} : { ...face.svars };
  if (opt.alt === 'overload') root0 = overloadAbility(root0, castSvars);
  const item: StackItem = {
    id: moved.id, kind: 'spell', sourceId: moved.id, sourceName: faceDownCast ? 'Face-down creature' : face.name, controller: player, ability: root0,
    svars: castSvars, targets: {}, x: 0, modes: [],
    alt: faceDownCast ? undefined : opt.alt, kicked: 0, castFrom: fromZone, castInOwnMain: g.s.activePlayer === player && (g.s.step === 'main1' || g.s.step === 'main2'), isCopy: false, text: faceDownCast ? '' : face.oracle, faceIndex: faceIdx,
  };
  g.s.stack.push(item);
  g.touch();
  const ctx = ctxFor(g, { controller: player, source: moved, sourceName: face.name, svars: item.svars, item });
  // Entwine (702.42): choose all modes by paying the entwine cost too (asked before the modes)
  const optSlots: CostSlot[] = [];
  const optParts: ParsedCosts[] = [];
  const paid: Record<string, number | string | boolean> = {};
  item.paid = paid;
  if (!faceDownCast && root0.api === 'Charm') {
    for (const k of mc.keywords) {
      if (keywordName(k) !== 'Entwine') continue;
      const pcs = parseCosts(keywordArg(k).split(':')[0]);
      if (pcs.unsupported.length) continue;
      const resp = yield {
        kind: 'chooseOption', purpose: 'kicker', player, prompt: `Pay entwine ${pcs.manaText || keywordArg(k)} for ${face.name} (choose all modes)?`, sourceId: moved.id,
        options: [{ id: 'yes', label: 'Entwine' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: true,
      };
      if (resp.kind === 'cancel') return fail();
      if (resp.kind === 'options' && resp.ids[0] === 'yes') { paid.entwine = true; optSlots.push(...pcs.slots); optParts.push(pcs); }
      break;
    }
  }
  // modes (Charm)
  let rootForTargets = root0;
  const handler = getEffect(root0.api);
  let modeAbilities: ScriptAbility[] | null = null;
  if (handler?.castTimeAbilities) {
    const r = yield* handler.castTimeAbilities(ctx, root0);
    if (r === null) return fail();
    modeAbilities = r;
    item.modes = ctx.modes ?? [];
  }
  void modeAbilities;
  // X
  let x = 0;
  // X that appears only in a non-mana additional cost ("pay X life": Toxic Deluge, Fire Covenant; "discard X cards"; "sacrifice X creatures")
  const addlXParts = faceDownCast ? [] : (addedCostParts(g, player, moved, face, undefined, opt.alt)?.parts ?? []).filter((p) => p.n === 'X');
  // "sacrifice a creature with mana value X" (Nahiri's Sacrifice): X is announced, though no cost has an X in it
  const announced = !faceDownCast && face.abilities.some((a) => a.kind === 'SP' && a.params.Announce === 'X');
  const needsX = opt.hasX || (opt.extra?.hasX ?? false) || addlXParts.length > 0 || announced;
  if (needsX) {
    let maxX = opt.hasX || (opt.extra?.hasX ?? false) ? maxAffordableX(g, player, opt) : 99;
    for (const xp of addlXParts) {
      const cap = xp.t === 'life' ? g.player(player).life : xp.t === 'discard' ? g.inZone('hand', player).length : xp.t === 'exileFromGrave' ? g.inZone('graveyard', player).length
        : xp.t === 'sac' || xp.t === 'tapXType' ? g.battlefieldOf(player).length : 99;
      maxX = Math.min(maxX, cap);
    }
    const root = face.abilities.find((a) => a.kind === 'SP');
    // announced only: nothing above the caster's biggest permanent can be sacrificed
    if (announced && !opt.hasX && !(opt.extra?.hasX ?? false) && !addlXParts.length) maxX = Math.max(0, ...g.battlefieldOf(player).map((o) => chars(g, o).cmc));
    maxX = capX(g, player, moved, face.svars, root?.params.XMax, maxX);
    if (early === 'Spell.XCostLE3') maxX = Math.min(maxX, 3);
    const resp = yield { kind: 'chooseNumber', purpose: 'x', player, prompt: `Choose X for ${face.name}`, sourceId: moved.id, min: 0, max: maxX, cancellable: true };
    if (resp.kind === 'cancel') return fail();
    x = resp.kind === 'number' ? resp.value : 0;
  }
  item.x = x;
  ctx.x = x;
  // Kicker / optional additional costs
  let kickerSlots: CostSlot[] = [];
  const kcostParts: ParsedCosts[] = [];
  for (const k of mc.keywords) {
    const kn = keywordName(k);
    if (kn === 'Kicker' || kn === 'Multikicker') {
      const parts = keywordArg(k).split(':');
      // "Kicker {W} and/or {2}{B}" (Kicker:W:2 B): two separate kickers, each paid or not ('kicked 1' / 'kicked 2' filters)
      const costs = kn === 'Kicker' && parts.length > 1 && parts.slice(1).every((x) => !parseCosts(x).unsupported.length && /^[\dWUBRGCXSP ]+$/.test(x.trim())) ? parts : [parts[0]];
      for (let ki = 0; ki < costs.length; ki++) {
      const pcs = parseCosts(costs[ki]);
      if (pcs.unsupported.length) continue;
      let times = 0;
      if (kn === 'Multikicker') {
        const max = 5;
        const resp = yield { kind: 'chooseNumber', purpose: 'kicker', player, prompt: `Multikicker times for ${face.name} (${slotsToText(pcs.slots)} each)`, sourceId: moved.id, min: 0, max, cancellable: true };
        if (resp.kind === 'cancel') return fail();
        times = resp.kind === 'number' ? resp.value : 0;
      } else {
        const resp = yield {
          kind: 'chooseOption', purpose: 'kicker', player, prompt: `Pay kicker ${pcs.manaText || costs[ki]} for ${face.name}?`, sourceId: moved.id,
          options: [{ id: 'yes', label: 'Kicked' }, { id: 'no', label: 'Not kicked' }], min: 1, max: 1, cancellable: true,
        };
        if (resp.kind === 'cancel') return fail();
        times = resp.kind === 'options' && resp.ids[0] === 'yes' ? 1 : 0;
      }
      for (let i = 0; i < times; i++) {
        kickerSlots = kickerSlots.concat(pcs.slots);
        kcostParts.push(pcs);
      }
      item.kicked += times;
      if (times && costs.length > 1) paid[`kicker${ki + 1}`] = true;
      }
    }
  }
  // Optional additional costs (batch 24): Offspring, Squad, Replicate (any number of times), Casualty N, Gift
  if (!faceDownCast) for (const k of mc.keywords) {
    const kn = keywordName(k);
    const arg = keywordArg(k);
    if (kn === 'Offspring' || kn === 'Squad' || kn === 'Replicate') {
      // "Replicate:CardManaCost" (Djinn Illuminatus): the spell's own mana cost
      const pcs = parseCosts(arg.split(':')[0].replace(/\bCardManaCost\b/, (mc.manaCost ?? '').replace(/\{([^}]+)\}/g, ' $1').trim()));
      if (pcs.unsupported.length || pcs.tap) continue;
      let times = 0;
      if (kn === 'Offspring') {
        const resp = yield { kind: 'chooseOption', purpose: 'kicker', player, prompt: `Pay offspring ${pcs.manaText || arg} for ${face.name}?`, sourceId: moved.id, options: [{ id: 'yes', label: 'Pay offspring' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: true };
        if (resp.kind === 'cancel') return fail();
        times = resp.kind === 'options' && resp.ids[0] === 'yes' ? 1 : 0;
      } else {
        const resp = yield { kind: 'chooseNumber', purpose: 'kicker', player, prompt: `${kn} ${pcs.manaText || arg}: how many times for ${face.name}?`, sourceId: moved.id, min: 0, max: 6, cancellable: true };
        if (resp.kind === 'cancel') return fail();
        times = resp.kind === 'number' ? resp.value : 0;
      }
      for (let i = 0; i < times; i++) { optSlots.push(...pcs.slots); optParts.push(pcs); }
      if (times) paid[kn.toLowerCase()] = kn === 'Offspring' ? true : times;
    } else if (kn === 'Casualty') {
      // Casualty N (702.153): as you cast it, you may sacrifice a creature with power N or greater; when you do, copy this spell
      const n = arg.split(':')[0];
      const fc = filterCtxFor(g, player, moved);
      const ok = g.battlefieldOf(player).some((o) => matchesFilter(fc, `Creature.powerGE${n === 'X' ? x : n}`, o));
      if (!ok) continue;
      const resp = yield { kind: 'chooseOption', purpose: 'kicker', player, prompt: `Casualty ${n}: sacrifice a creature with power ${n === 'X' ? x : n} or greater to copy ${face.name}?`, sourceId: moved.id, options: [{ id: 'yes', label: 'Sacrifice one' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: true };
      if (resp.kind === 'cancel') return fail();
      if (resp.kind === 'options' && resp.ids[0] === 'yes') {
        optParts.push(parseCosts(`Sac<1/Creature.powerGE${n === 'X' ? x : n}/creature with power ${n === 'X' ? x : n} or greater>`));
        paid.casualty = true;
      }
    } else if (kn === 'Conspire') {
      // Conspire (702.78): as you cast it, you may tap two untapped creatures you control that share a color with it; when you do, copy it
      const fc = filterCtxFor(g, player, moved);
      if (g.battlefieldOf(player).filter((o) => !o.tapped && matchesFilter(fc, 'Creature.sharesColorWith', o)).length < 2) continue;
      const resp = yield { kind: 'chooseOption', purpose: 'kicker', player, prompt: `Conspire: tap two untapped creatures that share a color with ${face.name} to copy it?`, sourceId: moved.id, options: [{ id: 'yes', label: 'Conspire' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: true };
      if (resp.kind === 'cancel') return fail();
      if (resp.kind === 'options' && resp.ids[0] === 'yes') { optParts.push(parseCosts('tapXType<2/Creature.sharesColorWith/untapped creatures that share a color with it>')); paid.conspire = true; }
    } else if (kn === 'Teamwork') {
      // Teamwork N: as an additional cost you may tap any number of untapped creatures with total power N or more
      const tn = Number(keywordArg(k)) || 1;
      const tp = parseCosts(`tapPower<${tn}/Creature/creatures>`);
      if (!canPayParts(g, player, moved, tp, x, ctx)) continue;
      const resp = yield { kind: 'chooseOption', purpose: 'kicker', player, prompt: `Teamwork ${tn}: tap creatures with total power ${tn} or more as you cast ${face.name}?`, sourceId: moved.id, options: [{ id: 'yes', label: 'Teamwork' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: true };
      if (resp.kind === 'cancel') return fail();
      if (resp.kind === 'options' && resp.ids[0] === 'yes') { optParts.push(tp); paid.teamwork = true; }
    } else if (kn === 'Bargain') {
      // Bargain (702.166): you may sacrifice an artifact, enchantment or token as you cast this spell
      const fc = filterCtxFor(g, player, moved);
      const spec = 'Artifact,Enchantment,Card.token';
      if (!g.battlefieldOf(player).some((o) => matchesFilter(fc, spec, o))) continue;
      const resp = yield { kind: 'chooseOption', purpose: 'kicker', player, prompt: `Bargain ${face.name}? (sacrifice an artifact, enchantment or token)`, sourceId: moved.id, options: [{ id: 'yes', label: 'Bargain' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: true };
      if (resp.kind === 'cancel') return fail();
      if (resp.kind === 'options' && resp.ids[0] === 'yes') { optParts.push(parseCosts(`Sac<1/${spec}/artifact, enchantment or token>`)); paid.bargain = true; (moved.special ??= {}).bargaining = true; (opt.obj.special ??= {}).bargaining = true; }
    } else if (kn === 'Gift') {
      // Gift (702.174): you may promise an opponent a gift as you cast it
      const opps = g.opponents(player).filter((p) => g.player(p).status === 'playing');
      if (!opps.length) continue;
      const giftLine = face.svars.GiftAbility ?? '';
      const what = /GiftDescription\$\s*([^|]+)/.exec(giftLine)?.[1]?.trim() ?? 'a gift';
      const resp = yield { kind: 'chooseOption', purpose: 'kicker', player, prompt: `Gift ${what}: promise it to an opponent?`, sourceId: moved.id, options: [...opps.map((p) => ({ id: p, label: `Promise ${g.pn(p)}` })), { id: 'none', label: 'No gift' }], min: 1, max: 1, cancellable: true };
      if (resp.kind === 'cancel') return fail();
      const pick = resp.kind === 'options' ? resp.ids[0] : 'none';
      if (pick && pick !== 'none') { paid.promised = pick; g.log(`${g.pn(player)} promises ${g.pn(pick)} a gift (${what}).`); }
    }
  }
  // "As an additional cost to cast this spell, <cost A> or pay <cost B>" (K:AlternateAdditionalCost:A:B): choose one, then pay it
  if (!faceDownCast) for (const k of mc.keywords) {
    if (keywordName(k) !== 'AlternateAdditionalCost') continue;
    const alts = keywordArg(k).split(':').map((c0) => ({ raw: c0, pc: parseCosts(c0) })).filter((a) => !a.pc.unsupported.length && !a.pc.tap);
    const ok = alts.filter((a) => canPayParts(g, player, moved, a.pc, x, ctx));
    if (!ok.length) return fail();
    let pick = ok[0];
    if (ok.length > 1) {
      const resp = yield { kind: 'chooseOption', purpose: 'additionalCost', player, prompt: `${face.name}: choose the additional cost`, sourceId: moved.id, options: ok.map((a, i) => ({ id: String(i), label: a.pc.manaText && !a.pc.parts.length ? `Pay ${a.pc.manaText}` : costLabel(a.raw) })), min: 1, max: 1, cancellable: true };
      if (resp.kind === 'cancel') return fail();
      if (resp.kind === 'options') pick = ok[parseInt(resp.ids[0], 10) || 0] ?? ok[0];
    }
    optSlots.push(...pick.pc.slots);
    optParts.push(pick.pc);
  }
  // "As an additional cost to cast this spell, you may <cost>" (Mode$ OptionalCost on the card itself: collect evidence, blight, behold)
  if (!faceDownCast) for (const st of mc.statics) {
    if (st.api !== 'OptionalCost' || (st.params.ValidCard ?? 'Card.Self') !== 'Card.Self') continue;
    const pcs = parseCosts(st.params.Cost);
    if (pcs.unsupported.length || pcs.tap || !canPayParts(g, player, moved, pcs, x, ctx)) continue;
    const what = (st.params.Description ?? '').replace(/^As an additional cost to cast this spell, you may /i, '').replace(/\s*\(.*$/, '').replace(/\.$/, '') || st.params.Cost;
    const resp = yield { kind: 'chooseOption', purpose: 'kicker', player, prompt: `${face.name}: ${what}?`, sourceId: moved.id, options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: true };
    if (resp.kind === 'cancel') return fail();
    if (resp.kind === 'options' && resp.ids[0] === 'yes') { optSlots.push(...pcs.slots); optParts.push(pcs); paid.optionalCost = true; }
  }
  const struck: string[] = [];
  if (!faceDownCast) for (const sc of defilers(g, player, moved)) {
    const pcs = parseCosts(sc.st.params.Cost);
    if (pcs.unsupported.length || pcs.tap || !canPayParts(g, player, moved, pcs, x, ctx)) continue;
    const color = sc.st.params.ReduceColor!;
    const resp = yield { kind: 'chooseOption', purpose: 'kicker', player, prompt: `${g.nameOf(sc.source)}: pay ${pcs.parts.map((p) => (p.t === 'life' ? `${p.n} life` : p.raw)).join(', ')} so ${face.name} costs {${color}} less?`, sourceId: moved.id, options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: true };
    if (resp.kind === 'cancel') return fail();
    if (resp.kind === 'options' && resp.ids[0] === 'yes') { optParts.push(pcs); struck.push(color); }
  }
  // Splice onto <type> (702.47): reveal cards with splice from your hand and pay their splice costs; their text is added to this spell
  const splices: string[] = [];
  if (opt.alt === 'fuse' && moved.cardId) splices.push(`${moved.cardId}#1`);
  if (!faceDownCast) {
    const myTypes = new Set([...face.types.cardTypes, ...face.types.subtypes]);
    for (const hid of [...g.s.lists[player].hand]) {
      const ho = g.obj(hid);
      const hd = ho && hid !== moved.id ? g.def(ho) : undefined;
      if (!hd || !ho) continue;
      for (const k of hd.faces[0].keywords) {
        if (keywordName(k) !== 'Splice') continue;
        const [onto, ...rest] = keywordArg(k).split(':');
        if (!onto.split(',').some((t) => myTypes.has(t.trim()))) continue;
        const pcs = parseCosts(rest.join(':'));
        if (pcs.unsupported.length || pcs.tap) continue;
        const resp = yield { kind: 'chooseOption', purpose: 'kicker', player, prompt: `Splice ${hd.faces[0].name} onto ${face.name} for ${pcs.manaText || rest.join(':')}?`, sourceId: hid, options: [{ id: 'yes', label: 'Splice' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: true };
        if (resp.kind === 'cancel') return fail();
        if (resp.kind === 'options' && resp.ids[0] === 'yes') {
          optSlots.push(...pcs.slots); if (pcs.parts.length) optParts.push(pcs);
          splices.push(ho.cardId!);
          g.log(`${g.pn(player)} reveals ${hd.faces[0].name} and splices it onto ${face.name}.`);
        }
        break;
      }
    }
  }
  // "As an additional cost to cast creature spells, you may pay any amount of mana" (Chorus of the Conclave)
  if (!faceDownCast && face.types.cardTypes.includes('Creature') && g.battlefieldOf(player).some((o) => chars(g, o).keywords.some((k) => ANY_MANA_COUNTERS.test(k)))) {
    let base: CostSlot[] = [];
    try { base = resolveX(parseManaCost(face.manaCost).slots, x); } catch { base = []; }
    const total = (n: number) => [...base, ...optSlots, ...kickerSlots, { t: 'generic', n } as CostSlot];
    let most = 0;
    while (most < 100 && canAffordSlots(g, player, total(most + 1))) most++;
    if (most) {
      const resp = yield { kind: 'chooseOption', purpose: 'kicker', player, prompt: `${face.name}: pay extra mana for that many +1/+1 counters?`, sourceId: moved.id, options: Array.from({ length: most + 1 }, (_, i) => ({ id: String(i), label: i ? `${i}` : 'None' })), min: 1, max: 1, cancellable: true };
      if (resp.kind === 'cancel') return fail();
      const n = resp.kind === 'options' ? Math.max(0, Math.min(most, Number(resp.ids[0]) || 0)) : 0;
      if (n) { optSlots.push({ t: 'generic', n }); (moved.special ??= {}).etbc_P1P1 = Number(moved.special.etbc_P1P1 ?? 0) + n; }
    }
  }
  if (splices.length) item.scratch = { ...(item.scratch ?? {}), splices };
  kickerSlots = kickerSlots.concat(optSlots);
  // "choose a creature type" as part of casting, before targets (Selective Snare, Aphetto Dredging)
  if (face.abilities.some((a) => a.kind === 'SP' && a.params.AnnounceType === 'CreatureType')) {
    const count = new Map<string, number>();
    for (const o of Object.values(g.s.objects)) {
      if (o.zone !== 'battlefield' && !(o.zone === 'graveyard' && o.owner === player)) continue;
      const c = chars(g, o);
      if (c.types.includes('creature')) for (const t of c.subtypes) count.set(t, (count.get(t) ?? 0) + 1);
    }
    const types = [...count.keys()].sort((a, b) => count.get(b)! - count.get(a)! || a.localeCompare(b));
    if (types.length) {
      const ab = face.abilities.find((a) => a.params.AnnounceType === 'CreatureType')!;
      const aux: PickAsk = { pick: 'creatureType', logic: (ab.params.AILogic ?? '').trim(), text: ab.params.SpellDescription ?? face.oracle, next: ab.api, targets: [] };
      const resp = yield { kind: 'chooseOption', purpose: 'other', player, sourceId: moved.id, prompt: `${face.name}: choose a creature type`, options: types.map((t) => ({ id: t, label: t })), min: 1, max: 1, cancellable: true, aux };
      if (resp.kind === 'cancel') return fail();
      pickType(g, moved, player, resp.kind === 'options' && types.includes(resp.ids[0]) ? resp.ids[0] : types[0]);
    }
  }
  // "choose an opponent as you cast this spell" (Spoils of War): its numbers read that player's cards
  if (face.abilities.some((a) => a.kind === 'SP' && a.params.AnnounceType === 'Opponent')) {
    const opps = g.opponents(player);
    let pick = opps[0];
    if (opps.length > 1) {
      const resp = yield { kind: 'chooseOption', purpose: 'other', player, sourceId: moved.id, prompt: `${face.name}: choose an opponent`, options: opps.map((p: PlayerId) => ({ id: p, label: g.pn(p) })), min: 1, max: 1, cancellable: true };
      if (resp.kind === 'cancel') return fail();
      if (resp.kind === 'options' && opps.includes(resp.ids[0] as PlayerId)) pick = resp.ids[0] as PlayerId;
    }
    moved.chosen.player = pick;
  }
  // targets (601.2c)
  let needs = collectNeeds(ctx, rootForTargets, item.modes);
  splices.forEach((cid, i) => {
    const [cid0, fi] = cid.split('#');
    const sf = g.db.byId.get(cid0)?.faces[Number(fi ?? 0)];
    if (!sf) return;
    const sctx = { ...ctx, svars: sf.svars, sourceName: face.name };
    needs = needs.concat(collectNeeds(sctx, spellRoot(sf)).map((n) => ({ ...n, key: `__splice${i}:${n.key}` })));
  });
  // Bestow (702.103): cast as an Aura spell with enchant creature
  const aura = opt.alt === 'bestow' ? 'Creature' : opt.alt === 'mutate' ? 'Creature.nonHuman+YouOwn' : auraSpec(mc);
  if (aura && root0.api === '__Permanent') {
    const ab = auraTargetAbility(aura);
    needs = needs.concat(collectNeeds(ctx, ab).map((n) => ({ ...n, key: '__aura' })));
  }
  rootForTargets = root0;
  if (early?.startsWith('Spell.IsTargeting ')) {
    const spec = early.slice('Spell.IsTargeting Valid '.length);
    const n = needs[0];
    if (n) n.legal = n.legal.filter((t) => { const o = t.kind === 'object' ? g.obj(t.id) : undefined; return !!o && matchesFilter(filterCtxFor(g, player, moved), spec, o); });
    if (!n?.legal.length) return fail();
  }
  if (needs.length) {
    const r = yield* chooseTargetsFor(ctx, needs, true);
    if (r === 'fail' || r === null) return fail();
    item.targets = r;
  }
  // Strive (702.108): costs more for each target beyond the first; Escalate (702.120): more for each mode beyond the first
  for (const k of faceDownCast ? [] : mc.keywords) {
    const kn = keywordName(k);
    // Spree (702.172): each chosen mode adds its ModeCost$
    if (kn === 'Spree' || kn === 'Tiered') {
      for (const m of item.modes) { const mc0 = (ctx.svars[m] ?? face.svars[m] ?? '').match(/ModeCost\$\s*([^|]+)/)?.[1]?.trim(); if (mc0) kickerSlots = kickerSlots.concat(parseCosts(mc0).slots); }
      continue;
    }
    if (kn !== 'Strive' && kn !== 'Escalate') continue;
    const pcs = parseCosts(keywordArg(k).split(':')[0]);
    if (pcs.unsupported.length) continue;
    const extra = kn === 'Strive' ? Math.max(0, (item.targets[''] ?? []).length - 1) : Math.max(0, item.modes.length - 1);
    for (let i = 0; i < extra; i++) { kickerSlots = kickerSlots.concat(pcs.slots); if (pcs.parts.length || pcs.tap) optParts.push(pcs); }
  }
  // 601.2f total cost
  const slots = struck.reduce(strikeOne, totalCastSlots(g, player, opt, x, kickerSlots, Object.values(item.targets).flat().map((t) => t.id), mc));
  // 601.2h pay
  if (wasCommander && sigKey) g.player(player).signatures![sigKey]!.casts++;
  if (wasCommander && cmdKey) g.player(player).cmdrCasts[cmdKey] = (g.player(player).cmdrCasts[cmdKey] ?? 0) + 1;
  const scratch: Record<string, unknown> = { teamwork: paid.teamwork };
  let spent: Spent | null = { total: 0, colors: [] };
  if (opt.extra) {
    const ok = yield* payParts(g, player, moved, opt.extra, x, ctx, scratch, true);
    if (!ok) return fail();
  }
  const addl = faceDownCast ? null : addedCostParts(g, player, moved, face, Object.values(item.targets).flat().map((t) => t.id), opt.alt);
  if (addl) {
    if (addl.unsupported.length) return fail();
    const ok = yield* payParts(g, player, moved, addl, x, ctx, scratch, true);
    if (!ok) return fail();
  }
  // non-mana parts of kicker and the other optional costs (Kicker—Sacrifice a creature, Squad—exile cards, casualty's sacrifice)
  for (const pcs of [...kcostParts, ...optParts]) {
    if (!pcs.parts.length && !pcs.tap) continue;
    const ok = yield* payParts(g, player, moved, { ...pcs, slots: [] }, x, ctx, scratch, true);
    if (!ok) return fail();
  }
  // what was sacrificed / discarded / exiled to cast it (Fling: "damage equal to the sacrificed creature's power")
  if (Object.keys(scratch).length) item.scratch = { ...(item.scratch ?? {}), ...scratch };
  let payslots = slots;
  // Harmonize: "you may tap an untapped creature you control to reduce that cost by {X}, where X is its power"
  if (opt.alt === 'harmonize') {
    const generic = slots.reduce((a, s) => a + (s.t === 'generic' ? s.n : 0), 0);
    const cands = g.battlefieldOf(player).filter((o) => !o.tapped && chars(g, o).types.includes('creature') && (chars(g, o).power ?? 0) > 0);
    if (generic > 0 && cands.length) {
      const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player, prompt: `Harmonize: you may tap a creature to reduce the cost by its power`, sourceId: moved.id, from: cands.map((o) => o.id), min: 0, max: 1, cancellable: true };
      if (resp.kind === 'cancel') return fail();
      const pick = resp.kind === 'cards' && resp.cards[0] ? g.obj(resp.cards[0]) : undefined;
      if (pick && cands.includes(pick)) {
        tapObject(g, pick, true);
        payslots = addGeneric(slots, -Math.min(generic, chars(g, pick).power ?? 0));
      }
    }
  }
  // Emerge (702.119): sacrifice a creature as you cast it; the emerge cost is reduced by that creature's mana value
  if (opt.alt === 'emerge') {
    const cands = g.battlefieldOf(player).filter((o) => chars(g, o).types.includes('creature'));
    const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player, prompt: `Emerge: sacrifice a creature (the cost is reduced by its mana value)`, sourceId: moved.id, from: cands.map((o) => o.id), min: 1, max: 1, cancellable: true };
    if (resp.kind === 'cancel') return fail();
    const pick = resp.kind === 'cards' && resp.cards[0] ? g.obj(resp.cards[0]) : undefined;
    if (!pick || !cands.includes(pick)) return fail();
    const mv = chars(g, pick).cmc;
    // "where X is the sacrificed creature's toughness" (Adipose Offspring): read as it is sacrificed
    paid.emergedToughness = chars(g, pick).toughness ?? 0;
    const gone = yield* moveObject(g, pick.id, 'graveyard', { cause: 'sacrifice' });
    emit(g, { type: 'Sacrificed', card: gone?.id, oldId: pick.id, player, cardLki: g.s.lki[pick.id], extra: { emerge: true } });
    g.log(`${g.pn(player)} sacrifices ${g.r(gone ?? pick.id)} (emerge).`);
    const generic = payslots.reduce((a, sl) => a + (sl.t === 'generic' ? sl.n : 0), 0);
    payslots = addGeneric(payslots, -Math.min(generic, mv));
  }
  // Offering (702.48): sacrifice a permanent of the offering type; its mana cost (colours included) reduces this cost
  if (opt.alt === 'offering') {
    const want = (chars(g, moved).keywords.map((k) => (keywordName(k) === 'Offering' ? keywordArg(k).split(':')[0] : '')).find(Boolean)) ?? '';
    const fcO = filterCtxFor(g, player, moved);
    const cands = g.battlefieldOf(player).filter((o) => matchesFilter(fcO, want.includes('.') ? want : `${want}.YouCtrl`, o) || chars(g, o).subtypes.includes(want));
    const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player, prompt: `Offering: sacrifice a ${want.toLowerCase()} (its mana cost reduces the cost)`, sourceId: moved.id, from: cands.map((o) => o.id), min: 1, max: 1, cancellable: true };
    if (resp.kind === 'cancel') return fail();
    const pick = resp.kind === 'cards' && resp.cards[0] ? g.obj(resp.cards[0]) : undefined;
    if (!pick || !cands.includes(pick)) return fail();
    const sacCost = parseManaCost(g.def(pick)?.faces[0]?.manaCost);
    const gone = yield* moveObject(g, pick.id, 'graveyard', { cause: 'sacrifice' });
    emit(g, { type: 'Sacrificed', card: gone?.id, oldId: pick.id, player, cardLki: g.s.lki[pick.id] });
    g.log(`${g.pn(player)} sacrifices ${g.r(gone ?? pick.id)} (offering).`);
    for (const sl of sacCost.slots) {
      if (sl.t === 'generic') payslots = addGeneric(payslots, -Math.min(sl.n, payslots.reduce((a, x) => a + (x.t === 'generic' ? x.n : 0), 0)));
      else { const i = payslots.findIndex((x) => x.t === sl.t && (sl.t !== 'color' || (x as { c: string }).c === sl.c)); if (i >= 0) payslots = payslots.filter((_, j) => j !== i); }
    }
  }
  if (!faceDownCast) {
    const rest = yield* payWithResources(g, player, moved, mc, payslots, face.name);
    if (rest === null) return fail();
    payslots = rest;
    if (typeof moved.special?.convoked === 'string') { paid.convoked = moved.special.convoked; delete moved.special.convoked; }
  }
  spent = yield* payManaSlots(g, player, payslots, moved, true, face.name, undefined, moved);
  if (spent === null) return fail();
  // what was discarded, returned or exiled as it was cast, for "enters with counters equal to ..." (Dralnu's Pet, Vitu-Ghazi Inspector)
  const cmcOf = (l: unknown) => ((l as GameObject[] | undefined) ?? []).reduce((n, o) => n + chars(g, o).cmc, 0);
  if (scratch.discarded) paid.discardedCMC = cmcOf(scratch.discarded);
  if (scratch.returned) paid.returnedCMC = cmcOf(scratch.returned);
  if (scratch.collected) paid.collected = (scratch.collected as unknown[]).length;
  moved.cast = { from: fromZone, x, kicked: item.kicked, alt: opt.alt, manaSpent: spent.total, colorsSpent: spent.colors, ...(spent.byColor ? { byColor: spent.byColor } : {}), ...(spent.kinds ? { kinds: spent.kinds } : {}), ...(Object.keys(paid).length || spent.phyLife ? { paid: { ...paid, ...(spent.phyLife ? { phyLife: spent.phyLife } : {}) } } : {}), ...(viaSrc ? { via: viaSrc } : {}) };
  if (viaExile) item.exileAfter = true;
  item.manaSpent = { total: spent.total, colors: spent.colors, byColor: spent.byColor, ...(spent.kinds ? { kinds: spent.kinds } : {}) };
  // cast!
  const chNow = chars(g, moved);
  const ti = g.s.turnInfo;
  (ti.cast[player] ??= []).push({ id: moved.id, cardId: moved.cardId, types: chNow.types, cmc: chNow.cmc, colors: chNow.colors });
  (ti.tally ??= {})[`nth:${moved.id}`] = Object.values(ti.cast).reduce((n, l) => n + l.length, 0);
  g.player(player).spellsCast++;
  g.player(player).spellsCastGame = (g.player(player).spellsCastGame ?? 0) + 1;
  g.s.stormCount++;
  // "The first spell you cast each turn has cascade" (Maelstrom Nexus): counting this spell must not take the grant away from it
  g.touch();
  const after = chars(g, moved).keywords;
  const lost = chNow.keywords.filter((k) => !after.includes(k));
  if (lost.length) g.s.effects.push({ id: ++g.s.nextMisc, ts: g.ts(), turn: g.s.turn, controller: player, source: moved.id, duration: 'forever', objs: [moved.id], mods: { addKeywords: lost } });
  if (limKey) { const t = (ti.tally ??= {}); t[limKey] = (t[limKey] ?? 0) + 1; }
  g.log(`${g.pn(player)} casts ${faceDownCast ? 'a face-down creature spell' : g.r(moved)}${item.alt ? ` (${item.alt})` : ''}${Object.values(item.targets).flat().length ? ' targeting ' + describeTargets(g, Object.values(item.targets).flat()) : ''}.`, { kind: 'action', player });
  g.touch();
  emit(g, { type: 'SpellCast', card: moved.id, player, extra: { from: fromZone, x, stormBefore: g.s.stormCount - 1 } });
  // expend N (702.?): "as you spend your Nth total mana to cast spells during a turn"
  if (spent.total > 0) {
    const t = (ti.tally ??= {});
    const key = `expend:${player}`;
    const before = t[key] ?? 0;
    t[key] = before + spent.total;
    for (let k = before + 1; k <= before + spent.total; k++) emit(g, { type: 'ManaExpend', player, amount: k });
  }
  announceTargets(g, item);
  // Replicate (702.56) / Casualty (702.153): "when you cast this spell, copy it" (for each time replicate was paid)
  const copies = Number(paid.replicate ?? 0) + (paid.casualty ? 1 : 0) + (paid.conspire ? 1 : 0);
  for (let i = 0; i < copies; i++) {
    if (!g.s.stack.includes(item)) break;
    yield* copySpellOnStack(g, item, player, { mayChooseTargets: true });
  }
  // Demonstrate (702.144): when you cast it, you may copy it; if you do, an opponent you choose also copies it
  if (!faceDownCast && mc.keywords.includes('Demonstrate') && g.s.stack.includes(item)) {
    const resp = yield { kind: 'chooseOption', purpose: 'optional', player, prompt: `Demonstrate: copy ${face.name}? (an opponent you choose also gets a copy)`, sourceId: moved.id, options: [{ id: 'yes', label: 'Copy it' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: false };
    if (resp.kind === 'options' && resp.ids[0] === 'yes') {
      yield* copySpellOnStack(g, item, player, { mayChooseTargets: true });
      const opps = g.opponents(player).filter((p) => g.player(p).status === 'playing');
      let opp = opps[0];
      if (opps.length > 1) {
        const r2 = yield { kind: 'chooseOption', purpose: 'other', player, prompt: 'Demonstrate: choose an opponent to also copy it', sourceId: moved.id, options: opps.map((p: PlayerId) => ({ id: p, label: g.pn(p) })), min: 1, max: 1, cancellable: false };
        if (r2.kind === 'options' && opps.includes(r2.ids[0])) opp = r2.ids[0];
      }
      if (opp && g.s.stack.includes(item)) yield* copySpellOnStack(g, item, opp, { mayChooseTargets: true });
    }
  }
  return true;
}

export function describeTargets(g: G, ts: TargetRef[]): string {
  return ts.map((t) => (t.kind === 'player' ? g.pn(t.id) : g.obj(t.id) ? g.r(t.id) : '(gone)')).join(', ');
}

function maxAffordableX(g: G, player: PlayerId, opt: CastOption): number {
  let lo = 0;
  for (let x = 0; x <= 30; x++) {
    const slots = totalCastSlots(g, player, opt, x);
    if (canAffordSlots(g, player, slots)) lo = x;
    else break;
  }
  return lo;
}

// ---------------------------------------------------------------------------------------------------------------
// Activating an ability (602.2)
// ---------------------------------------------------------------------------------------------------------------
export function* activateAbility(g: G, player: PlayerId, objId: ObjectId, abIdx: number): Gen<boolean> {
  const obj = g.mustObj(objId);
  const c = chars(g, obj);
  const ab = activatedAbilities(c)[abIdx];
  if (!ab) return false;
  if (isManaAbility(ab)) {
    // choose option if several
    const h = getEffect(ab.api);
    const ctx0 = ctxForSource(g, obj, c.svars);
    ctx0.controller = player;
    // "{T}, Remove X storage counters: Add X mana ..." (Crucible of the Spirit Dragon, Mercadian Bazaar): choose X first
    const mpc0 = parseCosts(ab.params.Cost);
    let mx = 0;
    if (mpc0.hasX || mpc0.parts.some((p) => p.n === 'X')) {
      const cap = Math.max(0, ...mpc0.parts.filter((p) => p.n === 'X' && p.t === 'subCounter').map((p) => obj.counters[counterKey(p.counter ?? '')] ?? 0), mpc0.parts.some((p) => p.n === 'X' && p.t !== 'subCounter') ? 20 : 0);
      const xr = yield { kind: 'chooseNumber', purpose: 'x', player, prompt: `Choose X for ${g.nameOf(obj)}`, sourceId: obj.id, min: 0, max: cap, cancellable: true };
      if (xr.kind === 'cancel') return false;
      mx = xr.kind === 'number' ? Math.max(0, Math.min(cap, xr.value)) : 0;
    }
    ctx0.x = mx;
    const opts = h?.manaOptions?.(ctx0, ab) ?? [[]];
    let option = 0;
    let exact: ManaSymbol[] | undefined;
    // a colour choice ("X mana in any combination of colors", "one mana of any color"): one stepper per colour, not every combination
    const pk = opts.length > 1 ? h?.manaPick?.(ctx0, ab) ?? null : null;
    if (pk) {
      const resp = yield { kind: 'chooseMana', player, prompt: `Add ${pk.amount} mana with ${g.nameOf(obj)}`, sourceId: obj.id, cancellable: true, ...pk };
      if (resp.kind !== 'mana' || !validManaPick(pk, resp.mana)) return false;
      exact = [...resp.mana];
      option = -1;
    } else if (opts.length > 1) {
      const resp = yield {
        kind: 'chooseOption', purpose: 'other', player, prompt: `Choose mana from ${g.nameOf(obj)}`, sourceId: obj.id, min: 1, max: 1, cancellable: true,
        options: opts.map((o, i) => ({ id: String(i), label: o.map((s) => `{${s}}`).join('') })),
      };
      if (resp.kind === 'cancel') return false;
      option = resp.kind === 'options' ? parseInt(resp.ids[0], 10) : 0;
    }
    const mpc = parseCosts(ab.params.Cost);
    if (mpc.slots.length) {
      // filter source activated by hand: pay its mana cost from the other sources first, then activate (the tap pays itself)
      const msnap = structuredClone(g.s);
      if (!canPayParts(g, player, obj, { ...mpc, mana: true })) return false;
      const spent = yield* payManaSlots(g, player, resolveX(mpc.slots, 0), obj, true, g.nameOf(obj), new Set([obj.id]));
      if (spent === null) { restoreSnapshot(g, msnap); return false; }
      const ok = yield* activateManaAbility(g, player, obj, abIdx, option, undefined, mx, exact);
      if (!ok) restoreSnapshot(g, msnap);
      return ok;
    }
    return yield* activateManaAbility(g, player, obj, abIdx, option, undefined, mx, exact);
  }
  const snap = structuredClone(g.s);
  const fail = (): boolean => {
    restoreSnapshot(g, snap);
    return false;
  };
  const pc = parseCosts(ab.params.Cost);
  const ctx = ctxFor(g, { controller: player, source: obj, svars: c.svars });
  let x = 0;
  if (pc.hasX || ab.params.Announce === 'X') {
    const xMin = Math.max(pc.xMin ?? 0, Number(ab.params.XMin) || 0);
    const max = capX(g, player, obj, c.svars, ab.params.XMax, Math.max(xMin, 20));
    if (max < xMin) return fail();
    const resp = yield { kind: 'chooseNumber', purpose: 'x', player, prompt: `Choose X for ${g.nameOf(obj)}`, sourceId: obj.id, min: xMin, max, cancellable: true };
    if (resp.kind === 'cancel') return fail();
    x = resp.kind === 'number' ? Math.min(max, Math.max(xMin, resp.value)) : xMin;
  } else if (pc.parts.some((p) => p.n === 'X') && (!c.svars.X || c.svars.X === 'Count$xPaid')) {
    // X that is only in a non-mana part: "[-X]", "Remove X charge counters", "Sacrifice X creatures"
    const xMin = Math.max(pc.xMin ?? 0, Number(ab.params.XMin) || 0);
    let most = 0;
    while (most < 99 && canPayParts(g, player, obj, pc, most + 1, ctx)) most++;
    const max = capX(g, player, obj, c.svars, ab.params.XMax, most);
    if (max < xMin) return fail();
    const resp = yield { kind: 'chooseNumber', purpose: 'x', player, prompt: `Choose X for ${g.nameOf(obj)}`, sourceId: obj.id, min: xMin, max, cancellable: true };
    if (resp.kind === 'cancel') return fail();
    x = resp.kind === 'number' ? Math.min(max, Math.max(xMin, resp.value)) : xMin;
  }
  ctx.x = x;
  // modal activated abilities ("Choose one —", AB$ Charm): pick the modes before targets (602.2b / 601.2b)
  let modes: string[] = [];
  const mh = getEffect(ab.api);
  if (mh?.castTimeAbilities) {
    const r = yield* mh.castTimeAbilities(ctx, ab);
    if (r === null) return fail();
    modes = ctx.modes ?? [];
  }
  const needs = collectNeeds(ctx, ab, modes);
  let targets: Record<string, TargetRef[]> = {};
  if (needs.length) {
    const r = yield* chooseTargetsFor(ctx, needs, true);
    if (r === 'fail' || r === null) return fail();
    targets = r;
  }
  const scratch: Record<string, unknown> = {};
  if (ab.params.Cycling === 'True') scratch.cycling = true;
  const exclude = new Set<ObjectId>();
  void exclude;
  // non-mana costs first (tap/sac the source before mana is paid so it can't pay for itself)
  const ok = yield* payParts(g, player, obj, pc, x, ctx, scratch, true);
  if (!ok) return fail();
  if (typeof scratch.rolledX === 'number') x = scratch.rolledX;
  let spent: Spent | null = { total: 0, colors: [] };
  if (pc.slots.length) {
    spent = yield* payManaSlots(g, player, powerUpSlots(g, obj, ab, resolveX(pc.slots, x, xColor(ab.params.XColor)), player, Object.values(targets).flat().filter((t) => t.kind === 'object').map((t) => t.id)), obj, true, g.nameOf(obj));
    if (spent === null) return fail();
  }
  const s = g.s;
  if (ab.params.PowerUp === 'True') s.abilityUses[`pu:${obj.id}:${abIdx}`] = (s.abilityUses[`pu:${obj.id}:${abIdx}`] ?? 0) + 1;
  if (ab.params.Exhaust === 'True') s.abilityUses[`ex:${obj.id}:${abIdx}`] = 1;
  // Foretell and Suspend are special actions (116.2f, 116.2h): no stack, nobody can respond. A foretold card stays hidden.
  if (obj.zone === 'hand' && (ab.params.Foretold === 'True' || ab.params.Suspend)) {
    const foretell = ab.params.Foretold === 'True';
    const moved = yield* moveObject(g, obj.id, 'exile', { faceDown: foretell });
    if (!moved) return fail();
    if (foretell) {
      moved.foretoldTurn = s.turn;
      g.log(`${g.pn(player)} foretells a card.`, { kind: 'action', player });
      emit(g, { type: 'Foretold', card: moved.id, player });
    } else {
      // "Suspend X—{X}{3}{U}": X time counters
      const n = ab.params.Suspend === 'X' ? Math.max(1, x) : parseInt(ab.params.Suspend!, 10) || 1;
      moved.suspended = true;
      moved.counters.TIME = (moved.counters.TIME ?? 0) + n;
      g.log(`${g.pn(player)} suspends ${g.r(moved)} with ${n} time counter${n === 1 ? '' : 's'}.`, { kind: 'action', player });
    }
    g.touch();
    return true;
  }
  // "Whenever this creature crews a Vehicle / saddles a Mount"
  const crewing = ab.params.Crew === 'True' ? 'Crewed' : ab.api === 'AlterAttribute' && /Saddled/.test(ab.params.Attributes ?? '') ? 'Saddled' : undefined;
  if (crewing) for (const o of (scratch.tapped ?? []) as GameObject[]) {
    (g.s.turnInfo.tally ??= {})[`crewedby:${obj.id}:${o.id}`] = 1; // "creatures that crewed it this turn"
    emit(g, { type: crewing, card: obj.id, player, extra: { crewer: o.id } });
  }
  if (ab.params.Cycling === 'True' && Array.isArray(scratch.discarded) && scratch.discarded.length) {
    const gy = g.s.lists[player].graveyard;
    const cyc = gy[gy.length - 1];
    emit(g, { type: 'Cycled', card: cyc, player });
  }
  // Unlocking a Room's door is a special action (709.5g): it doesn't use the stack
  if (ab.api === 'UnlockDoor') {
    unlockDoor(g, obj, parseInt(ab.params.Door ?? '1', 10) || 0, player);
    return true;
  }
  const loyalty = pc.parts.some((p) => (p.t === 'subCounter' || p.t === 'addCounter') && p.counter === 'LOYALTY');
  if (loyalty) s.abilityUses[`pw:${obj.id}@${s.turn}`] = (s.abilityUses[`pw:${obj.id}@${s.turn}`] ?? 0) + 1;
  s.abilityUses[`act:${obj.id}:${abIdx}@${s.turn}`] = (s.abilityUses[`act:${obj.id}:${abIdx}@${s.turn}`] ?? 0) + 1;
  if (ab.params.GameActivationLimit) s.abilityUses[`game:${obj.id}:${abIdx}`] = (s.abilityUses[`game:${obj.id}:${abIdx}`] ?? 0) + 1;
  (s.turnInfo.activatedLog ??= []).push({ id: obj.id, controller: player, loyalty, equip: ab.params.Equip === 'True', exhaust: ab.params.Exhaust === 'True' });
  g.saveLki(obj.zone === 'battlefield' || true ? (g.obj(obj.id) ?? obj) : obj, structuredClone(chars(g, g.obj(obj.id) ?? obj)), obj.zone);
  const item: StackItem = {
    id: g.newMiscId('a'), kind: 'activated', sourceId: obj.id, sourceName: g.nameOf(obj), controller: player, ability: ab, svars: { ...c.svars }, targets, x, modes,
    kicked: 0, isCopy: false, text: describe(ctx, ab) || cleanText(modesText(c.svars, ab, modes) ?? '', { name: g.nameOf(obj) }), abilityIndex: abIdx, remembered: [...obj.remembered],
    manaSpent: spent ? { total: spent.total, colors: spent.colors, ...(spent.kinds ? { kinds: spent.kinds } : {}) } : undefined,
  };
  // activation-time cost info (e.g. sacrificed creature's power for X)
  item.scratch = scratch;
  s.stack.push(item);
  g.log(`${g.pn(player)} activates ${g.r(obj)}: ${item.text || ab.api}`, { kind: 'action', player });
  g.touch();
  emit(g, { type: 'AbilityCast', card: obj.id, cardLki: g.s.lki[obj.id], player, extra: { stackId: item.id, manaSpent: spent?.total ?? 0 } });
  announceTargets(g, item);
  return true;
}

/** Rooms (709.5): which doors of a Room permanent are unlocked (indices into its faces). */
export function unlockedDoors(g: G, o: GameObject): number[] {
  const v = o.special?.doors;
  if (typeof v === 'string' && v.length) return v.split(',').map((x) => parseInt(x, 10)).filter((n) => !Number.isNaN(n));
  return [o.faceIndex];
}
export function unlockDoor(g: G, o: GameObject, door: number, player: PlayerId): void {
  const now = unlockedDoors(g, o);
  if (now.includes(door)) return;
  const all = [...now, door].sort();
  (o.special ??= {}).doors = all.join(',');
  const d = g.def(o);
  g.log(`${g.pn(player)} unlocks ${d?.faces[door]?.name ?? 'a door'}.`, { kind: 'action', player });
  g.touch();
  emit(g, { type: 'UnlockDoor', card: o.id, player, extra: { door } });
  if (d && all.length >= d.faces.length) emit(g, { type: 'FullyUnlock', card: o.id, player });
}

void getKeyword; void keywordArgs; void tapObject; void svarAbility; void evalNum;

/** Power-up's discount: "This ability costs {X} less to activate, where X is this permanent's mana cost, if it entered this turn."
 *  Coloured symbols of the mana cost remove matching coloured symbols first, the rest comes off the generic part. */
export function powerUpSlots(g: G, o: GameObject, ab: ScriptAbility, slots: CostSlot[], player?: PlayerId, targets?: string[]): CostSlot[] {
  // "This ability costs {1} less to activate for each Island you control" (ReduceCost$ on the ability)
  if (ab.params.ReduceCost) {
    let n = 0;
    // "costs {1}{U} less to activate if ..." (Flying Drone): a mana amount taken ReduceAmount$ times, coloured symbols from coloured
    if (ab.params.ReduceAmount) {
      try {
        const times = evalNum(ctxForSource(g, o, chars(g, o).svars), ab.params.ReduceAmount);
        const off = parseManaCost(ab.params.ReduceCost.split(/\s+/).map((x) => `{${x}}`).join('')).slots;
        slots = slots.map((x) => ({ ...x }));
        for (let i = 0; i < times; i++) for (const r of off) {
          if (r.t === 'generic') slots = addGeneric(slots, -r.n);
          else if (r.t === 'color') { const k = slots.findIndex((x) => x.t === 'color' && x.c === r.c); if (k >= 0) slots.splice(k, 1); }
        }
      } catch { /* an unreadable amount takes nothing off */ }
    } else {
      try { n = evalNum(ctxForSource(g, o, chars(g, o).svars), ab.params.ReduceCost); } catch { n = 0; }
      if (n > 0) slots = addGeneric(slots.map((x) => ({ ...x })), -n);
    }
  }
  // "This ability costs {1} more to activate for each card in your hand" (Loreseeker's Stone)
  if (ab.params.RaiseCost) {
    let n = 0;
    try { n = evalNum(ctxForSource(g, o, chars(g, o).svars), ab.params.RaiseCost); } catch { n = 0; }
    if (n > 0) slots = addGeneric(slots, n);
  }
  // static cost reductions for activated abilities (Equip/Boast/Cycling discounts, "activated abilities of creatures cost {2} less")
  if (!(ab.api === 'Mana' && !ab.params.ValidTgts)) {
    const manaCount = slots.reduce((a, x) => a + (x.t === 'generic' ? x.n : x.t === 'x' ? 0 : 1), 0);
    let n = 0;
    try { n = staticAmount(g, 'ReduceCost', o, { player: player ?? o.controller, ability: ab, targets, manaCount }) - staticAmount(g, 'RaiseCost', o, { player: player ?? o.controller, ability: ab, targets, manaCount }); } catch { n = 0; }
    if (n !== 0) slots = addGeneric(slots.map((x) => ({ ...x })), -n);
  }
  // "You may spend mana as though it were mana of any color to activate those abilities" (Drana and Linvala, Scheming Fence)
  const printed = g.face(o).abilities.some((a) => a.raw === ab.raw);
  if (!printed && g.face(o).statics.some((st) => st.params.ManaConversion === 'AnyType->AnyColor' && (st.params.GainsAbilitiesOf || st.params.GainsAbilitiesOfDefined))) {
    slots = slots.map((x): CostSlot => (x.t === 'color' ? { t: 'generic', n: 1 } : x));
  }
  // "Spend only mana of the chosen color to activate this ability" (Throne of Eldraine)
  const only = ab.params.ManaRestriction === 'ChosenColor' ? o.chosen.color : undefined;
  if (only) slots = slots.flatMap((x): CostSlot[] => (x.t === 'generic' ? Array.from({ length: x.n }, (): CostSlot => ({ t: 'color', c: only })) : [x]));
  if (ab.params.PowerUp !== 'True' || !g.s.turnInfo.entered.some((e) => e.id === o.id && e.to === 'battlefield')) return slots;
  let mc;
  try { mc = parseManaCost(g.face(o).manaCost); } catch { return slots; }
  let out = slots.map((x) => ({ ...x }));
  let extra = 0;
  for (const r of mc.slots) {
    if (r.t === 'generic') { extra += r.n; continue; }
    if (r.t === 'color') {
      const i = out.findIndex((x) => x.t === 'color' && x.c === r.c);
      if (i >= 0) { out.splice(i, 1); continue; }
    }
    if (r.t !== 'x') extra += 1;
  }
  out = addGeneric(out, -extra);
  return out;
}

/** "Sac<1/Creature>" -> "Sacrifice a creature", "Blight<1>" -> "Blight 1", "Discard<1/Card>" -> "Discard a card" (decision labels). */
export function costLabel(raw: string): string {
  const m = /^([A-Za-z]+)<([^>]*)>$/.exec(raw.trim());
  if (!m) return raw;
  const [n, f, desc] = m[2].split('/');
  const what = desc ?? (f ? f.split('.')[0].toLowerCase() : '');
  const cnt = n === '1' ? (/^[aeiou]/.test(what) ? 'an' : 'a') : n;
  switch (m[1]) {
    case 'Sac': return `Sacrifice ${cnt} ${what}`;
    case 'Discard': return `Discard ${cnt} ${what || 'card'}`;
    case 'PayLife': return `Pay ${n} life`;
    case 'Blight': return `Blight ${n}`;
    case 'CollectEvidence': return `Collect evidence ${n}`;
    default: return `${m[1]} ${m[2]}`;
  }
}
