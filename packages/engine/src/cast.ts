import { during } from './why.js';
import { addEffect } from './effectsUtil.js';
import { manaKindsOf, spendKinds, tagMana } from './manaKinds.js';
import { effectAbilityActions, performEffectAbility } from './effectAbilities.js';
import { turnedFaceUp } from './replacements/turnFaceUp.js';
// CR 601.2, 602.2
import { extraLandPlays } from './statics/continuous.js';
import { FORMATS, validManaPick, type CommanderState, type PlayState, type PlayWait, type ManaPick, type PlayerId, type ObjectId, type ScriptAbility, type LegalAction, type ManaSymbol, type ManaPool, type TargetRef, type Color, type CardDef, type CardFace, type DecisionResponse } from '@commandery/shared';
import { restoreSnapshot, type G } from './core.js';
import type { GameObject, StackItem } from './state.js';
import type { Ctx } from './registry.js';
import type { Gen } from './util.js';
import { chars, hasKeyword, keywordArgs, isCreature, parseInlineScript, type Chars } from './characteristics.js';
import { pickType } from './chosenType.js';
import { parseManaCost, resolveX, xColor, addGeneric, slotsToText, emptyPool, MANA_SYMBOLS, type CostSlot } from './mana.js';
import { costWords } from './costWords.js';
import { beforeMana, afterMana, cantPayLife, parseCosts, canPayParts, payParts, costCandidates, isSummoningSick, type ParsedCosts } from './costs.js';
import { solveCost, type Solution, type SolverSource } from './manaSolver.js';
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
import { chainOf, svarAbility } from './abilities.js';
import { resolveTop } from './stack.js';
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
  // CR 605.1a: Forge, Neverwinter Charlatan
  return (ab.api === 'Mana' || ab.api === 'ManaReflected') && ab.params.ValidTgts === undefined && !ab.params.Planeswalker;
}
// CR 605.1a: Nykthos, Shrine to Nyx, Metalworker
function addsManaLater(svars: Record<string, string>, ab: ScriptAbility): boolean {
  if (ab.params.Planeswalker || ab.params.ValidTgts !== undefined) return false;
  const rest = chainOf(svars, ab).slice(1);
  return rest.some((e) => e.ab.api === 'Mana' || e.ab.api === 'ManaReflected') && rest.every((e) => e.ab.params.ValidTgts === undefined);
}

export interface ManaSource {
  obj: GameObject;
  abIdx: number;
  ab: ScriptAbility;
  options: ManaSymbol[][];
  costText: string;
  rank: number;
  inputs?: CostSlot[];
  /** Crucible of the Spirit Dragon */
  unit?: { key: string; max: number };
  pick?: ManaPick;
  /** Draugr Necromancer: options from this index on are the wild colors */
  wild?: number;
}

function restrictionAllows(g: G, src: GameObject, svars: Record<string, string>, restrict: string, spell: GameObject): boolean {
  const fc = filterCtxFor(g, src.controller, src, svars);
  for (const part of restrict.split(',').map((x) => x.trim()).filter(Boolean)) {
    const spec = /^Spell\b/.test(part) ? 'Card' + part.slice(5) : part;
    if (!/^(Card|Creature|Instant|Sorcery|Artifact|Enchantment|Planeswalker|Permanent|Legendary|Historic)\b/.test(spec)) continue;
    try { if (matchesFilter(fc, spec, spell)) return true; } catch {}
  }
  return false;
}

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
      const pc = parseCosts(abilityCost(ab));
      if (pc.unsupported.length || pc.hasX) continue;
      // Cabal Coffers
      const isFilter = pc.slots.length > 0;
      if (isFilter && ab.params.Amount !== undefined && !/^\d+$/.test(ab.params.Amount.trim())) continue;
      if (pc.parts.some((p) => p.t !== 'life' && !(p.t === 'sac' && p.filter === 'CARDNAME') && !(p.t === 'subCounter'))) continue;
      // Crucible of the Spirit Dragon, Mercadian Bazaar, Mage-Ring Network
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
      // Infernal Darkness
      if (pc.tap) {
        const to = produceManaRules(g, player, o, options[0].length).find((r) => (r.type && r.type !== 'Any') || (r.only && r.only !== 'Any'));
        if (to) options = [...new Map(options.map((opt) => (to.only ? [to.only as ManaSymbol] : opt.map(() => to.type as ManaSymbol))).map((opt) => [opt.join(''), opt])).values()];
      }
      // Draugr Necromancer: snow mana as any color
      let wild: number | undefined;
      if (spell?.special?.snowWild && c.supertypes.includes('Snow')) {
        wild = options.length;
        const seen = new Set(options.map((opt) => opt.join('')));
        options = [...options, ...(['W', 'U', 'B', 'R', 'G'] as const).map((col) => options![0].map((): ManaSymbol => col)).filter((opt) => !seen.has(opt.join('')))];
      }
      // Pillar of Origins, Cavern of Souls
      const restricted = !!ab.params.RestrictValid;
      if (restricted && !(spell && restrictionAllows(g, o, c.svars, ab.params.RestrictValid!, spell))) continue;
      let pick: ManaPick | null = null;
      try { pick = options.length > 1 ? h.manaPick?.(ctx, ab) ?? null : null; } catch { pick = null; }
      const colors = new Set(options.flat());
      let rank = colors.size * 10 + (isCreature(c) ? 5 : 0) + (pc.parts.length ? 20 : 0) + (o.commanderKey ? 3 : 0) - (restricted ? 100 : 0);
      if (pc.parts.some((p) => p.t === 'sac')) rank += 50;
      if (isFilter) rank += 200;
      const slotText = isFilter ? slotsToText(pc.slots) : '';
      out.push({
        obj: o, abIdx: i, ab, options, rank, ...(wild !== undefined ? { wild } : {}), inputs: isFilter ? pc.slots : undefined, ...(pick && !pick.oneColor && pick.amount > 1 ? { pick } : {}),
        costText: [slotText, pc.tap ? '{T}' : '', ...pc.parts.map((p) => costWords(p.raw, g.nameOf(o)))].filter(Boolean).join(', '),
      });
    }
  }
  return out;
}

const MAX_STORAGE_UNITS = 20;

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
  const rank = options.length * 10 + (restricted ? -100 : 150);
  const costText = ['{T}', `Remove storage: ${max} left`].join(', ');
  const key = `${o.id}:${abIdx}`;
  return Array.from({ length: max }, () => ({ obj: o, abIdx, ab, options, rank, costText, unit: { key, max } }));
}

export function solverSources(srcs: ManaSource[]): SolverSource[] {
  return srcs.map((s) => ({ options: s.options, rank: s.rank, group: parseCosts(s.ab.params.Cost).tap ? s.obj.id : undefined, share: s.unit?.key, inputs: s.inputs }));
}

export function lifeAllowsPhyrexian(g: G, player: PlayerId): number {
  if (cantPayLife(g, player)) return 0;
  return Math.max(0, Math.floor((g.player(player).life - 1) / 2));
}

const wantsBlack = (s: CostSlot) => (s.t === 'color' && s.c === 'B') || (s.t === 'hybrid' && (s.opts as string[]).includes('B')) || (s.t === 'twobrid' && s.c === 'B');
const paysLife = (s: CostSlot) => s.t === 'phyrexian' || (s.t === 'twobrid' && !!s.life);
// K'rrik, Son of Yawgmoth
function lifeForBlack(g: G, player: PlayerId, slots: CostSlot[]): CostSlot[] {
  if (!slots.some(wantsBlack)) return slots;
  const has = g.battlefieldOf(player).some((o) => !o.phasedOut && chars(g, o).statics.some((st) => st.params.AddKeyword === 'PayLifeInsteadOf:B'));
  return has ? slots.map((s): CostSlot => (!wantsBlack(s) ? s : s.t === 'twobrid' ? { ...s, life: true } : { t: 'phyrexian', opts: s.t === 'hybrid' ? s.opts as Color[] : ['B'] })) : slots;
}

export function canAffordSlots(g: G, player: PlayerId, asked: CostSlot[], exclude?: Set<ObjectId>, spell?: GameObject): boolean {
  if (asked.length === 0) return true;
  const slots = lifeForBlack(g, player, asked);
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

/** Activate a mana ability */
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
  const pc = parseCosts(abilityCost(ab));
  if (!canPayParts(g, player, obj, pc)) return false;
  if (feed && feed.length) {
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
  // Squandered Resources
  ctx.scratch = scratch;
  const before = { ...g.player(player).mana };
  yield* runChain(ctx, ab);
  // CR 106.12: Mana Reflection, Zendikar Resurgent, Ashnod's Altar
  const tappedForMana = /(^|\s)T(\s|$)/.test(ab.params.Cost ?? '');
  if (ab.params.ActivationLimit || ab.params.Forecast === 'True') g.s.abilityUses[`act:${obj.id}:${abIdx}@${g.s.turn}`] = (g.s.abilityUses[`act:${obj.id}:${abIdx}@${g.s.turn}`] ?? 0) + 1;
  if (ab.params.GameActivationLimit) g.s.abilityUses[`game:${obj.id}:${abIdx}`] = (g.s.abilityUses[`game:${obj.id}:${abIdx}`] ?? 0) + 1;
  if (tappedForMana) yield* applyProduceManaReplacements(g, player, obj, before);
  const after = g.player(player).mana;
  const produced: ManaSymbol[] = [];
  for (const sy of MANA_SYMBOLS) for (let k = before[sy]; k < after[sy]; k++) produced.push(sy);
  // Desolation
  if (tappedForMana && chars(g, obj).types.includes('land')) (g.s.turnInfo.tally ??= {})[`tapland:${player}`] = 1;
  if (tappedForMana) emit(g, { type: 'TapsForMana', card: obj.id, player, extra: { ability: abIdx, produced } });
  yield* resolveManaTriggers(g);
  return true;
}

/** Mana Reflection, Nyxbloom Ancient, Infernal Darkness, Reality Twist, False Dawn, Quarum Trench Gnomes, Damping Sphere */
function produceManaRules(g: G, player: PlayerId, source: GameObject, total: number): { times?: number; type?: ManaSymbol | 'Any'; only?: ManaSymbol | 'Any'; color?: ManaSymbol; from?: ManaSymbol }[] {
  const out: ReturnType<typeof produceManaRules> = [];
  const sym = (s: string): ManaSymbol | 'Any' => (s === 'Any' ? 'Any' : (({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', colorless: 'C' } as Record<string, ManaSymbol>)[s.toLowerCase()] ?? (s as ManaSymbol)));
  // False Dawn, Hall of Gemstone, Quarum Trench Gnomes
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
      // False Dawn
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

/** CR 605.5a, 603.8 */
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

export function costModifiers(g: G, player: PlayerId, obj: GameObject, targets?: string[], alt?: string, x = 0, item?: StackItem): number {
  const raise = staticAmount(g, 'RaiseCost', obj, { player, targets, alt });
  const reduce = staticAmount(g, 'ReduceCost', obj, { player, targets, alt, x, item });
  return raise - reduce;
}

function capX(g: G, player: PlayerId, source: GameObject, svars: Record<string, string>, expr: string | undefined, max: number): number {
  if (expr === undefined) return max;
  try { return Math.max(0, Math.min(max, evalNum(ctxFor(g, { controller: player, source, svars }), expr))); } catch { return max; }
}

/** CR 601.2f */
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
/** Jade Leech, Sapphire Leech */
export function coloredRaises(g: G, player: PlayerId, obj: GameObject, targets?: string[], alt?: string): string[] {
  const collect: string[] = [];
  staticAmount(g, 'RaiseCost', obj, { player, targets, alt, collect });
  return collect.filter((c) => MANA_TEXT.test(c));
}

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

/** Liesa, Shroud of Dusk */
export const taxInLife = (def: CardDef | undefined): boolean => !!def?.faces[0].statics.some((st) => st.api === 'ReduceCost' && st.params.ValidCard === 'Card.Self+wasCastFromCommand');

export function commanderTax(g: G, player: PlayerId, obj: GameObject): number {
  if (!inCommandZone(obj)) return 0;
  if (taxInLife(g.def(obj))) return 0;
  const p = g.player(player);
  return 2 * (obj.commanderKey ? p.cmdrCasts[obj.commanderKey] ?? 0 : p.signatures?.[obj.signatureKey!]?.casts ?? 0);
}

const inCommandZone = (obj: GameObject): boolean => (!!obj.commanderKey || !!obj.signatureKey) && obj.zone === 'command';

export function signatureWaits(g: G, player: PlayerId, obj: GameObject): boolean {
  if (!obj.signatureKey) return false;
  const of = g.player(obj.owner).signatures?.[obj.signatureKey]?.of;
  return obj.owner !== player || !g.battlefieldOf(player).some((o) => o.commanderKey === of && !o.phasedOut);
}

export function commanderLocked(g: G, player: PlayerId, obj: GameObject): boolean {
  if (!FORMATS[g.s.format].oneCommanderFromZone || !obj.commanderKey || obj.zone !== 'command') return false;
  return Object.entries(g.player(player).cmdrCasts).some(([key, n]) => n > 0 && key !== obj.commanderKey);
}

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
  if (!opts.some((x) => canAffordSlots(g, player, reduceForAffordability(g, player, o, totalCastSlots(g, player, x, discountX(g, player, x))), undefined, o))) return { cost, castWait: 'mana' };
  return { cost };
}

export function* payManaCostFor(g: G, player: PlayerId, pc: ParsedCosts, source: GameObject | undefined, ctx: Ctx | undefined, cancellable: boolean): Gen<boolean> {
  const slots = resolveX(pc.slots, ctx?.x ?? 0);
  const r = yield* payManaSlots(g, player, slots, source, cancellable);
  if (r && ctx) ctx.scratch.manaByColor = r.byColor ?? {};
  return r !== null;
}

export interface Spent {
  total: number;
  colors: Color[];
  byColor?: Partial<Record<Color, number>>;
  phyLife?: number;
  kinds?: Record<string, number>;
}

function sourceClass(g: G, s: ManaSource): string {
  const o = s.obj;
  const attached = g.s.battlefield.filter((id) => g.obj(id)?.attachedTo === o.id).length;
  return [o.cardId ?? o.token?.script ?? 'x', o.faceIndex, o.isToken ? 't' : 'c', o.faceDown ? 'fd' : '', JSON.stringify(o.counters), attached, o.commanderKey ?? '',
    isSummoningSick(g, o) ? 'sick' : '', s.options.map((x) => x.join('')).join('|'), s.rank, s.costText].join('~');
}

export function paymentIsUnambiguous(g: G, player: PlayerId, slots: CostSlot[], srcs: ManaSource[]): boolean {
  const p = g.player(player);
  if (slots.some(paysLife)) return false;
  const sol = solveCost(slots, p.mana, solverSources(srcs), { life: p.life, allowLife: !cantPayLife(g, player) });
  if (!sol) return false;
  if (sol.phyLife > 0) return false;
  const byClass = new Map<string, number[]>();
  for (const t of sol.taps) {
    const src = srcs[t.src];
    if (src.costText.replace('{T}', '').replace(/[, ]/g, '') !== '') return false;
    const k = sourceClass(g, src);
    const arr = byClass.get(k) ?? [];
    arr.push(t.src);
    byClass.set(k, arr);
  }
  for (const [k, used] of byClass) {
    const members = srcs.map((s2, i) => ({ s2, i })).filter((x) => sourceClass(g, x.s2) === k).map((x) => x.i);
    const drop = new Set(members.slice(0, members.length - used.length + 1));
    const rest = srcs.filter((_, i) => !drop.has(i));
    if (solveCost(slots, p.mana, solverSources(rest), { life: p.life, allowLife: !cantPayLife(g, player) })) return false;
  }
  return true;
}

// Mana Vault, Basalt Monolith
const untapsAlone = (c: Chars): boolean => !c.replacements.some((r) => r.api === 'Untap');

/** Sol Ring: the plan that makes the least spare mana, then the one using the plainest sources */
// CR 702.44a
function wantsColors(g: G, spell: GameObject | undefined): boolean {
  if (!spell) return false;
  const c = chars(g, spell);
  return c.keywords.some((k) => /sunburst/i.test(k)) || Object.values(c.svars).some((v) => /^Count\$(Converge|ManaColorsPaid)\b/.test(v));
}

function solveColorful(slots: CostSlot[], pool: ManaPool, sources: SolverSource[], opts: Parameters<typeof solveCost>[3]): Solution | null {
  const free = slots.reduce((n, s) => n + (s.t === 'generic' ? s.n : 0), 0);
  const has = new Set(slots.flatMap((s) => (s.t === 'color' ? [s.c as string] : [])));
  const more = (['W', 'U', 'B', 'R', 'G'] as Color[]).filter((c) => !has.has(c) && (pool[c] > 0 || sources.some((s) => s.options.some((o) => o.includes(c)))));
  const sets = Array.from({ length: 1 << more.length }, (_, i) => more.filter((_c, k) => i & (1 << k))).filter((x) => x.length && x.length <= free).sort((a, b) => b.length - a.length);
  for (const set of sets) {
    const sol = solveCost([...slots.filter((s) => s.t !== 'generic'), ...set.map((c) => ({ t: 'color' as const, c })), { t: 'generic', n: free - set.length }], pool, sources, opts);
    if (sol && !sol.phyLife) return sol;
  }
  return null;
}

function planPayment(g: G, player: PlayerId, slots: CostSlot[], srcs: ManaSource[], colorful = false): Solution | null {
  const p = g.player(player);
  const opts = { life: p.life, allowLife: !cantPayLife(g, player) };
  const plain = solverSources(srcs);
  const base = solveCost(slots, p.mana, plain, opts);
  if (!base) return null;
  const bright = colorful && solveColorful(slots, p.mana, plain, opts);
  if (bright) return bright;
  const big = srcs.flatMap((s, i) => (!s.inputs && !s.unit && s.options.every((o) => o.length > 1) && !s.ab.params.SubAbility && !s.ab.params.RestrictValid
    && tapOnly(s.ab) && untapsAlone(chars(g, s.obj)) ? [i] : []));
  if (!big.length) return base;
  const moved = (ids: number[], by: number) => solveCost(slots, p.mana, plain.map((s, i) => (ids.includes(i) ? { ...s, rank: s.rank + by } : s)), opts);
  const tries = [moved(big, -1000), moved(big, 1000), ...(big.length > 1 && big.length <= 6 ? big.map((i) => moved([i], -1000)) : [])];
  const score = (x: Solution) => [x.phyLife, x.taps.reduce((n, t) => n + srcs[t.src].options[t.option].length, 0), x.taps.reduce((n, t) => n + srcs[t.src].rank, 0)];
  const better = (a: number[], b: number[]) => { const i = a.findIndex((n, k) => n !== b[k]); return i >= 0 && a[i] < b[i]; };
  return tries.reduce<Solution>((best, x) => (x && better(score(x), score(best)) ? x : best), base);
}

function tapOnly(ab: ScriptAbility): boolean {
  const pc = parseCosts(abilityCost(ab));
  return pc.tap && !pc.untap && !pc.parts.length && !pc.slots.length;
}

const PLAIN_MANA = new Set(['Cost', 'Produced', 'Amount', 'SpellDescription', 'AILogic', 'Intrinsic']);
/** Chromatic Lantern: each source to show in place of another ability of the same card */
function shownInstead(g: G, srcs: ManaSource[]): Map<ManaSource, ManaSource> {
  const out = new Map<ManaSource, ManaSource>();
  // Adarkar Wastes
  const hurts = (s: ManaSource) => /^DB\$ DealDamage \| (?=.*Defined\$ You\b)(?!.*SubAbility)/.test(chars(g, s.obj).svars[s.ab.params.SubAbility ?? ''] ?? '');
  const simple = (s: ManaSource, orHurts = false) => !s.unit && !s.inputs && !s.pick && tapOnly(s.ab)
    && Object.keys(s.ab.params).every((k) => PLAIN_MANA.has(k) || (orHurts && k === 'SubAbility' && hurts(s)));
  const makes = (s: ManaSource) => new Set(s.options.map((o) => o.join('')));
  for (const [i, a] of srcs.entries()) {
    if (!simple(a, true)) continue;
    const mine = makes(a);
    const by = srcs.find((b, j) => {
      if (i === j || b.obj !== a.obj || !simple(b)) return false;
      const theirs = makes(b);
      return [...mine].every((m) => theirs.has(m)) && (theirs.size > mine.size || j < i || !simple(a));
    });
    if (by) out.set(a, by);
  }
  return out;
}

export function* payManaSlots(g: G, player: PlayerId, asked: CostSlot[], source: GameObject | undefined, cancellable: boolean, label = '', excludeSources?: Set<ObjectId>, spell?: GameObject): Gen<Spent | null> {
  if (asked.length === 0) return { total: 0, colors: [] };
  const slots = lifeForBlack(g, player, asked);
  const exclude = excludeSources ?? new Set<ObjectId>();
  const srcs = manaSources(g, player, exclude, spell);
  const p = g.player(player);
  const phyCount = slots.filter(paysLife).length;
  const colorful = wantsColors(g, spell);
  const plan = planPayment(g, player, slots, srcs, colorful);
  const canAuto = plan !== null;
  const aux: PaymentAux = { slots, sources: srcs, phyCount };
  const policy = p.stops.autoPay ?? 'whenUnambiguous';
  const autoNow = canAuto && policy !== 'never' && (policy === 'always' || paymentIsUnambiguous(g, player, slots, srcs));
  const instead = autoNow ? new Map<ManaSource, ManaSource>() : shownInstead(g, srcs);
  const shown = (t: { src: number; option: number }) => {
    const src = srcs[t.src]!;
    const by = instead.get(src);
    return by ? { id: by.obj.id, ability: by.abIdx, option: by.options.findIndex((o) => o.join('') === src.options[t.option].join('')) } : { id: src.obj.id, ability: src.abIdx, option: t.option };
  };
  const resp: DecisionResponse = autoNow ? { kind: 'payMana', auto: true } : yield {
    kind: 'payMana', player, sourceId: source?.id, prompt: `Pay ${slotsToText(slots)}${label ? ' for ' + label : ''}`,
    cost: slotsToText(slots), pool: { ...p.mana },
    sources: srcs.filter((s, i) => !instead.has(s) && (!s.unit || srcs.findIndex((s2) => s2.unit?.key === s.unit!.key) === i))
      .map((s) => ({ id: s.obj.id, ability: s.abIdx, options: s.options, activationCostText: s.costText, ...(s.unit ? { units: s.unit.max } : {}), ...(s.pick ? { pick: s.pick } : {}) })),
    phyrexian: phyCount, canAutoPay: canAuto, cancellable, aux,
    ...(plan ? { autoPlan: plan.taps.map(shown) } : {}),
  } as never;
  if (resp.kind === 'cancel') return null;
  if (resp.kind !== 'payMana') return null;
  let useTaps: { src: ManaSource; option: number; feed?: ManaSymbol[]; exact?: ManaSymbol[] }[] = [];
  let poolAvail: ManaPool = { ...p.mana };
  let forcedLife = -1;
  if (resp.auto) {
    const sol = planPayment(g, player, slots, srcs, colorful);
    if (!sol) return null;
    useTaps = sol.taps.map((t) => ({ src: srcs[t.src], option: t.option, feed: t.feed }));
    useTaps = g.combo.paid(g, player, useTaps, (taps) => {
      const all = { ...p.mana };
      const like = taps.map((t) => srcs.find((s) => !s.unit && !s.inputs && s.obj.id === t.id && s.abIdx === t.ability && !!s.options[t.option]));
      if (like.some((s) => !s)) return null;
      taps.forEach((t, i) => { for (const sy of like[i]!.options[t.option]) all[sy]++; });
      return solveCost(slots, all, [], { life: p.life, allowLife: false }) ? taps.map((t, i) => ({ src: like[i]!, option: t.option })) : null;
    });
  } else {
    useTaps = [];
    const taken = new Set<number>();
    for (const t of resp.tap) {
      const si = srcs.findIndex((s, i) => !taken.has(i) && s.obj.id === t.id && s.abIdx === t.ability);
      if (si < 0) return null;
      taken.add(si);
      const src = srcs[si];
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
  const todo = useTaps.slice();
  const pool = () => g.player(player).mana;
  const feedFor = (t: { src: ManaSource; feed?: ManaSymbol[] }): ManaSymbol[] | null => {
    if (!t.src.inputs) return [];
    if (t.feed) return t.feed;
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
    const swap = t.src.wild !== undefined && t.option >= t.src.wild ? t.src.options[t.option] : undefined;
    const had = { ...g.player(player).mana };
    const ok = yield* activateManaAbility(g, player, o, t.src.abIdx, swap ? 0 : t.option, t.src.inputs ? feedFor(t) ?? [] : undefined, 0, t.exact);
    if (!ok) return null;
    if (swap) {
      const mana = g.player(player).mana;
      let i = 0;
      for (const sy of MANA_SYMBOLS) while (mana[sy] > had[sy] && i < swap.length) { mana[sy]--; mana[swap[i++]]++; }
    }
  }
  const pnow = g.player(player).mana;
  const added = emptyPool();
  for (const sy of MANA_SYMBOLS) added[sy] = pnow[sy] - before[sy];
  if (!resp.auto) for (const sy of MANA_SYMBOLS) poolAvail[sy] = Math.max(0, Math.min(pnow[sy], poolAvail[sy] + Math.max(0, added[sy])));
  else for (const sy of MANA_SYMBOLS) poolAvail[sy] = pnow[sy];
  const lastly = { life: p.life, allowLife: forcedLife !== 0 };
  const sol2 = (colorful && solveColorful(slots, poolAvail, [], lastly)) || solveCost(slots, poolAvail, [], lastly);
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
      // Filter_TYPE_N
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
    } catch {}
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

export function landPlaysLeft(g: G, player: PlayerId): number {
  const p = g.player(player);
  return 1 + p.landsPlayableExtra + staticAmount(g, 'AdditionalLandDrop', player) + extraLandPlays(g, player) - p.landsPlayed;
}

export function canPlayLandNow(g: G, player: PlayerId, card?: GameObject): boolean {
  if (queryStatic(g, 'CantPlayLand', player, { card })) return false;
  return sorceryTiming(g, player) && landPlaysLeft(g, player) > 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Cast options
// ---------------------------------------------------------------------------------------------------------------
export interface CastOption {
  obj: GameObject;
  faceIndex: number;
  alt?: string;
  label: string;
  slots: CostSlot[];
  hasX: boolean;
  extra: ParsedCosts | null; // non-mana costs (flashback sacrifice etc.)
  castFrom: GameObject['zone'];
  commander: boolean;
  timing?: 'sorcery' | 'instant';
  limitKey?: string;
  anyMana?: 'color' | 'type' | 'snow';
}

/** CR 702.61 */
export function splitSecondActive(g: G): boolean {
  return g.s.stack.some((it) => it.kind === 'spell' && !!g.obj(it.id) && hasKeyword(chars(g, g.obj(it.id)!), 'Split second'));
}

function faceFor(g: G, obj: GameObject, idx: number): CardFace | undefined {
  const d = g.def(obj);
  if (!d) return obj.token ? obj.token.face : undefined;
  return d.faces[idx];
}

export interface MayPlayGrant { free: boolean; /** MayPlayWithFlash$ */ flash?: boolean; /** MayPlayLimit$ */ limitKey?: string; /** the object granting it */ source?: ObjectId; /** MayPlayAltManaCost$: Bolas's Citadel */ altCost?: string; /** RaiseCost$: Into the Pit, Dragon Man, Reformed Robot */ raiseCost?: string; /** MayPlayIgnoreColor / IgnoreType */ anyMana?: 'color' | 'type' | 'snow'; /** Sabin, Master Monk, Brokkos, Apex of Forever */ onlyAlt?: string; /** Kess, Dissident Mage */ exileAfter?: boolean }
const MAYPLAY_OK = new Set(['Mode', 'MayPlay', 'Affected', 'AffectedZone', 'EffectZone', 'MayPlayWithoutManaCost', 'Description', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'PresentPlayer', 'MayPlayLimit', 'MayPlayAltManaCost', 'ValidAfterStack', 'RaiseCost', 'MayPlayText', 'MayPlayIgnoreColor', 'MayPlayIgnoreType', 'MayPlaySnowIgnoreColor', 'MayPlayWithFlash', 'ValidSA', 'MayPlayPlayer', 'ReplaceGraveyard', 'MayLookAt', 'Secondary']);
function mayPlayFor(g: G, src: GameObject, who: string | undefined, player: PlayerId, card: GameObject): boolean {
  switch (who) {
    case undefined: return src.controller === player;
    case 'Player': return true;
    case 'Player.Active': case 'ActivePlayer': return g.s.activePlayer === player;
    case 'CardOwner': return card.owner === player;
    case 'Exiler': return card.special?.exiledBy === player;
    default: return false;
  }
}
const anyManaOf = (p: Record<string, string>): 'color' | 'type' | 'snow' | undefined => (p.MayPlayIgnoreType === 'True' ? 'type' : p.MayPlayIgnoreColor === 'True' ? 'color' : p.MayPlaySnowIgnoreColor === 'True' ? 'snow' : undefined);
// Draugr Necromancer
const snowSpell = (o: GameObject): GameObject => ({ ...o, special: { ...o.special, snowWild: true } });
const mayPlayCache = new WeakMap<G, { ver: number; player: PlayerId; map: Map<ObjectId, MayPlayGrant> }>();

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
      if (Object.keys(st.params).some((k) => !MAYPLAY_OK.has(k))) continue;
      const ez = (st.params.EffectZone ?? 'Battlefield').toLowerCase();
      if (ez !== 'all' && !ez.split(',').includes(src.zone)) continue;
      const cx = ctxForSource(g, src, svars);
      try { if (!conditionOk(cx, st.params)) continue; } catch { continue; }
      const who = st.params.MayPlayPlayer;
      if (!who && src.controller !== player) continue;
      if (st.params.MayPlayDontGrantZonePermissions === 'True') continue;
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
            // ValidAfterStack$: Serra Paragon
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
  // Sen Triplets, Xanathar, Guild Kingpin
  for (const e of g.s.effects) {
    const sp = e.st?.line.params;
    if (!e.st || !sp || sp.MayPlay !== 'True' || e.controller !== player) continue;
    const src = e.source ? g.s.objects[e.source] ?? g.s.lki[e.source]?.obj : undefined;
    const fc = withRemembered(filterCtxFor(g, player, src, e.st.svars), e.st.remembered);
    for (const z of (sp.AffectedZone ?? '').toLowerCase().split(',').map((x) => x.trim())) {
      for (const p of g.s.seatOrder) {
        for (const id of z === 'library' ? g.s.lists[p].library.slice(-1) : z === 'hand' || z === 'graveyard' ? g.s.lists[p][z] : []) {
          const cand = g.s.objects[id];
          if (!cand || !matchesFilter(fc, sp.Affected ?? 'Card', cand)) continue;
          const prev = map.get(id);
          map.set(id, { ...prev, free: sp.MayPlayWithoutManaCost === 'True' || !!prev?.free, source: prev?.source ?? e.source, ...(sp.MayPlayAltManaCost && !prev ? { altCost: sp.MayPlayAltManaCost } : {}), ...(prev?.anyMana ?? anyManaOf(sp) ? { anyMana: prev?.anyMana ?? anyManaOf(sp) } : {}) });
        }
      }
    }
  }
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
    for (const id of left) { const prev = map.get(id); map.set(id, { free: gr.free || !!prev?.free, source: prev?.source ?? gr.source, ...(gr.altCost && !prev ? { altCost: gr.altCost } : {}), ...(gr.raiseCost && !prev ? { raiseCost: gr.raiseCost } : {}), ...(prev?.anyMana ?? gr.anyMana ? { anyMana: prev?.anyMana ?? gr.anyMana } : {}) }); }
  }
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
    // Brazen Cannonade
    case 'endOfCombatYourNextTurn': return taken <= gr.taken || (taken === gr.taken + 1 && !(g.s.activePlayer === gr.player && ['main2', 'end', 'cleanup'].includes(g.s.step)));
    case 'whileSource': return !!gr.source && g.s.objects[gr.source]?.zone === 'battlefield';
  }
}

export function prunePlayGrants(g: G): void {
  if (!g.s.playGrants?.length) return;
  const keep = g.s.playGrants.filter((gr) => gr.objs.some((id) => g.s.objects[id]) && (gr.until === 'eot' ? false : playGrantActive(g, gr)));
  if (keep.length !== g.s.playGrants.length) { g.s.playGrants = keep; g.touch(); }
}

/** Heirloom Epic */
/** Skeleton Scavengers */
const activationCost = (g: G, o: GameObject, c: Chars, ab: ScriptAbility): ParsedCosts => {
  const each = /^Mana<(\d+)\\(\w+)>$/.exec(ab.params.Cost ?? '');
  return parseCosts(each ? String(Number(each[1]) * evalNum(ctxForSource(g, o, c.svars), each[2])) : abilityCost(ab));
};
const abilityCost = (ab: ScriptAbility) => (ab.params.TapCreaturesForMana === 'True' ? ab.params.Cost?.replace(/^(\d+)\b/, 'TapCreatures<$1>') : ab.params.Cost);

function staticAlternativeCosts(g: G, player: PlayerId, obj: GameObject): { cost: string; label: string; limitKey?: string; flash?: boolean }[] {
  const out: { cost: string; label: string; limitKey?: string; flash?: boolean }[] = [];
  const consider = (st: ScriptAbility, src: GameObject, svars: Record<string, string>, si = 0) => {
    const p = st.params;
    // As Foretold, Darksteel Monolith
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
    // Kentaro, the Smiling Cat
    const sub = p.XAlternative ? /^Spell\.(\w+)$/.exec(p.ValidSA ?? '')?.[1] : undefined;
    if (p.ValidSA && p.ValidSA !== 'Spell' && p.ValidSA !== 'Spell.Self' && !sub) return;
    const fc = filterCtxFor(g, src.controller, src, svars);
    fc.selfIds = [src.id];
    if (sub && !matchesFilter(fc, `Card.${sub}`, obj)) return;
    if (p.ValidCard && !matchesFilter(fc, p.ValidCard, obj)) return;
    if (p.ValidSA === 'Spell.Self' && src.id !== obj.id) return;
    if (p.ValidPlayer && !matchesFilter(fc, p.ValidPlayer, player)) return;
    const ez = (p.EffectZone ?? 'Battlefield').toLowerCase();
    if (ez !== 'all' && !ez.split(',').includes(src.zone)) return;
    try { if (!conditionOk(ctxForSource(g, src, svars), p)) return; } catch { return; }
    // Kentaro, the Smiling Cat
    const cost = p.XAlternative === 'Count$CardManaCost' ? String(chars(g, obj).cmc) : p.Cost;
    out.push({ cost, label: p.Description ?? 'alternative cost' });
  };
  const c0 = chars(g, obj);
  for (const st of c0.statics) consider(st, obj, c0.svars);
  for (const id of g.s.battlefield) {
    const src = g.s.objects[id];
    if (!src || src.id === obj.id || (src.controller !== player && !chars(g, src).statics.some((s) => s.params.MayPlayPlayer || (s.api.split(',').includes('AlternativeCost') && !s.params.ValidPlayer && s.params.ValidSA === 'Spell')))) continue; // Dream Halls
    const c = chars(g, src);
    c.statics.forEach((st, si) => consider(st, src, c.svars, si));
  }
  return out;
}

/** CR 608.2g */
export const forcedPlay: { objId: ObjectId | null; free: boolean; cost?: string; alt?: string; anyMana?: 'color' | 'type' | 'snow'; less?: number; more?: string; copy?: boolean } = { objId: null, free: false };

const TWO_SPELLS = new Set<string>(['modal_dfc', 'split', 'adventure', 'omen']);

// Deflecting Swat
function shortReason(text: string): string {
  const t = text.replace(/\s*\(.*\)\s*$/, '').replace(/^If [^,]*, you may cast this spell (without paying its mana cost).*$/, '$1');
  return t.length <= 60 ? t : `${t.slice(0, 57).replace(/\{[^}]*$/, '').replace(/\s+\S*$/, '')}...`;
}

export function castOptionsFor(g: G, player: PlayerId, obj: GameObject): CastOption[] {
  if (obj.variant) return [];
  if (forcedPlay.objId === obj.id && g.def(obj) && !obj.isToken) {
    const d0 = g.def(obj)!;
    const fcount = TWO_SPELLS.has(d0.layout) ? d0.faces.length : 1;
    const forced: CastOption[] = [];
    const adjusted = (slots: CostSlot[]) => addGeneric(forcedPlay.more ? [...slots, ...parseManaCost(forcedPlay.more.split(/\s+/).map((s) => `{${s}}`).join('')).slots] : slots, -(forcedPlay.less ?? 0));
    const faceList = forcedPlay.alt === 'prepared' ? [d0.faces.length - 1] : Array.from({ length: fcount }, (_, i) => i);
    for (const fi of faceList) {
      const f = d0.faces[fi];
      if (!f || f.types.cardTypes.includes('Land')) continue;
      const pc = parseManaCost(f.manaCost);
      if (forcedPlay.cost !== undefined) {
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
    // Gravecrawler and Rooftop Storm
    if (!grant.free && !grant.altCost && !d0.faces[0]!.types.cardTypes.includes('Land')) for (const alt of staticAlternativeCosts(g, player, obj)) {
      if (alt.limitKey && grant.limitKey) continue;
      const pcs = parseCosts(alt.cost), more = grant.raiseCost ? parseCosts(grant.raiseCost.trim()) : null;
      if ([pcs, more].some((x) => x && (x.unsupported.length || x.tap || x.untap))) continue;
      const extra = pcs.parts.length && more?.parts.length ? { ...pcs, parts: [...pcs.parts, ...more.parts] } : pcs.parts.length ? pcs : more?.parts.length ? more : null;
      out.push({ obj, faceIndex: 0, alt: 'mayplay', label: `${d0.faces[0]!.name} (from ${obj.zone}, ${shortReason(alt.label)})`, slots: [...pcs.slots, ...(more?.slots ?? [])], hasX: pcs.hasX, extra, castFrom: obj.zone, commander: false, ...(alt.limitKey ? { limitKey: alt.limitKey } : {}), ...(alt.flash ? { timing: 'instant' as const } : {}) });
    }
    if (grant.anyMana) for (const o of out.slice(before)) o.anyMana = grant.anyMana;
    if (grant.flash) for (const o of out.slice(before)) o.timing = 'instant';
  }
  const d = g.def(obj);
  if (!d || obj.isToken) return out;
  const zone = obj.zone;
  // Underworld Breach
  const kwsOf = (f: { keywords: string[] }): string[] => (f === d.faces[0] && obj.faceIndex === 0 ? [...new Set([...f.keywords, ...chars(g, obj).keywords, ...grantedAsSpell()])] : f.keywords);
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
    // CR 702.127
    if (f.keywords.some((k) => keywordName(k) === 'Aftermath')) continue;
    const pc = parseManaCost(f.manaCost);
    out.push({
      obj, faceIndex: fi, label: fi === 0 ? f.name : f.name, slots: pc.slots, hasX: pc.hasX, extra: null, castFrom: zone,
      commander: inCommandZone(obj), alt: undefined,
    });
  }
  // Force of Will, Fireblast, Fist of Suns
  if ((zone === 'hand' || zone === 'command') && !obj.faceDown) {
    for (const alt of staticAlternativeCosts(g, player, obj)) {
      const pcs = parseCosts(alt.cost);
      if (pcs.unsupported.length || pcs.tap || pcs.untap) continue;
      const f = d.faces[0];
      if (f.types.cardTypes.includes('Land')) continue;
      out.push({ obj, faceIndex: 0, alt: 'altcost', label: `${f.name} (${shortReason(alt.label)})`, slots: pcs.slots, hasX: pcs.hasX, extra: pcs.parts.length ? pcs : null, castFrom: zone, commander: inCommandZone(obj), ...(alt.limitKey ? { limitKey: alt.limitKey } : {}), ...(alt.flash ? { timing: 'instant' as const } : {}) });
    }
  }
  // CR 702.37, 702.168
  if ((zone === 'hand' || zone === 'command') && d.faces[0] && !obj.faceDown) {
    const f0 = d.faces[0];
    if (f0.keywords.some((k) => ['Morph', 'Megamorph', 'Disguise'].includes(keywordName(k)))) {
      out.push({ obj, faceIndex: 0, alt: 'facedown', label: `Face-down creature (${f0.name})`, slots: parseManaCost('{3}').slots, hasX: false, extra: null, castFrom: zone, commander: inCommandZone(obj) });
    }
  }
  // CR 702.27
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
  // CR 702.74
  if ((zone === 'hand' || zone === 'command') && !obj.faceDown) {
    const f = d.faces[0];
    for (const k of kwsOf(f)) {
      if (keywordName(k) !== 'Evoke') continue;
      const epcs = parseCosts(keywordArg(k).split(':')[0]);
      if (epcs.unsupported.length || epcs.tap || epcs.untap) continue;
      out.push({ obj, faceIndex: 0, alt: 'evoke', label: `${f.name} (evoke)`, slots: epcs.slots, hasX: epcs.hasX, extra: epcs.parts.length ? epcs : null, castFrom: zone, commander: inCommandZone(obj) });
    }
  }
  // CR 702.152
  if ((zone === 'hand' || zone === 'command' || grant?.onlyAlt === 'blitz') && !obj.faceDown) {
    const f = d.faces[0];
    for (const k of kwsOf(f)) {
      if (keywordName(k) !== 'Blitz') continue;
      const bpcs = parseCosts(keywordArg(k).split(':')[0]);
      if (bpcs.unsupported.length || bpcs.tap || bpcs.untap) continue;
      out.push({ obj, faceIndex: 0, alt: 'blitz', label: `${f.name} (blitz)`, slots: bpcs.slots, hasX: bpcs.hasX, extra: bpcs.parts.length ? bpcs : null, castFrom: zone, commander: inCommandZone(obj) });
    }
  }
  // CR 702.96
  if ((zone === 'hand' || zone === 'command') && !obj.faceDown) {
    const f = d.faces[0];
    for (const k of kwsOf(f)) {
      if (keywordName(k) !== 'Overload') continue;
      const opcs = parseCosts(keywordArg(k));
      if (opcs.unsupported.length || opcs.tap || opcs.untap) continue;
      out.push({ obj, faceIndex: 0, alt: 'overload', label: `${f.name} (overload)`, slots: opcs.slots, hasX: opcs.hasX, extra: opcs.parts.length ? opcs : null, castFrom: zone, commander: inCommandZone(obj) });
    }
  }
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
      // CR 702.176
      else if (kn === 'Impending') { alt = 'impending'; costStr = keywordArg(k).split(':')[1] ?? ''; }
      else if (kn === 'Emerge') alt = 'emerge';
      // CR 702.137
      else if (kn === 'Spectacle') { alt = 'spectacle'; ok = g.opponentsThisTurn(player).some((p) => g.player(p).lifeLost > 0); }
      // CR 702.117
      else if (kn === 'Surge') { alt = 'surge'; ok = (ti.cast[player] ?? []).length > 0; }
      // CR 702.76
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
      // CR 702.173
      else if (kn === 'Freerunning') {
        alt = 'freerunning';
        ok = Object.values(ti.damageDealtToPlayers ?? {}).some((n) => n > 0) && (ti.combatDamageDealtBy ?? []).some((id) => {
          const o = g.obj(id) ?? g.s.lki[id]?.obj;
          if (!o || o.controller !== player) return false;
          return !!o.commanderKey || chars(g, o).subtypes.includes('Assassin') || chars(g, o).keywords.includes('Changeling');
        });
      }
      // CR 702.190
      else if (kn === 'Sneak') {
        alt = 'sneak'; timing = 'instant';
        ok = g.s.step === 'declareBlockers' && !!g.s.combat?.attackers.some((a) => !a.blocked && g.obj(a.id)?.controller === player);
        costStr = `${cost} Return<1/Creature.attacking+unblocked+YouCtrl/unblocked attacker you control>`;
      }
      // Web-slinging
      else if (kn === 'Web-slinging') { alt = 'webslinging'; costStr = `${cost} Return<1/Creature.tapped+YouCtrl/tapped creature you control>`; }
      // MayFlashCost
      else if (kn === 'MayFlashCost') { alt = 'flashcost'; timing = 'instant'; costStr = ''; }
      // Ward of Lights, Mystic Veil
      else if (kn === 'MayFlashSac') { alt = 'flashsac'; timing = 'instant'; costStr = ''; ok = !sorceryTiming(g, player); }
      // CR 702.48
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
  // CR 702.102
  if (zone === 'hand' && !obj.faceDown && d.faces.length === 2 && d.faces[0].keywords.includes('Fuse')) {
    const a = parseManaCost(d.faces[0].manaCost), b = parseManaCost(d.faces[1].manaCost);
    out.push({ obj, faceIndex: 0, alt: 'fuse', label: `${d.faces[0].name} // ${d.faces[1].name} (fused)`, slots: [...a.slots, ...b.slots], hasX: a.hasX || b.hasX, extra: null, castFrom: zone, commander: false });
  }
  // CR 702.170, 702.185
  if (zone === 'exile' && obj.owner === player && d.faces[0]) {
    const f = d.faces[0];
    if (typeof obj.special?.plotted === 'number' && obj.special.plotted < g.s.turn) out.push({ obj, faceIndex: 0, alt: 'plot', label: `${f.name} (plotted)`, slots: [], hasX: false, extra: null, castFrom: 'exile', commander: false, timing: 'sorcery' });
    if (typeof obj.special?.warpedTurn === 'number' && obj.special.warpedTurn < g.s.turn) {
      const pc = parseManaCost(f.manaCost);
      out.push({ obj, faceIndex: 0, alt: 'warped', label: `${f.name} (from exile)`, slots: pc.slots, hasX: pc.hasX, extra: null, castFrom: 'exile', commander: false });
    }
  }
  // CR 702.143
  if (zone === 'exile' && obj.foretoldTurn !== undefined && obj.foretoldTurn < g.s.turn && obj.owner === player) {
    const f = d.faces[0];
    for (const k of f.keywords) {
      if (keywordName(k) !== 'Foretell') continue;
      const pcs = parseCosts(keywordArg(k));
      if (pcs.unsupported.length) continue;
      out.push({ obj, faceIndex: 0, alt: 'foretell', label: `${f.name} (foretold)`, slots: pcs.slots, hasX: pcs.hasX, extra: pcs.parts.length ? pcs : null, castFrom: 'exile', commander: false });
    }
    // Ethereal Valkyrie
    const red = obj.special?.foretoldReduce as number | undefined;
    if (red && !f.types.cardTypes.includes('Land') && !out.some((o) => o.obj === obj && o.alt === 'foretell')) {
      const cost = (f.manaCost ?? '').replace(/\{(\d+)\}/, (_m, n) => (parseInt(n, 10) - red > 0 ? `{${parseInt(n, 10) - red}}` : ''));
      const pc = parseManaCost(cost);
      out.push({ obj, faceIndex: 0, alt: 'foretell', label: `${f.name} (foretold)`, slots: pc.slots, hasX: pc.hasX, extra: null, castFrom: 'exile', commander: false });
    }
  }
  // CR 702.146
  if (zone === 'graveyard' && d.layout === 'transform' && d.faces[1]) {
    for (const k of d.faces[0].keywords) {
      if (keywordName(k) !== 'Disturb') continue;
      const pcs = parseCosts(keywordArg(k));
      if (pcs.unsupported.length) continue;
      out.push({ obj, faceIndex: 1, alt: 'disturb', label: `${d.faces[1].name} (disturb)`, slots: pcs.slots, hasX: pcs.hasX, extra: pcs.parts.length ? pcs : null, castFrom: 'graveyard', commander: false });
    }
  }
  // CR 702.162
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
    // Snapcaster Mage, Past in Flames
    const kws = [...new Set([...f.keywords, ...(obj.faceIndex === 0 ? chars(g, obj).keywords : [])])];
    for (const k of kws) {
      if (keywordName(k) !== 'Flashback') continue;
      const cost = keywordArg(k) || (f.manaCost ?? '').replace(/\{([^}]+)\}/g, ' $1').trim();
      // Visions of Glory
      const [costStr, ...rest] = cost.split(':');
      let pcs = parseCosts(costStr);
      if (pcs.unsupported.length) continue;
      const less = /ReduceCost\$ (\w+)/.exec(rest.join(':'))?.[1];
      if (less) pcs = { ...pcs, slots: addGeneric(pcs.slots, -Math.min(evalNum(ctxForSource(g, obj, f.svars), less), pcs.slots.reduce((n, sl) => n + (sl.t === 'generic' ? sl.n : 0), 0))) };
      out.push({ obj, faceIndex: 0, alt: 'flashback', label: `${f.name} (flashback)`, slots: pcs.slots, hasX: pcs.hasX, extra: pcs, castFrom: 'graveyard', commander: false });
    }
    for (const k of f.keywords) {
      if (keywordName(k) !== 'Beam me up') continue;
      const own = keywordArg(k).split(':')[0] || (f.manaCost ?? '').replace(/\{([^}]+)\}/g, ' $1').trim(); // Scotty
      const pcs = parseCosts(`${own} Return<1/Creature.YouCtrl+canBeBeamedUp/creature you control>`);
      if (pcs.unsupported.length) continue;
      out.push({ obj, faceIndex: 0, alt: 'beammeup', label: `${f.name} (beam me up)`, slots: pcs.slots, hasX: pcs.hasX, extra: pcs, castFrom: 'graveyard', commander: false });
    }
    // CR 702.138, 702.81, 702.133
    const mc0 = parseManaCost(f.manaCost);
    // Underworld Breach
    const gyKeywords = [...f.keywords, ...chars(g, obj).keywords.filter((k) => !f.keywords.includes(k))];
    for (const k of gyKeywords) {
      const kn = keywordName(k);
      let pcs: ParsedCosts | null = null; let alt = ''; let slots: CostSlot[] = []; let hasX = false;
      if (kn === 'Escape') { pcs = parseCosts(keywordArg(k).split(':')[0].replace(/\bCardManaCost\b/, (f.manaCost ?? '').replace(/\{([^}]+)\}/g, ' $1').trim())); alt = 'escape'; slots = pcs.slots; hasX = pcs.hasX; }
      else if (kn === 'Retrace') { pcs = parseCosts('Discard<1/Land/land card>'); alt = 'retrace'; slots = mc0.slots; hasX = mc0.hasX; }
      else if (kn === 'Jump-start') { pcs = parseCosts('Discard<1/Card/card>'); alt = 'jumpstart'; slots = mc0.slots; hasX = mc0.hasX; }
      else if (kn === 'Mayhem' && obj.flags.discardedThisTurn) { pcs = parseCosts(keywordArg(k).split(':')[0]); alt = 'mayhem'; slots = pcs.slots; hasX = pcs.hasX; }
      if (!pcs || pcs.unsupported.length || pcs.tap || pcs.untap || f.types.cardTypes.includes('Land')) continue;
      out.push({ obj, faceIndex: 0, alt, label: `${f.name} (${kn.toLowerCase()})`, slots, hasX, extra: pcs.parts.length ? pcs : null, castFrom: 'graveyard', commander: false });
    }
    // Aftermath
    if (d.layout === 'split') d.faces.forEach((af, fi) => {
      if (!af.keywords.some((k) => keywordName(k) === 'Aftermath')) return;
      const pc = parseManaCost(af.manaCost);
      out.push({ obj, faceIndex: fi, alt: 'aftermath', label: `${af.name} (aftermath)`, slots: pc.slots, hasX: pc.hasX, extra: null, castFrom: 'graveyard', commander: false });
    });
    // CR 702.180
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

// Quantum Reduction
function canTeamwork(g: G, obj: GameObject, player: PlayerId): boolean {
  const k = g.def(obj)?.faces[0]?.keywords.find((x) => keywordName(x) === 'Teamwork');
  return !!k && canPayParts(g, player, obj, parseCosts(`tapPower<${Number(keywordArg(k)) || 1}/Creature/creatures>`), 0);
}

// 601.3e
function flashCondition(g: G, obj: GameObject, player: PlayerId): string | null {
  return FLASH_IF_READ.find((c) => queryStatic(g, 'CastWithFlash', obj, { player, conditional: c })
    && (c !== 'Spell.Teamwork' || canTeamwork(g, obj, player))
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

/** The card seen as the half being cast */
function asFace<T>(g: G, opt: CastOption, look: () => T): T {
  const o = opt.obj, was = o.faceIndex;
  if (was === opt.faceIndex) return look();
  o.faceIndex = opt.faceIndex;
  g.charCache.delete(o.id);
  try { return look(); } finally { o.faceIndex = was; g.charCache.delete(o.id); }
}

export function totalCastSlots(g: G, player: PlayerId, opt: CastOption, x: number, kickerExtra: CostSlot[] = [], targets?: string[], onStack?: Chars, item?: StackItem): CostSlot[] {
  if (opt.alt === 'free') return setCostFloor(g, player, opt.obj, []);
  let slots = [...opt.slots, ...kickerExtra];
  slots = resolveX(slots, x, x ? xColor(g.face(opt.obj)?.abilities.find((a) => a.kind === 'SP' && a.params.XColor)?.params.XColor) : undefined);
  const raises = asFace(g, opt, () => {
    slots = addGeneric(slots, commanderTax(g, player, opt.obj) + costModifiers(g, player, opt.obj, targets, opt.alt, x, item));
    return coloredRaises(g, player, opt.obj, targets, opt.alt);
  });
  for (const rc of raises) slots = [...slots, ...parseManaCost(rc.trim().split(/\s+/).map((s) => `{${s.replace(/[{}]/g, '')}}`).join('')).slots];
  slots = asFace(g, opt, () => strikeColors(g, player, opt.obj, slots, targets, opt.alt));
  const asSpell = onStack ?? asSpellChars(g, player, opt.obj, /Undaunted|Affinity/);
  const granted = opt.alt === 'mayplay' ? (g.s.playGrants ?? []).filter((gr) => gr.player === player && (gr.affinity || gr.undaunted) && gr.objs.includes(opt.obj.id) && playGrantActive(g, gr)).map((gr) => (gr.affinity ? `Affinity:${gr.affinity}` : 'Undaunted')) : [];
  // CR 702.125
  if (opt.alt !== 'facedown' && (hasKeyword(asSpell, 'Undaunted') || granted.includes('Undaunted'))) slots = addGeneric(slots, -g.opponents(player).filter((p) => g.player(p).status === 'playing').length);
  // CR 702.41
  if (opt.alt !== 'facedown') {
    for (const k of [...asSpell.keywords, ...granted]) {
      if (keywordName(k) !== 'Affinity') continue;
      const fc = filterCtxFor(g, player, opt.obj);
      const n = g.battlefieldOf(player).filter((o) => matchesFilter(fc, keywordArg(k).split(':')[0] || 'Permanent', o)).length;
      slots = addGeneric(slots, -n);
    }
  }
  // Chromatic Orrery, Mycosynth Lattice
  const conv = opt.alt === 'facedown' || opt.anyMana === 'snow' ? null : opt.anyMana ?? manaAsAnyType(g, player, opt.obj);
  if (conv) slots = slots.map((sl) => (sl.t === 'color' || (conv === 'type' && sl.t === 'colorless') ? { t: 'generic' as const, n: 1 } : sl));
  // False Dawn
  else if (opt.alt !== 'facedown' && activeStatics(g, 'ManaConvert').some((sc) => sc.st.params.ManaConversion === 'White->AnyColor' && (sc.st.params.ValidPlayer === undefined || matchesFilter(staticFc(sc), sc.st.params.ValidPlayer, player)))) {
    slots = slots.map((sl): CostSlot => (sl.t === 'color' && sl.c !== 'W' ? { t: 'hybrid', opts: [sl.c, 'W'] } : sl));
  }
  return setCostFloor(g, player, opt.obj, slots);
}

/** Trinisphere */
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
function spellGrantsFor(g: G, player: PlayerId, spell: GameObject) {
  const fc = filterCtxFor(g, player, undefined);
  return (g.s.nextSpellGrants ?? []).filter((x) => x.controller === player && (x.forever || x.turn === g.s.turn) && matchesFilter(fc, x.filter, spell));
}
/** Chief Engineer */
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
/** CR 702.51a */
const convokes = (s: CostSlot, colors: readonly string[]): boolean =>
  s.t === 'color' || s.t === 'twobrid' ? colors.includes(s.c) : s.t === 'hybrid' || s.t === 'phyrexian' ? (s.opts as string[]).some((x) => colors.includes(x)) : false;
/** What is left when `taps` creatures pay, colors first */
function afterConvoke(g: G, slots: CostSlot[], cands: GameObject[], taps: number): CostSlot[] {
  const colors = cands.map((o) => chars(g, o).colors as readonly string[]), by = new Map<number, number>();
  const seat = (i: number, seen: Set<number>): boolean => colors.some((c, k) => {
    if (seen.has(k) || !convokes(slots[i]!, c)) return false;
    seen.add(k);
    const held = by.get(k);
    if (held !== undefined && !seat(held, seen)) return false;
    by.set(k, i);
    return true;
  });
  for (let i = 0; i < slots.length && by.size < taps; i++) seat(i, new Set());
  const paid = new Set(by.values());
  return addGeneric(slots.filter((_, i) => !paid.has(i)), -(Math.min(taps, cands.length) - by.size));
}
function defilers(g: G, player: PlayerId, obj: GameObject): StaticCtx[] {
  return activeStatics(g, 'OptionalCost').filter((sc) => sc.source.id !== obj.id && sc.st.params.ReduceColor && sc.st.params.ValidCard !== 'Card.Self'
    && (sc.st.params.Activator !== 'You' || sc.controller === player) && matchesFilter(staticFc(sc), sc.st.params.ValidCard ?? 'Card', obj));
}
function strikeOne(slots: CostSlot[], color: string): CostSlot[] {
  const i = slots.findIndex((sl) => sl.t === 'color' && sl.c === color);
  return i < 0 ? slots : [...slots.slice(0, i), ...slots.slice(i + 1)];
}

function reduceForAffordability(g: G, player: PlayerId, o: GameObject, slots: CostSlot[]): CostSlot[] {
  // Battlefield Thaumaturge
  const printed = g.face(o).abilities.find((x) => x.kind === 'SP' && x.params.ValidTgts);
  if (printed && printed.params.ValidTgts.split(',').every((t) => t.startsWith('Creature'))) {
    for (const sc of activeStatics(g, 'ReduceCost')) {
      if (sc.st.params.Relative === 'True' && /^TargetedObjects/.test(sc.svars[sc.st.params.Amount ?? ''] ?? '') && matchesFilter(staticFc(sc), sc.st.params.ValidCard ?? 'Card', o)) slots = addGeneric(slots.map((x) => ({ ...x })), -1);
    }
  }
  const c = asSpellChars(g, player, o, /Convoke|Delve|Improvise/);
  const kinds = payKindsOf(c);
  if (!kinds.length) return slots;
  const many = (k: PayKind) => resourceCandidates(g, player, k, o);
  let out = slots;
  if (kinds.includes('Convoke')) { const cands = many('Convoke'); out = afterConvoke(g, out, cands, cands.length); }
  for (const k of kinds) if (k !== 'Convoke') out = addGeneric(out, -many(k).length);
  return out;
}
function slotCount(slots: CostSlot[]): number {
  let n = 0;
  for (const s of slots) n += s.t === 'generic' ? s.n : s.t === 'x' ? 0 : 1;
  return n;
}
function leastResources(g: G, player: PlayerId, obj: GameObject, c: Chars, slots: CostSlot[], kind: PayKind, max: number): number {
  if (payKindsOf(c).length > 1) return 0;
  for (let n = 0; n <= max; n++) {
    const rest = kind === 'Convoke' ? afterConvoke(g, slots, resourceCandidates(g, player, kind, obj), n) : addGeneric(slots, -n);
    if (canAffordSlots(g, player, rest, undefined, obj)) return n;
  }
  return 0;
}
/** CR 601.2h */
function* payWithResources(g: G, player: PlayerId, obj: GameObject, c: Chars, slots: CostSlot[], label: string): Gen<CostSlot[] | null> {
  let cur = slots;
  for (const kind of payKindsOf(c)) {
    const cands = resourceCandidates(g, player, kind, obj);
    const room = slotCount(cur);
    if (!cands.length || room <= 0) continue;
    const verb = kind === 'Delve' ? 'exile from your graveyard' : 'tap';
    const max = Math.min(room, cands.length);
    const min = leastResources(g, player, obj, c, cur, kind, max);
    const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player, prompt: `${kind} for ${label}: choose cards to ${verb} (each pays for {1}${kind === 'Convoke' ? ' or one mana of its color' : ''})${min ? `. You need at least ${min}, because your mana does not cover the rest` : ''}`, sourceId: obj.id, from: cands.map((o) => o.id), min, max, cancellable: true };
    if (resp.kind === 'cancel') return null;
    const chosen = resp.kind === 'cards' ? resp.cards.slice(0, room).map((id) => g.mustObj(id)) : [];
    for (const o of chosen) {
      if (kind === 'Delve') { yield* moveObject(g, o.id, 'exile', { cause: 'delve' }); cur = addGeneric(cur, -1); continue; }
      const oc = chars(g, o);
      tapObject(g, o, true);
      if (kind === 'Convoke') { const sp = (obj.special ??= {}); sp.convoked = [...(typeof sp.convoked === 'string' && sp.convoked ? sp.convoked.split(',') : []), o.id].join(','); } // Venerated Loxodon, Lethal Scheme
      if (kind === 'Convoke') {
        const fits = (t: string) => cur.findIndex((s) => s.t === t && convokes(s, oc.colors)), i = [fits('color'), fits('hybrid'), fits('twobrid'), fits('phyrexian')].find((x) => x >= 0) ?? -1;
        if (i >= 0) { cur = cur.filter((_, j) => j !== i); continue; }
      }
      cur = addGeneric(cur, -1);
    }
  }
  return cur;
}

/** CR 601.2f: Tormenting Voice, Village Rites, Deadly Dispute */
export function spellAdditionalParts(face: CardFace | Chars): ParsedCosts | null {
  const sp = face.abilities.find((a) => a.kind === 'SP');
  if (!sp?.params.Cost) return null;
  const pc = parseCosts(sp.params.Cost);
  if (!pc.parts.length) return null;
  return { ...pc, manaText: '', slots: [], hasX: false, tap: false, untap: false };
}

export function spellRoot(face: CardFace | Chars): ScriptAbility {
  const sp = face.abilities.find((a) => a.kind === 'SP');
  if (sp && /^Permanent(Creature|Noncreature)$/.test(sp.api)) return { kind: 'SP', api: '__Permanent', params: {}, raw: '' };
  if (sp) return sp;
  // Orzhov Euthanist
  if (!face.types || (Array.isArray(face.types) ? face.types.includes('creature') : face.types.cardTypes.includes('Creature'))) return { kind: 'SP', api: '__Permanent', params: {}, raw: '' };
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
  effectId?: number;
}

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
  const granted = grantedCards(g, player);
  if (landOk) {
    for (const o of granted) {
      if (queryStatic(g, 'CantPlayLand', player, { card: o })) continue;
      const f = g.def(o)?.faces[0];
      if (f?.types.cardTypes.includes('Land') && !o.isToken) out.push({ kind: 'playLand', objId: o.id, faceIndex: 0, action: { id: id(), type: 'playLand', card: o.id, faceIndex: 0, label: `Play ${f.name} (from ${o.zone})` } });
    }
  }
  // Midgar, City of Mako: the land, after its adventure
  if (landOk) {
    for (const o of g.inZone('exile', player)) {
      const f = o.onAdventure && !granted.includes(o) ? g.def(o)?.faces[0] : undefined;
      if (f?.types.cardTypes.includes('Land') && !queryStatic(g, 'CantPlayLand', player, { card: o })) out.push({ kind: 'playLand', objId: o.id, faceIndex: 0, action: { id: id(), type: 'playLand', card: o.id, faceIndex: 0, label: `Play ${f.name} (from exile)` } });
    }
  }
  const castable = castableCards(g, player, granted);
  const splitSecond = splitSecondActive(g);
  const offerCasts = (o: GameObject, from?: GameObject): void => {
    const opts = signatureWaits(g, player, o) ? [] : castOptionsFor(g, player, o);
    for (let oi = 0; oi < opts.length; oi++) {
      const opt = opts[oi];
      const { wait, slots: slots0 } = castCheck(g, player, o, opt);
      if (wait) continue;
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
  // Xantcha, Oft-Nabbed Goat
  const othersWithActivator = g.inZone('battlefield').filter((o) => o.controller !== player && !o.phasedOut && activatedAbilities(chars(g, o)).some((a) => a.params.Activator));
  const abilityObjs: GameObject[] = [...g.battlefieldOf(player), ...othersWithActivator, ...g.inZone('hand', player), ...g.inZone('graveyard', player), ...g.inZone('exile', player), ...g.inZone('command', player)];
  // Lightning Storm
  for (const it of g.s.stack) { const o = it.kind === 'spell' ? g.obj(it.sourceId) : undefined; if (o && activatedAbilities(chars(g, o)).some((a) => a.params.ActivationZone === 'Stack')) abilityObjs.push(o); }
  const topId = g.s.lists[player].library.at(-1);
  const libTop = topId ? g.s.objects[topId] : undefined;
  if (libTop && plotsFromLibrary(g, player, libTop)) abilityObjs.push(libTop);
  for (const o of abilityObjs) {
    if (o.phasedOut) continue;
    const c = chars(g, o);
    const abs = activatedAbilities(c);
    for (let i = 0; i < abs.length; i++) {
      const ab = abs[i];
      if (!canActivate(g, player, o, c, ab, i)) continue;
      const pc = parseCosts(abilityCost(ab));
      const label = abilityLabel(g, o, ab);
      out.push({
        kind: 'activate', objId: o.id, abIdx: i,
        action: { id: id(), type: 'activate', card: o.id, ability: i, label, costText: costTextOf(pc, g.nameOf(o)), isManaAbility: isManaAbility(ab) },
      });
    }
  }
  // CR 116.2b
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
  // CR 901.9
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
  // Lost in Thought, Volrath's Curse
  for (const o of g.inZone('battlefield')) {
    const cost = ignoreCostFor(g, player, o);
    if (!cost || !canPayParts(g, player, o, cost, 0)) continue;
    out.push({
      kind: 'special', objId: o.id, abIdx: -3,
      action: { id: id(), type: 'special', card: o.id, special: 'other', label: `Ignore ${g.nameOf(o)} until end of turn`, costText: costTextOf(cost, g.nameOf(o)) },
    });
  }
  void p;
  out.push(...effectAbilityActions(g, player, id));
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
  const group = topStackGroup(s.stack).length;
  if (group > 1) out.push({ kind: 'pass', until: 'groupResolves', action: { id: id(), type: 'pass', label: `Let all ${group} resolve`, until: 'groupResolves', count: group } });
  out.push(...g.combo.offers(g, player, id, out));
  return out;
}

const castableCards = (g: G, player: PlayerId, granted: GameObject[]): GameObject[] => [...new Set([...g.inZone('hand', player), ...g.inZone('command', player), ...g.inZone('graveyard', player), ...g.inZone('exile', player).filter((o) => o.onAdventure || o.foretoldTurn !== undefined || o.special?.plotted !== undefined || o.special?.warpedTurn !== undefined), ...granted])];

const grantedCards = (g: G, player: PlayerId): GameObject[] => [...mayPlayGrants(g, player).keys()].map((id) => g.obj(id)).filter((o): o is GameObject => !!o && (o.zone !== 'hand' || o.owner !== player) && o.zone !== 'command');

// March of Otherworldly Light, Explosive Singularity
function announcedName(face: CardFace | Chars): string | undefined {
  const name = face.abilities.find((a) => a.kind === 'SP' && a.params.Announce)?.params.Announce;
  return name && face.svars[name] === 'Number$0' ? name : undefined;
}

function announcedMost(g: G, player: PlayerId, obj: GameObject, face: CardFace | Chars, name: string): number {
  const all = addedCostParts(g, player, obj, face);
  const parts = all?.parts.filter((p) => String(p.n) === name || face.svars[String(p.n)] === `SVar$${name}`) ?? [];
  if (!parts.length) return 0;
  const can = (n: number) => canPayParts(g, player, obj, { ...all!, slots: [], parts: parts.map((p) => ({ ...p, n: String(n) })) }, 0);
  let most = 0;
  while (most < 99 && can(most + 1)) most++;
  return most;
}

/** Generic mana the announced payments take off. */
function discountOf(g: G, player: PlayerId, opt: CastOption, item: StackItem): number {
  const generic = (it?: StackItem) => totalCastSlots(g, player, opt, 50, [], undefined, undefined, it).reduce((n, sl) => n + (sl.t === 'generic' ? sl.n : 0), 0);
  return generic() - generic(item);
}

const announcing = (name: string, n: number) => ({ announced: { [name]: `Number$${n}` } }) as unknown as StackItem;

/** Torgaar, Gorex, Dargo: the most that can be given up for the discount */
function discountX(g: G, player: PlayerId, opt: CastOption): number {
  if (opt.hasX || opt.extra?.hasX || opt.alt === 'facedown' || !faceChars(g, opt.obj, opt.faceIndex).statics.some((st) => st.api === 'ReduceCost' && st.params.Relative === 'True')) return 0;
  const parts = spellAdditionalParts(faceChars(g, opt.obj, opt.faceIndex));
  return parts?.parts.some((p) => p.n === 'X') ? mostPaid(g, player, opt.obj, parts, 99) : 0;
}

function mostPaid(g: G, player: PlayerId, obj: GameObject, pc: ParsedCosts, cap: number, ctx?: Ctx): number {
  let most = 0;
  while (most < cap && canPayParts(g, player, obj, pc, most + 1, ctx)) most++;
  return most;
}

function castCheck(g: G, player: PlayerId, o: GameObject, opt: CastOption): { wait?: PlayWait; slots: CostSlot[] } {
  const fc = faceChars(g, o, opt.faceIndex);
  const instant = opt.timing === 'instant' || (opt.timing !== 'sorcery' && isInstantSpeed(fc, g, o, player));
  if (!instant && !sorceryTiming(g, player) && (opt.timing === 'sorcery' || !flashCondition(g, o, player))) return { wait: 'timing', slots: [] };
  const sp = fc.abilities.find((a) => a.kind === 'SP');
  if (sp && !phaseRestrictionOk(g, sp.params)) return { wait: 'step', slots: [] };
  if (g.player(player).epic?.length || queryStatic(g, 'CantBeCast', o, { player })) return { wait: 'stopped', slots: [] };
  // Draugr Necromancer
  const paying = opt.anyMana === 'snow' ? snowSpell(o) : o;
  const give = discountX(g, player, opt), full = totalCastSlots(g, player, opt, 0);
  let slots = give ? totalCastSlots(g, player, opt, give) : full;
  const named = opt.alt === 'facedown' ? undefined : announcedName(fc);
  const most = named ? announcedMost(g, player, o, fc, named) : 0;
  if (named && most) slots = totalCastSlots(g, player, opt, 0, [], undefined, undefined, announcing(named, most));
  if (opt.alt !== 'facedown') slots = reduceForAffordability(g, player, o, slots);
  if (opt.alt === 'harmonize') slots = addGeneric(slots, -Math.max(0, ...g.battlefieldOf(player).filter((c) => !c.tapped && chars(g, c).types.includes('creature')).map((c) => chars(g, c).power ?? 0)));
  // X spells
  if (!canAffordSlots(g, player, slots, undefined, paying) && hasKeyword(chars(g, o), 'Bargain') && g.battlefieldOf(player).some((x) => matchesFilter(filterCtxFor(g, player, o), 'Artifact,Enchantment,Card.token', x))) {
    const had = o.special;
    o.special = { ...had, bargaining: true };
    slots = totalCastSlots(g, player, opt, 0);
    if (had) o.special = had; else delete o.special;
  }
  if (!canAffordSlots(g, player, slots, undefined, paying)) {
    const reduced = opt.alt === 'facedown' ? slots : defilers(g, player, o).filter((sc) => canPayParts(g, player, o, parseCosts(sc.st.params.Cost))).reduce((s, sc) => strikeOne(s, sc.st.params.ReduceColor!), slots);
    if (reduced.length === slots.length || !canAffordSlots(g, player, reduced, undefined, paying)) return { wait: 'mana', slots: reduced };
  }
  // extra costs
  if (opt.extra && !canPayParts(g, player, o, opt.extra)) return { wait: 'cost', slots };
  const addl = opt.alt === 'facedown' ? null : addedCostParts(g, player, o, fc, undefined, opt.alt);
  if (addl && (addl.unsupported.length || !canPayParts(g, player, o, addl))) return { wait: 'cost', slots };
  const bonus = named && most ? discountOf(g, player, opt, announcing(named, most)) : 0;
  if (!hasLegalTargetsToCast(g, player, o, opt, fc, bonus)) return { wait: 'targets', slots };
  return { slots: give || most ? full : slots };
}

function manaShort(g: G, player: PlayerId, o: GameObject, slots: CostSlot[]): string {
  const have: CostSlot[] = [], short: CostSlot[] = [];
  const p = g.player(player), srcs = solverSources(manaSources(g, player, undefined, o)), life = { life: p.life, allowLife: !cantPayLife(g, player) };
  const ok = (more: CostSlot) => solveCost([...have, more], p.mana, srcs, life) !== null;
  for (const s of slots) {
    if (s.t === 'generic' || s.t === 'x') continue;
    if (ok(s)) have.push(s); else short.push(s);
  }
  const total = slots.reduce((n, s) => n + (s.t === 'generic' ? s.n : 0), 0);
  let n = total;
  while (n > 0 && !ok({ t: 'generic', n })) n--;
  return slotsToText([...(total > n ? [{ t: 'generic' as const, n: total - n }] : []), ...short]);
}

const WAIT_ORDER: PlayWait[] = ['timing', 'step', 'splitSecond', 'stopped', 'landUsed', 'mana', 'cost', 'targets'];

/** What a player may play, and what each card still waits for */
export function playStates(g: G, player: PlayerId, asked: boolean): Map<ObjectId, PlayState> {
  const out = new Map<ObjectId, PlayState>();
  if (g.s.status !== 'playing' || g.player(player).status !== 'playing') return out;
  const granted = grantedCards(g, player);
  const split = splitSecondActive(g);
  for (const o of castableCards(g, player, granted)) {
    if (o.zone === 'command') continue;
    const inHand = o.zone === 'hand' && o.owner === player;
    if (inHand && !asked) continue;
    const found: PlayState[] = [];
    const d = g.def(o);
    const land = !o.isToken && (inHand || granted.includes(o) || (o.zone === 'exile' && !!o.onAdventure)) && (inHand && d?.layout === 'modal_dfc' ? d.faces : d?.faces.slice(0, 1) ?? []).some((f) => f.types.cardTypes.includes('Land'));
    if (land) {
      const wait: PlayWait | undefined = queryStatic(g, 'CantPlayLand', player, { card: o }) ? 'stopped' : !sorceryTiming(g, player) ? 'timing' : !canPlayLandNow(g, player) ? 'landUsed' : undefined;
      found.push(wait ? { wait } : {});
    }
    for (const opt of castOptionsFor(g, player, o)) {
      if (!asked) { found.push({ cost: castCostText(g, player, opt) }); break; }
      const { wait: stop, slots } = castCheck(g, player, o, opt);
      const wait = stop !== 'timing' && split ? 'splitSecond' : stop;
      found.push({ cost: castCostText(g, player, opt), ...(wait ? { wait } : {}), ...(wait === 'mana' ? { short: manaShort(g, player, o, slots) } : {}) });
    }
    if (!found.length) continue;
    const rank = (x: PlayState) => (x.wait ? WAIT_ORDER.indexOf(x.wait) : WAIT_ORDER.length);
    const best = found.reduce((a, b) => (rank(b) > rank(a) ? b : a));
    if (!inHand || best.wait) out.set(o.id, best);
  }
  return out;
}

function castCostText(g: G, player: PlayerId, opt: CastOption): string {
  const text = slotsToText(totalCastSlots(g, player, opt, 0));
  return opt.hasX ? `{X}${text === '{0}' ? '' : text}` : text || '{0}';
}

interface FaceUpOption { pc: ParsedCosts; text: string; megamorph: boolean }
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
  // CR 701.40b
  if (o.manifested && f.types.cardTypes.includes('Creature') && f.manaCost) {
    const cost = (f.manaCost.match(/\{([^}]+)\}/g) ?? []).map((x) => x.slice(1, -1).replace('/', '')).join(' ');
    const pc = parseCosts(cost);
    if (!pc.unsupported.length) out.push({ pc, text: pc.manaText || f.manaCost, megamorph: false });
  }
  return out;
}

export function* performSpecial(g: G, player: PlayerId, act: ActionAux): Gen<boolean> {
  const o = act.objId ? g.obj(act.objId) : undefined;
  if (!o) return yield* performSpecialInner(g, player, act);
  const name = (o.faceDown ? g.def(o)?.faces[0]?.name : undefined) ?? g.nameOf(o);
  return yield* during(g, { stage: 'using', id: o.id, name, by: player }, performSpecialInner(g, player, act));
}
function* performSpecialInner(g: G, player: PlayerId, act: ActionAux): Gen<boolean> {
  if (act.effectId !== undefined) return yield* performEffectAbility(g, player, act.effectId, act.abIdx ?? 0);
  if (act.abIdx === -2) return yield* g.combo.start(g, player, (p) => legalActions(g, p).some((a) => a.kind !== 'pass' && !(a.action.type === 'activate' && a.action.isManaAbility)));
  if (act.abIdx === -3) {
    const o = g.obj(act.objId!);
    const cost = o && ignoreCostFor(g, player, o);
    if (!o || !cost) return false;
    const snap = structuredClone(g.s);
    const ctx = ctxForSource(g, o, g.face(o).svars);
    ctx.controller = player;
    if (!(yield* payParts(g, player, o, cost, 0, ctx, {}, true))) { restoreSnapshot(g, snap); return false; }
    (g.s.turnInfo.ignored ??= []).push(o.id);
    g.log(`${g.pn(player)} ignores ${g.r(o)} until end of turn.`, { kind: 'action', player });
    g.touch();
    return true;
  }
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

function modesText(svars: Record<string, string>, ab: ScriptAbility, modes?: string[]): string | undefined {
  if (ab.api !== 'Charm') return undefined;
  const names = modes ?? (ab.params.Choices ?? '').split(',').map((n) => n.trim());
  const texts = names.map((n) => svarAbility(svars, n)?.params.SpellDescription).filter(Boolean);
  if (!texts.length) return undefined;
  return modes ? texts.join(' ') : `Choose ${ab.params.CharmNum && ab.params.CharmNum !== '1' ? 'modes' : 'one'}: ${texts.map((x) => x!.replace(/\.$/, '')).join(' / ')}`;
}

function abilityLabel(g: G, o: GameObject, ab: ScriptAbility): string {
  const d = ab.params.SpellDescription ?? ab.params.StackDescription ?? modesText(chars(g, o).svars, ab) ?? (ab.params.Populate === 'True' ? 'Populate.' : ab.params.Adapt ? `Adapt ${ab.params.Adapt}` : ab.params.Monstrosity ? `Monstrosity ${ab.params.Monstrosity}` : ab.api);
  return `${g.nameOf(o)}: ${cleanText(d, { name: g.nameOf(o), base: ab.params.SpellDescription }).slice(0, ab.api === 'Charm' ? 240 : 120).replace(/\{[^}]*$/, '')}`;
}
function costTextOf(pc: ParsedCosts, name: string): string {
  return [pc.manaText, pc.tap ? '{T}' : '', pc.untap ? '{Q}' : '', ...pc.parts.map((p) => costWords(p.raw, name))].filter(Boolean).join(', ') || '0';
}

function hasLegalTargetsToCast(g: G, player: PlayerId, o: GameObject, opt: CastOption, fc: Chars, bonus = 0): boolean {
  const face = faceFor(g, o, opt.faceIndex);
  if (!face) return false;
  const root = spellRoot(face);
  // CR 702.96b: an overloaded spell has no targets
  if (root.api === 'Charm' || opt.alt === 'overload') return true;
  const ctx = ctxFor(g, { controller: player, source: o, svars: face.svars });
  // March of Otherworldly Light: some X you could pay must have a target
  if (opt.hasX && /\b(cmc|power|toughness)(LE|EQ|LT|GE)X\b/.test(root.params.ValidTgts ?? '')) {
    for (let x = maxAffordableX(g, player, opt, 30) + bonus; x >= 0; x--) {
      ctx.x = x;
      ctx.xSet = true;
      if (collectNeeds(ctx, root).every((n) => n.legal.length >= n.min)) return true;
    }
    return false;
  }
  const needs = collectNeeds(ctx, root);
  const aura = opt.alt === 'bestow' ? 'Creature' : opt.alt === 'mutate' ? 'Creature.nonHuman+YouOwn' : auraSpec(fc);
  if (aura && root.api === '__Permanent') {
    const ab = auraTargetAbility(aura);
    needs.push(...collectNeeds(ctx, ab));
  }
  return needs.every((n) => n.legal.length >= n.min);
}

/** Berserk */
export function phaseRestrictionOk(g: G, p: Record<string, string>, step: string = g.s.step): boolean {
  const s = g.s;
  if (p.ActivationPhases) {
    const names = p.ActivationPhases.split(',').map((x) => x.trim().toLowerCase().replace(/[^a-z0-9>-]/g, ''));
    const stepName = step.toLowerCase();
    const aliases: Record<string, string[]> = { main1: ['main1'], main2: ['main2'], beginCombat: ['begincombat'], declareAttackers: ['declareattackers'], declareBlockers: ['declareblockers'], upkeep: ['upkeep'], draw: ['draw'], end: ['end', 'endofturn'], combatDamage: ['combatdamage'], firstStrikeDamage: ['firststrikedamage', 'combatdamage'], endCombat: ['endcombat'] };
    const mine = aliases[step] ?? [stepName];
    // Berserk, Loyal Retainers
    const ORDER = ['untap', 'upkeep', 'draw', 'main1', 'begincombat', 'declareattackers', 'declareblockers', 'firststrikedamage', 'combatdamage', 'endcombat', 'main2', 'end', 'cleanup'];
    const at = ORDER.indexOf(stepName.toLowerCase());
    const inRange = (n: string) => {
      const [a, b] = n.split('->').map((x) => ORDER.indexOf(x === 'endofturn' ? 'end' : x));
      return a >= 0 && b >= 0 && at >= a && at <= b;
    };
    if (!names.some((n) => (n.includes('->') ? inRange(n) : mine.includes(n)))) return false;
  }
  // Chaotic Strike, Aleatory
  if (p.ActivationAfterBlockers === 'True' && !(s.combat?.blockersDeclared)) return false;
  // Berserk, Loyal Retainers
  if (p.ActivationFirstCombat === 'True' && (s.turnInfo.tally?.combats ?? 0) > 1) return false;
  return true;
}

// CR 702.170: Fblthp, Lost on the Range
function plotsFromLibrary(g: G, player: PlayerId, o: GameObject): boolean {
  return o.zone === 'library' && g.s.lists[player].library.at(-1) === o.id && queryStatic(g, 'PlotZone', o, { player });
}

// Lost in Thought, Volrath's Curse
function ignoreCostFor(g: G, player: PlayerId, o: GameObject): ParsedCosts | null {
  if (o.phasedOut || !o.attachedTo || g.s.turnInfo.ignored?.includes(o.id) || g.obj(o.attachedTo)?.controller !== player) return null;
  const cost = chars(g, o).statics.find((s) => s.params.IgnoreEffectCost)?.params.IgnoreEffectCost;
  return cost ? parseCosts(cost) : null;
}

/** Mox Jasper */
export function activationAllowed(g: G, player: PlayerId, o: GameObject, c: Chars, ab: ScriptAbility, idx: number): boolean {
  const p = ab.params;
  const s = g.s;
  // CR 702.57
  if (p.Forecast === 'True' && (s.step !== 'upkeep' || s.activePlayer !== player || (s.abilityUses[`act:${o.id}:${idx}@${s.turn}`] ?? 0) >= 1)) return false;
  const zones = ((p.ActivationZone ?? (p.Forecast === 'True' ? 'Hand' : 'Battlefield')) + (p.AdditionalActivationZone ? `,${p.AdditionalActivationZone}` : '')).toLowerCase().split(',').map((z) => z.trim());
  // Fblthp, Lost on the Range
  if (!zones.includes(o.zone) && !(ab.api === 'KWPlot' && plotsFromLibrary(g, player, o))) return false;
  if (p.Activator) {
    if ((o.zone !== 'battlefield' && o.zone !== 'stack') || !matchesFilter(filterCtxFor(g, o.controller, o, c.svars), p.Activator, player)) return false;
  } else {
    if (o.zone === 'battlefield' && o.controller !== player) return false;
    if (o.zone !== 'battlefield' && o.owner !== player) return false;
  }
  if (queryStatic(g, 'CantBeActivated', o, { player, ability: ab })) return false;
  // CR 701.35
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
    if (loyalty && (s.abilityUses[`pw:${o.id}@${s.turn}`] ?? 0) >= 1 + staticAmount(g, 'NumLoyaltyAct', o) + (queryStatic(g, 'NumLoyaltyAct', o) ? 1 : 0)) return false;
  }
  if (p.PlayerTurn === 'True' && s.activePlayer !== player && !(p.Foretold === 'True' && queryStatic(g, 'ForetellAnyTurn', player))) return false;
  if (p.OpponentTurn === 'True' && s.activePlayer === player) return false;
  if (!phaseRestrictionOk(g, p)) return false;
  // CR 702.183
  const more = (kind: string) => queryStatic(g, 'Activations', o, { player, kind });
  if (p.PowerUp === 'True' && (s.abilityUses[`pu:${o.id}:${idx}`] ?? 0) >= (more('PowerUp') ? 2 : 1)) return false;
  // CR 702.177
  if (p.Exhaust === 'True' && (s.abilityUses[`ex:${o.id}:${idx}`] ?? 0) >= 1 && !more('Exhaust')) return false;
  // Guardian Archon, Emissary of Grudges
  if (p.GameActivationLimit && (s.abilityUses[`game:${o.id}:${idx}`] ?? 0) >= (parseInt(p.GameActivationLimit, 10) || 1)) return false;
  // CR 702.142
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
    // Cephalid Coliseum
    if (p.Activation && !(p.Activation === 'Solved' ? !!o.special?.solved : conditionOk(ctx, { Condition: p.Activation }))) return false;
  } catch {
    return false;
  }
  return true;
}

export function canActivate(g: G, player: PlayerId, o: GameObject, c: Chars, ab: ScriptAbility, idx: number): boolean {
  if (!activationAllowed(g, player, o, c, ab, idx)) return false;
  const p = ab.params;
  const pc = activationCost(g, o, c, ab);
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
    // Gelatinous Cube
    const anyX = c.svars.X === 'Count$xPaid' && /[.+](cmc|power|toughness)(EQ|LE|LT|GE)X\b/.test(p.ValidTgts);
    const needs = collectNeeds(cx, anyX ? { ...ab, params: { ...p, ValidTgts: p.ValidTgts.replace(/\.(cmc|power|toughness)(EQ|LE|LT|GE)X\+/g, '.').replace(/[.+](cmc|power|toughness)(EQ|LE|LT|GE)X\b/g, '') } } : ab);
    if (!needs.every((n) => n.legal.length >= n.min)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Playing a land
// ---------------------------------------------------------------------------------------------------------------
/** Cast the spell of a prepared creature */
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
    restoreSnapshot(g, before);
    return false;
  }
  const item = [...g.s.stack].reverse().find((it) => it.kind === 'spell' && it.alt === 'prepared' && it.controller === player);
  if (item) { item.isCopy = true; const so = g.obj(item.id); if (so) so.isToken = true; }
  const now = g.obj(objId);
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

/** Overload */
export function overloadAbility(root: ScriptAbility, svars: Record<string, string>): ScriptAbility {
  const spec = root.params.ValidTgts;
  if (!spec) return root;
  // Mizzix's Mastery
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
  const o = g.mustObj(objId);
  const face = signatureWaits(g, player, o) ? undefined : g.def(o)?.faces[castOptionsFor(g, player, o)[optionKey]?.faceIndex ?? o.faceIndex];
  return yield* during(g, { stage: 'casting', id: objId, name: face?.name ?? g.nameOf(o), by: player, text: face?.oracle }, castSpellInner(g, player, objId, optionKey));
}
const castHow = (alt: string | undefined, from: string): string => {
  const zone = from === 'hand' || from === 'command' ? '' : ` from ${from}`;
  if (!alt || alt === 'mayplay') return alt ? zone : '';
  if (alt === 'free') return `${zone} without paying its mana cost`;
  if (alt === 'altcost') return `${zone} for a different cost`;
  return ` (${alt})`;
};
function* castSpellInner(g: G, player: PlayerId, objId: ObjectId, optionKey: number): Gen<boolean> {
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
  // 601.3e
  const early = opt.timing === undefined && !sorceryTiming(g, player) && !isInstantSpeed(faceChars(g, obj0, faceIdx), g, obj0, player) ? flashCondition(g, obj0, player) : null;
  const wasCommander = opt.commander;
  const cmdKey = obj0.commanderKey, sigKey = obj0.signatureKey;
  const tax = commanderTax(g, player, obj0);
  void tax;
  // CR 601.2a
  const faceDownCast = opt.alt === 'facedown';
  const moved = yield* moveObject(g, objId, 'stack', { faceIndex: faceIdx, controller: player, raw: true, faceDown: faceDownCast });
  if (!moved) return fail();
  moved.controller = player;
  // Djinn Illuminatus, Zinnia, Valley's Voice
  moved.cast = { from: fromZone, x: 0, kicked: 0, alt: opt.alt, manaSpent: 0, colorsSpent: [] };
  // Dark Apostle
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
  // CR 702.42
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
  let x = 0;
  // Toxic Deluge, Fire Covenant
  // Urgent Necropsy, Liesa, Shroud of Dusk
  const workedOutX = !!face.svars.X && face.svars.X !== 'Count$xPaid';
  // Flash of Insight, Conflagrate: X is how much the other cost takes
  const addlXParts = faceDownCast || workedOutX ? [] : [...(addedCostParts(g, player, moved, face, undefined, opt.alt)?.parts ?? []), ...(opt.extra?.parts ?? [])].filter((p) => p.n === 'X');
  // Nahiri's Sacrifice
  const announced = !faceDownCast && face.abilities.some((a) => a.kind === 'SP' && a.params.Announce === 'X');
  const needsX = opt.hasX || (opt.extra?.hasX ?? false) || addlXParts.length > 0 || announced;
  const named = faceDownCast ? undefined : announcedName(face);
  let discount = 0;
  if (named) {
    const most = announcedMost(g, player, moved, face, named);
    if (most > 0) {
      // The fewest that leaves the rest payable
      let least = 0;
      while (least < most && !canAffordSlots(g, player, reduceForAffordability(g, player, moved, totalCastSlots(g, player, opt, 0, [], undefined, undefined, announcing(named, least))), undefined, moved)) least++;
      const resp = yield { kind: 'chooseNumber', purpose: 'x', player, prompt: `${face.name}: how many to give up for a cheaper cost?`, sourceId: moved.id, min: least, max: most, cancellable: true };
      if (resp.kind === 'cancel') return fail();
      const n = resp.kind === 'number' ? Math.max(least, Math.min(most, resp.value)) : least;
      item.svars = { ...item.svars, [named]: `Number$${n}` };
      ctx.svars = item.svars;
      item.announced = { [named]: `Number$${n}` };
      discount = discountOf(g, player, opt, item);
    }
  }
  if (needsX) {
    let maxX = opt.hasX || (opt.extra?.hasX ?? false) ? maxAffordableX(g, player, opt, xLimit(face.svars, ...face.abilities.map((a) => a.raw))) + discount : 99;
    for (const xp of addlXParts) maxX = mostPaid(g, player, moved, { ...parseCosts(''), parts: [xp] }, maxX, ctx);
    const root = face.abilities.find((a) => a.kind === 'SP');
    if (announced && !opt.hasX && !(opt.extra?.hasX ?? false) && !addlXParts.length) maxX = Math.max(0, ...g.battlefieldOf(player).map((o) => chars(g, o).cmc));
    maxX = capX(g, player, moved, face.svars, root?.params.XMax, maxX);
    if (early === 'Spell.XCostLE3') maxX = Math.min(maxX, 3);
    // Light Up the Night
    const resp = yield { kind: 'chooseNumber', purpose: 'x', player, prompt: `Choose X for ${face.name}`, sourceId: moved.id, min: Math.min(opt.extra?.xMin ?? 0, maxX), max: maxX, cancellable: true };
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
  if (!faceDownCast) for (const k of mc.keywords) {
    const kn = keywordName(k);
    const arg = keywordArg(k);
    if (kn === 'Offspring' || kn === 'Squad' || kn === 'Replicate') {
      // Djinn Illuminatus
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
      // CR 702.153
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
      // CR 702.78
      const fc = filterCtxFor(g, player, moved);
      if (g.battlefieldOf(player).filter((o) => !o.tapped && matchesFilter(fc, 'Creature.sharesColorWith', o)).length < 2) continue;
      const resp = yield { kind: 'chooseOption', purpose: 'kicker', player, prompt: `Conspire: tap two untapped creatures that share a color with ${face.name} to copy it?`, sourceId: moved.id, options: [{ id: 'yes', label: 'Conspire' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: true };
      if (resp.kind === 'cancel') return fail();
      if (resp.kind === 'options' && resp.ids[0] === 'yes') { optParts.push(parseCosts('tapXType<2/Creature.sharesColorWith/untapped creatures that share a color with it>')); paid.conspire = true; }
    } else if (kn === 'Teamwork') {
      // Teamwork N
      const tn = Number(keywordArg(k)) || 1;
      const tp = parseCosts(`tapPower<${tn}/Creature/creatures>`);
      if (!canPayParts(g, player, moved, tp, x, ctx)) continue;
      const resp: DecisionResponse = early === 'Spell.Teamwork' ? { kind: 'options', ids: ['yes'] } : yield { kind: 'chooseOption', purpose: 'kicker', player, prompt: `Teamwork ${tn}: tap creatures with total power ${tn} or more as you cast ${face.name}?`, sourceId: moved.id, options: [{ id: 'yes', label: 'Teamwork' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: true };
      if (resp.kind === 'cancel') return fail();
      if (resp.kind === 'options' && resp.ids[0] === 'yes') { optParts.push(tp); paid.teamwork = true; }
    } else if (kn === 'Bargain') {
      // CR 702.166
      const fc = filterCtxFor(g, player, moved);
      const spec = 'Artifact,Enchantment,Card.token';
      if (!g.battlefieldOf(player).some((o) => matchesFilter(fc, spec, o))) continue;
      const resp = yield { kind: 'chooseOption', purpose: 'kicker', player, prompt: `Bargain ${face.name}? (sacrifice an artifact, enchantment or token)`, sourceId: moved.id, options: [{ id: 'yes', label: 'Bargain' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: true };
      if (resp.kind === 'cancel') return fail();
      if (resp.kind === 'options' && resp.ids[0] === 'yes') { optParts.push(parseCosts(`Sac<1/${spec}/artifact, enchantment or token>`)); paid.bargain = true; (moved.special ??= {}).bargaining = true; (opt.obj.special ??= {}).bargaining = true; }
    } else if (kn === 'Gift') {
      // CR 702.174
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
  if (!faceDownCast) for (const k of mc.keywords) {
    if (keywordName(k) !== 'AlternateAdditionalCost') continue;
    const alts = keywordArg(k).split(':').map((c0) => ({ raw: c0, pc: parseCosts(c0) })).filter((a) => !a.pc.unsupported.length && !a.pc.tap);
    const ok = alts.filter((a) => canPayParts(g, player, moved, a.pc, x, ctx));
    if (!ok.length) return fail();
    let pick = ok[0];
    if (ok.length > 1) {
      const resp = yield { kind: 'chooseOption', purpose: 'additionalCost', player, prompt: `${face.name}: choose the additional cost`, sourceId: moved.id, options: ok.map((a, i) => ({ id: String(i), label: a.pc.manaText && !a.pc.parts.length ? `Pay ${a.pc.manaText}` : costWords(a.raw, face.name) })), min: 1, max: 1, cancellable: true };
      if (resp.kind === 'cancel') return fail();
      if (resp.kind === 'options') pick = ok[parseInt(resp.ids[0], 10) || 0] ?? ok[0];
    }
    optSlots.push(...pick.pc.slots);
    optParts.push(pick.pc);
  }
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
  // CR 702.47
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
  // Chorus of the Conclave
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
  // Selective Snare, Aphetto Dredging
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
  // Spoils of War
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
  // CR 702.103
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
  // CR 702.108, 702.120
  for (const k of faceDownCast ? [] : mc.keywords) {
    const kn = keywordName(k);
    // CR 702.172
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
  const slots = struck.reduce(strikeOne, totalCastSlots(g, player, opt, x, kickerSlots, Object.values(item.targets).flat().map((t) => t.id), mc, item));
  // Tyvar the Bellicose, Volatile Chimera
  const costsX = workedOutX && !faceDownCast && !!addedCostParts(g, player, moved, face, undefined, opt.alt)?.parts.some((p) => p.n === 'X');
  const ownX = costsX ? evalNum({ ...ctx, targets: Object.values(item.targets).flat() }, 'X') : undefined;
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
    const own = ownX === undefined ? addl : { ...addl, parts: addl.parts.map((p) => (p.n === 'X' ? { ...p, n: String(ownX) } : p)) };
    const ok = yield* payParts(g, player, moved, beforeMana(own), x, ctx, scratch, true);
    if (!ok) return fail();
  }
  for (const pcs of [...kcostParts, ...optParts]) {
    if (!pcs.parts.length && !pcs.tap) continue;
    const ok = yield* payParts(g, player, moved, { ...pcs, slots: [] }, x, ctx, scratch, true);
    if (!ok) return fail();
  }
  // Fling
  if (Object.keys(scratch).length) item.scratch = { ...(item.scratch ?? {}), ...scratch };
  let payslots = slots;
  // Harmonize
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
  // CR 702.119
  if (opt.alt === 'emerge') {
    const cands = g.battlefieldOf(player).filter((o) => chars(g, o).types.includes('creature'));
    const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player, prompt: `Emerge: sacrifice a creature (the cost is reduced by its mana value)`, sourceId: moved.id, from: cands.map((o) => o.id), min: 1, max: 1, cancellable: true };
    if (resp.kind === 'cancel') return fail();
    const pick = resp.kind === 'cards' && resp.cards[0] ? g.obj(resp.cards[0]) : undefined;
    if (!pick || !cands.includes(pick)) return fail();
    const mv = chars(g, pick).cmc;
    // Adipose Offspring
    paid.emergedToughness = chars(g, pick).toughness ?? 0;
    const gone = yield* moveObject(g, pick.id, 'graveyard', { cause: 'sacrifice' });
    emit(g, { type: 'Sacrificed', card: gone?.id, oldId: pick.id, player, cardLki: g.s.lki[pick.id], extra: { emerge: true } });
    g.log(`${g.pn(player)} sacrifices ${g.r(gone ?? pick.id)} (emerge).`);
    const generic = payslots.reduce((a, sl) => a + (sl.t === 'generic' ? sl.n : 0), 0);
    payslots = addGeneric(payslots, -Math.min(generic, mv));
  }
  // CR 702.48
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
  // Draugr Necromancer
  if (opt.anyMana === 'snow') (moved.special ??= {}).snowWild = true;
  spent = yield* payManaSlots(g, player, payslots, moved, true, face.name, undefined, moved);
  delete moved.special?.snowWild;
  if (spent === null) return fail();
  const last = addl && afterMana(addl);
  if (last) {
    if (!(yield* payParts(g, player, moved, last, x, ctx, scratch, true))) return fail();
    item.scratch = { ...(item.scratch ?? {}), ...scratch };
  }
  // Dralnu's Pet, Vitu-Ghazi Inspector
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
  // Maelstrom Nexus
  g.touch();
  const after = chars(g, moved).keywords;
  const lost = chNow.keywords.filter((k) => !after.includes(k));
  if (lost.length) g.s.effects.push({ id: ++g.s.nextMisc, ts: g.ts(), turn: g.s.turn, controller: player, source: moved.id, duration: 'forever', objs: [moved.id], mods: { addKeywords: lost } });
  if (limKey) { const t = (ti.tally ??= {}); t[limKey] = (t[limKey] ?? 0) + 1; }
  g.log(`${g.pn(player)} casts ${faceDownCast ? 'a face-down creature spell' : g.r(moved)}${castHow(item.alt, fromZone)}${forcedPlay.copy && forcedPlay.objId === objId ? ' as a copy' : ''}${!faceDownCast && item.alt !== 'bestow' && chNow.keywords.some((k) => k.startsWith('Bestow:')) ? ' as a creature, not bestowed' : ''}${!faceDownCast && (x || /\{X\}/.test(g.face(moved).manaCost ?? '')) ? ` with X = ${x}` : ''}${Object.values(item.targets).flat().length ? ' targeting ' + describeTargets(g, Object.values(item.targets).flat()) : ''}.`, { kind: 'action', player });
  g.touch();
  // CR 707.12: Eye of the Storm
  if (forcedPlay.copy && forcedPlay.objId === objId) { item.isCopy = true; moved.isToken = true; }
  emit(g, { type: 'SpellCast', card: moved.id, player, extra: { from: fromZone, x, stormBefore: g.s.stormCount - 1 } });
  if (spent.total > 0) {
    const t = (ti.tally ??= {});
    const key = `expend:${player}`;
    const before = t[key] ?? 0;
    t[key] = before + spent.total;
    for (let k = before + 1; k <= before + spent.total; k++) emit(g, { type: 'ManaExpend', player, amount: k });
  }
  announceTargets(g, item);
  // CR 702.56, 702.153
  const copies = Number(paid.replicate ?? 0) + (paid.casualty ? 1 : 0) + (paid.conspire ? 1 : 0);
  const run = { index: 0, of: copies };
  for (let i = 0; i < copies; i++) {
    if (!g.s.stack.includes(item)) break;
    yield* copySpellOnStack(g, item, player, { mayChooseTargets: true, run });
  }
  // CR 702.144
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
  return ts.map((t) => (t.kind === 'player' ? g.pn(t.id) : g.refOf(t.id))).join(', ');
}

function maxAffordableX(g: G, player: PlayerId, opt: CastOption, limit: number): number {
  return highestX((x) => canAffordSlots(g, player, totalCastSlots(g, player, opt, x)), limit);
}

function highestX(ok: (x: number) => boolean, limit: number): number {
  let lo = 0, hi = 1;
  while (hi <= limit && ok(hi)) { lo = hi; hi *= 2; }
  hi = Math.min(hi, limit + 1);
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ok(mid)) lo = mid; else hi = mid; }
  return lo;
}

/** Infinite mana; fewer where every X is a token */
const MOST_X = 1000, MOST_X_TOKENS = 100;
const xLimit = (svars: Record<string, string>, ...raw: string[]): number => (/\$ (Token|CopyPermanent|Populate|Amass|Incubate|Manifest|Investigate)\b/.test([...raw, ...Object.values(svars)].join('\n')) ? MOST_X_TOKENS : MOST_X);

/** Highest X the non-mana costs allow. */
function mostX(g: G, player: PlayerId, obj: GameObject, pc: ParsedCosts, ctx: Ctx, cap: number): number {
  const top = pc.parts.filter((p) => /\bcmcEQX\b/.test(p.filter ?? '')).flatMap((p) => costCandidates(g, player, obj, p, ctx));
  if (pc.parts.some((p) => /\bcmcEQX\b/.test(p.filter ?? ''))) return top.length ? Math.min(cap, Math.max(...top.map((o) => chars(g, o).cmc))) : -1;
  // Fabrication Foundry
  if (pc.parts.some((p) => p.total?.want === 'X')) { for (let n = cap; n >= 0; n--) if (canPayParts(g, player, obj, pc, n, { ...ctx, xSet: true })) return n; return -1; }
  return mostPaid(g, player, obj, pc, cap, ctx);
}

// ---------------------------------------------------------------------------------------------------------------
// Activating an ability (602.2)
// ---------------------------------------------------------------------------------------------------------------
export function* activateAbility(g: G, player: PlayerId, objId: ObjectId, abIdx: number): Gen<boolean> {
  const o = g.mustObj(objId);
  const name = g.nameOf(o);
  const ab = activatedAbilities(chars(g, o))[abIdx];
  return yield* during(g, { stage: 'using', id: objId, name, by: player, text: cleanText(ab?.params.SpellDescription, { name }) }, activateAbilityInner(g, player, objId, abIdx));
}
function* activateAbilityInner(g: G, player: PlayerId, objId: ObjectId, abIdx: number): Gen<boolean> {
  const obj = g.mustObj(objId);
  const c = chars(g, obj);
  const ab = activatedAbilities(c)[abIdx];
  if (!ab) return false;
  if (isManaAbility(ab)) {
    const h = getEffect(ab.api);
    const ctx0 = ctxForSource(g, obj, c.svars);
    ctx0.controller = player;
    // Crucible of the Spirit Dragon, Mercadian Bazaar
    const mpc0 = parseCosts(ab.params.Cost);
    let mx = 0;
    if (mpc0.hasX || mpc0.parts.some((p) => p.n === 'X')) {
      const least = Math.max(mpc0.xMin ?? 0, Number(ab.params.XMin) || 0);
      // Hazel of the Rootbloom
      const counted = mpc0.parts.some((p) => p.n === 'X' && p.t !== 'subCounter') ? mostX(g, player, obj, mpc0, ctx0, 20) : 0;
      const cap = Math.max(0, ...mpc0.parts.filter((p) => p.n === 'X' && p.t === 'subCounter').map((p) => obj.counters[counterKey(p.counter ?? '')] ?? 0), counted);
      const xr = yield { kind: 'chooseNumber', purpose: 'x', player, prompt: `Choose X for ${g.nameOf(obj)}`, sourceId: obj.id, min: Math.min(least, cap), max: cap, cancellable: true };
      if (xr.kind === 'cancel') return false;
      mx = xr.kind === 'number' ? Math.max(least, Math.min(cap, xr.value)) : least;
      if (mx > cap) return false;
    }
    ctx0.x = mx;
    const opts = h?.manaOptions?.(ctx0, ab) ?? [[]];
    let option = 0;
    let exact: ManaSymbol[] | undefined;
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
  const pc = activationCost(g, obj, c, ab);
  const ctx = ctxFor(g, { controller: player, source: obj, svars: c.svars });
  let x = 0;
  if (pc.hasX || ab.params.Announce === 'X') {
    const xMin = Math.max(pc.xMin ?? 0, Number(ab.params.XMin) || 0);
    const costed = pc.parts.some((p) => p.n === 'X' || p.total?.want === 'X' || /\bcmcEQX\b/.test(p.filter ?? '')) ? mostX(g, player, obj, pc, ctx, 20) : Math.max(xMin, 20, pc.hasX ? highestX((n) => canAffordSlots(g, player, resolveX(pc.slots, n)), xLimit(c.svars, ab.raw)) : 0);
    const max = capX(g, player, obj, c.svars, ab.params.XMax, costed);
    if (max < xMin) return fail();
    const resp = yield { kind: 'chooseNumber', purpose: 'x', player, prompt: `Choose X for ${g.nameOf(obj)}`, sourceId: obj.id, min: xMin, max, cancellable: true };
    if (resp.kind === 'cancel') return fail();
    x = resp.kind === 'number' ? Math.min(max, Math.max(xMin, resp.value)) : xMin;
  } else if (pc.parts.some((p) => p.n === 'X') && (!c.svars.X || c.svars.X === 'Count$xPaid')) {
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
  ctx.xSet = pc.hasX;
  if (pc.parts.some((p) => p.total || /\bcmcEQX\b/.test(p.filter ?? '')) && !canPayParts(g, player, obj, pc, x, { ...ctx, xSet: true })) return fail();
  // CR 602.2b, 601.2b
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
  const ok = yield* payParts(g, player, obj, beforeMana(pc), x, ctx, scratch, true);
  if (!ok) return fail();
  if (typeof scratch.rolledX === 'number') x = scratch.rolledX;
  let spent: Spent | null = { total: 0, colors: [] };
  if (pc.slots.length) {
    spent = yield* payManaSlots(g, player, powerUpSlots(g, obj, ab, resolveX(pc.slots, x, xColor(ab.params.XColor)), player, Object.values(targets).flat().filter((t) => t.kind === 'object').map((t) => t.id)), obj, true, g.nameOf(obj));
    if (spent === null) return fail();
  }
  const last = afterMana(pc);
  if (last && !(yield* payParts(g, player, obj, last, x, ctx, scratch, true))) return fail();
  const s = g.s;
  if (ab.params.PowerUp === 'True') s.abilityUses[`pu:${obj.id}:${abIdx}`] = (s.abilityUses[`pu:${obj.id}:${abIdx}`] ?? 0) + 1;
  if (ab.params.Exhaust === 'True') s.abilityUses[`ex:${obj.id}:${abIdx}`] = 1;
  // CR 116.2f, 116.2h
  if (obj.zone === 'hand' && (ab.params.Foretold === 'True' || ab.params.Suspend)) {
    const foretell = ab.params.Foretold === 'True';
    const moved = yield* moveObject(g, obj.id, 'exile', { faceDown: foretell });
    if (!moved) return fail();
    if (foretell) {
      moved.foretoldTurn = s.turn;
      g.log(`${g.pn(player)} foretells a card.`, { kind: 'action', player });
      emit(g, { type: 'Foretold', card: moved.id, player });
    } else {
      const n = ab.params.Suspend === 'X' ? Math.max(1, x) : parseInt(ab.params.Suspend!, 10) || 1;
      moved.suspended = true;
      moved.counters.TIME = (moved.counters.TIME ?? 0) + n;
      g.log(`${g.pn(player)} suspends ${g.r(moved)} with ${n} time counter${n === 1 ? '' : 's'}.`, { kind: 'action', player });
    }
    g.touch();
    return true;
  }
  const crewing = ab.params.Crew === 'True' ? 'Crewed' : ab.api === 'AlterAttribute' && /Saddled/.test(ab.params.Attributes ?? '') ? 'Saddled' : undefined;
  if (crewing) for (const o of (scratch.tapped ?? []) as GameObject[]) {
    (g.s.turnInfo.tally ??= {})[`crewedby:${obj.id}:${o.id}`] = 1;
    emit(g, { type: crewing, card: obj.id, player, extra: { crewer: o.id } });
  }
  if (ab.params.Cycling === 'True' && Array.isArray(scratch.discarded) && scratch.discarded.length) {
    const gy = g.s.lists[player].graveyard;
    const cyc = gy[gy.length - 1];
    emit(g, { type: 'Cycled', card: cyc, player });
  }
  // CR 709.5g
  if (ab.api === 'UnlockDoor') {
    unlockDoor(g, obj, parseInt(ab.params.Door ?? '1', 10) || 0, player);
    return true;
  }
  const loyalty = pc.parts.some((p) => (p.t === 'subCounter' || p.t === 'addCounter') && p.counter === 'LOYALTY');
  if (loyalty) s.abilityUses[`pw:${obj.id}@${s.turn}`] = (s.abilityUses[`pw:${obj.id}@${s.turn}`] ?? 0) + 1;
  s.abilityUses[`act:${obj.id}:${abIdx}@${s.turn}`] = (s.abilityUses[`act:${obj.id}:${abIdx}@${s.turn}`] ?? 0) + 1;
  if (ab.params.GameActivationLimit) s.abilityUses[`game:${obj.id}:${abIdx}`] = (s.abilityUses[`game:${obj.id}:${abIdx}`] ?? 0) + 1;
  (s.turnInfo.activatedLog ??= []).push({ id: obj.id, controller: player, loyalty, equip: ab.params.Equip === 'True', exhaust: ab.params.Exhaust === 'True', cycling: ab.params.Cycling === 'True' });
  g.saveLki(obj.zone === 'battlefield' || true ? (g.obj(obj.id) ?? obj) : obj, structuredClone(chars(g, g.obj(obj.id) ?? obj)), obj.zone);
  const item: StackItem = {
    id: g.newMiscId('a'), kind: 'activated', sourceId: obj.id, sourceName: g.nameOf(obj), controller: player, ability: ab, svars: { ...c.svars }, targets, x, modes,
    kicked: 0, isCopy: false, text: describe(ctx, ab) || cleanText(modesText(c.svars, ab, modes) ?? '', { name: g.nameOf(obj) }), abilityIndex: abIdx, remembered: [...obj.remembered],
    manaSpent: spent ? { total: spent.total, colors: spent.colors, byColor: spent.byColor, ...(spent.kinds ? { kinds: spent.kinds } : {}) } : undefined,
  };
  item.scratch = scratch;
  s.stack.push(item);
  g.log(`${g.pn(player)} activates ${g.r(obj)}: ${item.text || ab.api}`, { kind: 'action', player });
  g.touch();
  // CR 605.3b
  if (addsManaLater(c.svars, ab)) { yield* resolveTop(g); return true; }
  emit(g, { type: 'AbilityCast', card: obj.id, cardLki: g.s.lki[obj.id], player, amount: Number(scratch.lifePaid ?? 0), extra: { stackId: item.id, manaSpent: spent?.total ?? 0 } });
  announceTargets(g, item);
  return true;
}

/** CR 709.5 */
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

/** Power-up's discount */
export function powerUpSlots(g: G, o: GameObject, ab: ScriptAbility, slots: CostSlot[], player?: PlayerId, targets?: string[]): CostSlot[] {
  if (ab.params.ReduceCost) {
    let n = 0;
    // Flying Drone
    if (ab.params.ReduceAmount) {
      try {
        const times = evalNum(ctxForSource(g, o, chars(g, o).svars), ab.params.ReduceAmount);
        const off = parseManaCost(ab.params.ReduceCost.split(/\s+/).map((x) => `{${x}}`).join('')).slots;
        slots = slots.map((x) => ({ ...x }));
        for (let i = 0; i < times; i++) for (const r of off) {
          if (r.t === 'generic') slots = addGeneric(slots, -r.n);
          else if (r.t === 'color') { const k = slots.findIndex((x) => x.t === 'color' && x.c === r.c); if (k >= 0) slots.splice(k, 1); }
        }
      } catch {}
    } else {
      try { n = evalNum(ctxForSource(g, o, chars(g, o).svars), ab.params.ReduceCost); } catch { n = 0; }
      if (n > 0) slots = addGeneric(slots.map((x) => ({ ...x })), -n);
    }
  }
  // Loreseeker's Stone
  if (ab.params.RaiseCost) {
    let n = 0;
    try { n = evalNum(ctxForSource(g, o, chars(g, o).svars), ab.params.RaiseCost); } catch { n = 0; }
    if (n > 0) slots = addGeneric(slots, n);
  }
  if (!(ab.api === 'Mana' && !ab.params.ValidTgts)) {
    const manaCount = slots.reduce((a, x) => a + (x.t === 'generic' ? x.n : x.t === 'x' ? 0 : 1), 0);
    let n = 0;
    try { n = staticAmount(g, 'ReduceCost', o, { player: player ?? o.controller, ability: ab, targets, manaCount }) - staticAmount(g, 'RaiseCost', o, { player: player ?? o.controller, ability: ab, targets, manaCount }); } catch { n = 0; }
    if (n !== 0) slots = addGeneric(slots.map((x) => ({ ...x })), -n);
  }
  // Drana and Linvala, Scheming Fence
  const printed = g.face(o).abilities.some((a) => a.raw === ab.raw);
  if (!printed && g.face(o).statics.some((st) => st.params.ManaConversion === 'AnyType->AnyColor' && (st.params.GainsAbilitiesOf || st.params.GainsAbilitiesOfDefined))) {
    slots = slots.map((x): CostSlot => (x.t === 'color' ? { t: 'generic', n: 1 } : x));
  }
  // Grell Philosopher
  if (ab.params.ManaConversion === 'Blue->AnyColor') slots = slots.map((x): CostSlot => (x.t === 'color' && x.c !== 'U' ? { t: 'hybrid', opts: [x.c, 'U'] } : x));
  // Throne of Eldraine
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
