import { cleanText } from './sanitize.js';
import { describeFilter } from './text.js';
// Targets: legal-target enumeration (ValidTgts$), targetability (hexproof/shroud/protection/CantTarget), re-check on
// resolution (CR 608.2b), and the choose-targets step used by casting/activation/triggers.
import type { PlayerId, ScriptAbility, TargetRef, TargetSpec } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';
import type { Ctx } from './registry.js';
import type { Gen } from './util.js';
import { chars, hasKeyword } from './characteristics.js';
import { matchesFilter, filterCtxFor } from './filters.js';
import { hasProtectionFrom, protectedFromEverything, playerProtectedFrom } from './ops.js';
import { queryStatic } from './statics.js';
import { evalNum } from './values.js';
import { chainOf, svarAbility } from './abilities.js';
import { resolveDefined } from './defined.js';

export interface TargetNeed {
  key: string; // ability key in the chain
  ab: ScriptAbility;
  prompt: string;
  min: number;
  max: number;
  legal: TargetRef[];
}

/** The target of an Aura spell. "Enchant creature card in a graveyard" (Animate Dead) looks in graveyards. */
export function auraTargetAbility(spec: string): ScriptAbility {
  return { kind: 'SP', api: '__Aura', params: { ValidTgts: spec, ...(/\.inZoneGraveyard\b/.test(spec) ? { TgtZone: 'Graveyard' } : {}) }, raw: '' };
}

export function targetsRequired(ab: ScriptAbility): boolean {
  return ab.params.ValidTgts !== undefined;
}

function tgtZones(ab: ScriptAbility): string[] {
  const p = ab.params;
  if (p.TgtZone) return p.TgtZone.toLowerCase().split(',').map((s) => s.trim());
  if (p.TargetType && /spell|ability|activated|triggered/i.test(p.TargetType)) return ['stack'];
  if (ab.api === 'Counter' || ab.api === 'CopySpellAbility') return ['stack'];
  // ChangeZoneAll's Origin is where the moved cards are, not where its target is ("exile target player's graveyard")
  if (ab.api === 'ChangeZone' && p.Origin && p.Origin.toLowerCase() !== 'battlefield' && !/^(Player|Opponent)\b/.test(p.ValidTgts ?? '')) return p.Origin.toLowerCase().split(',').map((s) => s.trim());
  return ['battlefield'];
}

/** Can `obj` be the target of something controlled by `ctrl` coming from `source`? (CR 115.4, 702.11, 702.18) */
export function canTargetObject(g: G, obj: GameObject, ctrl: PlayerId, source?: GameObject): boolean {
  // Shroud / hexproof / protection are abilities of permanents (CR 702.11a, 702.18a, 702.16): a creature SPELL with
  // hexproof on the stack can still be targeted (e.g. countered). Only battlefield objects get them.
  if (obj.zone === 'battlefield') {
    const c = chars(g, obj);
    if (hasKeyword(c, 'Shroud') && !queryStatic(g, 'IgnoreShroud', obj, { source, controller: ctrl })) return false;
    if (hasKeyword(c, 'Hexproof') && obj.controller !== ctrl && !queryStatic(g, 'IgnoreHexproof', obj, { source, controller: ctrl })) return false;
    if (source && hasProtectionFrom(g, obj, source)) return false;
  }
  if (queryStatic(g, 'CantTarget', obj, { source, controller: ctrl })) return false;
  return true;
}
/** Shroud or hexproof a player was given for a while (CR 702.11c, 702.18a); "Hexproof:Blue" stops only blue sources. */
function playerGuarded(g: G, p: PlayerId, ctrl: PlayerId, source?: GameObject): boolean {
  return g.s.effects.some((e) => e.playerKeywords?.player === p && e.playerKeywords.keywords.some((k) => {
    if (k === 'Shroud') return true;
    if (ctrl === p) return false;
    const colour = /^Hexproof:(?:Card\.)?(White|Blue|Black|Red|Green)/.exec(k)?.[1];
    if (colour) return !!source && chars(g, source).colors.includes({ White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' }[colour] as never);
    return !queryStatic(g, 'IgnoreHexproof', p, { source, controller: ctrl });
  }));
}
export function canTargetPlayer(g: G, p: PlayerId, ctrl: PlayerId, source?: GameObject): boolean {
  if (playerGuarded(g, p, ctrl, source)) return false;
  return (!queryStatic(g, 'CantTarget', p, { source, controller: ctrl }) || queryStatic(g, 'IgnoreHexproof', p, { source, controller: ctrl })) && !g.s.turnInfo.playerProt?.[p]?.includes(ctrl) && !protectedFromEverything(g, p) && !playerProtectedFrom(g, p, source) && g.player(p).status === 'playing';
}

/**
 * Restrictions on what a targeted spell or ability is itself aiming at: TargetValidTargeting$ ("counter target spell that targets you")
 * and the TargetType$ suffixes numTargets EQ1 / singleTarget / IsTargeting.
 */
export function targetingOk(ctx: Ctx, item: import('./state.js').StackItem, params: Record<string, string>): boolean {
  const g = ctx.g;
  const type = params.TargetType ?? '';
  const aimed = Object.values(item.targets).flat();
  if (/numTargets EQ1|singleTarget/i.test(type) && aimed.length !== 1) return false;
  const specs = [params.TargetValidTargeting, /IsTargeting (\w+)/.exec(type)?.[1]].filter((x): x is string => !!x);
  if (!specs.length) return true;
  const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars);
  return specs.every((spec) => spec.split(',').some((alt) => aimed.some((t) => {
    if (t.kind === 'player') return /^(You|Player|Opponent)\b/.test(alt) && matchesFilter(fc, alt, t.id);
    const o = g.obj(t.id);
    if (!o || /^(You|Player|Opponent)\b/.test(alt)) return false;
    if (/in(Real)?ZoneBattlefield/.test(alt) && o.zone !== 'battlefield') return false;
    return matchesFilter(fc, alt.replace(/[.+]in(Real)?ZoneBattlefield/, ''), o);
  })));
}

/** ValidAfterStack$ of the Keepers: "target opponent who had more life than you did as you activated this ability" (not checked again later). */
function keeperOk(ctx: Ctx, spec: string | undefined, p: PlayerId): boolean {
  const what = /^Ability\.IsTargeting Player\.(\w+)$/.exec(spec ?? '')?.[1];
  if (!what) return true;
  const g = ctx.g, me = ctx.controller;
  const creatures = (who: PlayerId, zone: 'battlefield' | 'graveyard') => g.inZone(zone).filter((o) => (zone === 'battlefield' ? o.controller : o.owner) === who && chars(g, o).types.includes('creature')).length;
  switch (what) {
    case 'hasMoreLife': return g.player(p).life > g.player(me).life;
    case 'withMoreCreaturesThanYou': return creatures(p, 'battlefield') > creatures(me, 'battlefield');
    case 'HasCardsInGraveyard_Creature_LEY': return creatures(p, 'graveyard') <= evalNum(ctx, 'Y');
    case 'HasCardsInHand_Card_GEY': return g.s.lists[p].hand.length >= evalNum(ctx, 'Y');
    default: return true;
  }
}

export function legalTargetsFor(ctx: Ctx, ab: ScriptAbility): TargetRef[] {
  const g = ctx.g;
  const spec = ab.params.ValidTgts;
  if (spec === undefined) return [];
  const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars);
  // "target card exiled with CARDNAME" (Card.IsRemembered) also means what the card itself has kept from an earlier ability
  fc.remembered = ctx.source?.remembered.length ? [...new Set([...ctx.remembered, ...ctx.source.remembered])] : ctx.remembered;
  fc.activator = ctx.controller;
  // a trigger's targets can depend on its event ("target creature defending player controls": Tyrant's Familiar, Ojutai)
  fc.event = ctx.event;
  fc.eventPlayer = ctx.event?.player;
  fc.x = ctx.x; fc.scratch = ctx.scratch;
  const out: TargetRef[] = [];
  // "any target" (115.4) is a creature, planeswalker, battle or player, never a land or plain artifact
  const objSpec = spec.split(',').flatMap((part) => (/^any(?![a-z])/i.test(part) ? ['Creature', 'Planeswalker', 'Battle'].map((t) => t + part.slice(3)) : [part])).join(',');
  const zones = tgtZones(ab);
  const tt = (ab.params.TargetType ?? '').toLowerCase();
  // players
  if (!zones.includes('stack') || tt === '') {
    for (const p of g.alivePlayers()) {
      if (zones.length === 1 && zones[0] !== 'battlefield') continue;
      if (!ctx.item && !keeperOk(ctx, ab.params.ValidAfterStack, p.id)) continue;
      if (matchesFilter(fc, spec, p.id) && canTargetPlayer(g, p.id, ctx.controller, ctx.source)) out.push({ kind: 'player', id: p.id });
    }
  }
  for (const z of zones) {
    if (z === 'stack') {
      for (const it of g.s.stack) {
        if (ctx.item && it.id === ctx.item.id) continue;
        // "target spell that targets a creature", "... with a single target"
        if (!targetingOk(ctx, it, ab.params)) continue;
        if (it.kind !== 'spell') {
          // "counter target activated or triggered ability" (Disallow, Stifle, Tale's End) / "copy target triggered ability you control" (Strionic Resonator)
          const mine = tt.split(',').map((x) => x.trim()).find((x) => x.startsWith(it.kind === 'activated' ? 'activated' : 'triggered'));
          if (mine === undefined) continue;
          if (/\.youctrl/.test(mine) && it.controller !== ctx.controller) continue;
          if (/\.oppctrl/.test(mine) && it.controller === ctx.controller) continue;
          out.push({ kind: 'object', id: it.id });
          continue;
        }
        if (ctx.source && it.id === ctx.source.id) continue;
        if (tt && !/spell|instant|sorcery/.test(tt)) continue;
        const o = g.obj(it.id);
        if (o && matchesFilter(fc, spec, o) && canTargetObject(g, o, ctx.controller, ctx.source)) out.push({ kind: 'object', id: o.id });
      }
    } else {
      const cands = z === 'battlefield' ? g.inZone('battlefield') : g.inZone(z as GameObject['zone']);
      for (const o of cands) {
        if (o.phasedOut) continue;
        // "CARDNAME can be attached only to ..." / "can't be equipped": an attach ability aimed at a host the source may not attach to
        if (ab.api === 'Attach' && ctx.source && !ab.params.Object && !ab.params.Defined && queryStatic(g, 'CantAttach', ctx.source, { to: o })) continue;
        if (matchesFilter(fc, z === 'battlefield' ? objSpec : spec, o) && canTargetObject(g, o, ctx.controller, ctx.source)) out.push({ kind: 'object', id: o.id });
      }
    }
  }
  // "with mana value less than or equal to the number of cards in its controller's graveyard" (Drown in the Loch)
  const own = /^(cmc|power)LECardsInGraveyard$/.exec(ab.params.TargetsWithControllerProperty ?? '')?.[1];
  if (own) {
    return out.filter((t) => {
      const o = t.kind === 'object' ? g.obj(t.id) : undefined;
      if (!o) return false;
      const cards = g.inZone('graveyard', o.controller);
      return own === 'cmc' ? chars(g, o).cmc <= cards.length : (chars(g, o).power ?? 0) <= cards.filter((c) => chars(g, c).types.includes('creature')).length;
    });
  }
  // "target permanent that player controls" (TargetsWithDefinedController$ TriggeredCauser: Karmic Justice)
  if (ab.params.TargetsWithDefinedController) {
    let who: PlayerId[] = [];
    try { who = resolveDefined(ctx, ab.params.TargetsWithDefinedController).players; } catch { return out; }
    return out.filter((t) => t.kind === 'object' && who.includes(g.obj(t.id)?.controller as PlayerId));
  }
  return out;
}

export function targetCounts(ctx: Ctx, ab: ScriptAbility): { min: number; max: number } {
  const p = ab.params;
  // an unevaluable count (UnsupportedValue) degrades to the Forge default of exactly one target
  const num = (e: string, d: number): number => { try { return evalNum(ctx, e); } catch { return d; } };
  const min = p.TargetMin !== undefined ? num(p.TargetMin, 1) : 1;
  // TargetMax$ OneEach: one per opponent (TargetsForEachPlayer)
  const max = p.TargetMax === 'OneEach' ? Math.max(1, ctx.g.opponents(ctx.controller).filter((x) => ctx.g.player(x).status === 'playing').length) : p.TargetMax !== undefined ? num(p.TargetMax, Math.max(1, min)) : Math.max(1, min);
  // divided damage, counters or prevention: each target must get at least 1 (601.2d)
  const cap = p.DividedAsYouChoose !== undefined ? num(p.DividedAsYouChoose, max) : max;
  return { min, max: Math.max(min, Math.min(max, cap)) };
}

/** Collect the target needs of an ability chain (root + sub-abilities, and any chosen Charm modes). */
export function collectNeeds(ctx: Ctx, root: ScriptAbility, modes: string[] = []): TargetNeed[] {
  const needs: TargetNeed[] = [];
  const visit = (key: string, ab: ScriptAbility) => {
    if (!targetsRequired(ab)) return;
    const { min, max } = targetCounts(ctx, ab);
    needs.push({ key, ab, prompt: ab.params.TgtPrompt ? cleanText(ab.params.TgtPrompt, { name: ctx.sourceName }) : defaultPrompt(ab), min, max, legal: legalTargetsFor(ctx, ab) });
  };
  for (const { key, ab } of chainOf(ctx.svars, root)) visit(key, ab);
  for (const m of modes) {
    const mab = svarAbility(ctx.svars, m);
    if (!mab) continue;
    for (const { key, ab } of chainOf(ctx.svars, mab)) visit(key === '' ? m : key, ab);
  }
  return needs;
}

function defaultPrompt(ab: ScriptAbility): string {
  const d = describeFilter(ab.params.ValidTgts, 'target');
  return d === 'any target' ? 'Choose any target' : `Choose target ${d}`;
}

/** Is `ref` still a legal target for `ab` (resolution-time re-check)? */
export function targetStillLegal(ctx: Ctx, ab: ScriptAbility, ref: TargetRef): boolean {
  const legal = legalTargetsFor(ctx, ab);
  return legal.some((t) => t.kind === ref.kind && t.id === ref.id);
}

/** What the bot may know beyond the prompt: the ability behind each spec (same order), and how much damage or -X/-X it deals. Not sent to clients. */
export interface TargetAux { needs: { ab: ScriptAbility; num?: number }[]; svars: Record<string, string> }
function targetAux(ctx: Ctx, list: TargetNeed[]): TargetAux {
  const num = (e: string | undefined) => { if (e === undefined) return undefined; try { return evalNum(ctx, e); } catch { return undefined; } };
  return { needs: list.map((n) => ({ ab: n.ab, num: num(n.ab.params.NumDmg ?? n.ab.params.NumDef ?? n.ab.params.LifeAmount) })), svars: ctx.svars };
}

/**
 * Ask the controller to choose targets for all needs. Returns the chosen targets by key, or null if cancelled.
 * Auto-chooses when there is nothing to choose (exactly min legal targets and min===max). Returns 'fail' when a
 * required target has no legal choice (the ability can't be put on the stack, 601.2c / 603.3d).
 */
export function* chooseTargetsFor(ctx: Ctx, needs: TargetNeed[], cancellable: boolean, player: PlayerId = ctx.controller): Gen<Record<string, TargetRef[]> | null | 'fail'> {
  const result: Record<string, TargetRef[]> = {};
  const ask: TargetNeed[] = [];
  const autoPick = g0(ctx, player).stops.autoPick !== false;
  // "another target" (TargetUnique$): chosen after the targets it must differ from, without them on offer
  const later: TargetNeed[] = [];
  const same = (a: TargetRef, b: TargetRef) => a.kind === b.kind && a.id === b.id;
  // "must choose at least one Flagbearer if able" (spells and activated abilities only)
  const must = (t: TargetRef) => { const o = t.kind === 'object' ? ctx.g.obj(t.id) : undefined; return !!o && queryStatic(ctx.g, 'MustTarget', o, { player }); };
  let flag: TargetNeed | undefined;
  if (!ctx.trigger && ctx.g.resolvingCtrl === undefined) {
    const i = needs.findIndex((n) => n.max > 0 && n.legal.some(must));
    if (i >= 0) {
      flag = { ...needs[i], min: Math.max(1, needs[i].min), legal: needs[i].max === 1 ? needs[i].legal.filter(must) : needs[i].legal };
      needs = needs.map((n, j) => (j === i ? flag! : n));
    }
  }
  for (const [i, n] of needs.entries()) {
    // so are ones that depend on an earlier pick ("... a permanent that shares a card type with it")
    if (i > 0 && (n.ab.params.TargetsWithDefinedController === 'ParentTarget' || n.ab.params.TargetUnique === 'True' || otherThanParent(n) || PAIRED.some((k) => n.ab.params[k]))) { later.push(n); continue; }
    if (n.legal.length < n.min) return 'fail';
    // "target ... of their choice that they control" (Echo Chamber, Arena): what is legal waits for who chooses
    if (n.ab.params.TargetingPlayerControls === 'True') { ask.push(n); continue; }
    if (n.ab.params.TargetsAtRandom === 'True') { result[n.key] = atRandom(ctx.g, n, n.legal); continue; }
    // forced: exactly `min` legal targets (so the only legal answer is "all of them"); with autoPick off only the unconditional min===max case
    if (n.legal.length === n.min && n.min > 0 && (autoPick || n.min === n.max)) result[n.key] = [...n.legal];
    else if (n.legal.length === 0) result[n.key] = [];
    else ask.push(n);
  }
  // "TargetingPlayer$ TriggeredPlayer" / "an opponent chooses the target" (Curse of Inertia, Dueling Grounds...): that player picks
  const groups = new Map<PlayerId, TargetNeed[]>();
  for (const n0 of ask) {
    const who = n0.ab.params.TargetingPlayer ? yield* targetingPlayer(ctx, n0.ab.params.TargetingPlayer, player) : player;
    const theirs = n0.ab.params.TargetingPlayerControls === 'True' ? n0.legal.filter((t) => t.kind === 'object' && ctx.g.obj(t.id)?.controller === who) : n0.legal;
    const n = theirs === n0.legal ? n0 : { ...n0, legal: theirs };
    if (n.legal.length < n.min) return 'fail';
    if (!n.legal.length) { result[n.key] = []; continue; }
    if (!groups.has(who)) groups.set(who, []);
    groups.get(who)!.push(n);
  }
  for (const [who, list] of groups) {
    const specs: TargetSpec[] = list.map((n, i) => ({ id: `t${i}`, prompt: n.prompt, min: n.min, max: Math.min(n.max, n.legal.length), legal: n.legal }));
    const resp = yield { kind: 'chooseTargets', player: who, prompt: `Choose targets for ${ctx.sourceName}`, sourceId: ctx.source?.id, specs, cancellable: cancellable && who === player, aux: targetAux(ctx, list) };
    if (resp.kind === 'cancel') return null;
    if (resp.kind !== 'targets') return null;
    list.forEach((n, i) => { result[n.key] = resp.targets[`t${i}`] ?? []; });
  }
  for (let n of later) {
    const taken = needs.slice(0, needs.indexOf(n)).flatMap((m) => result[m.key] ?? []);
    // "cards from that player's graveyard" (Loaming Shaman): what is legal, and how many, depend on the player just picked
    if (n.ab.params.TargetsWithDefinedController === 'ParentTarget') {
      const sofar = { ...ctx, targets: taken, parentTargets: taken };
      n = { ...n, ...targetCounts(sofar, n.ab), legal: legalTargetsFor(sofar, n.ab) };
    }
    const who = n.ab.params.TargetingPlayer ? yield* targetingPlayer(ctx, n.ab.params.TargetingPlayer, player) : player;
    const legal = n.legal.filter((t) => (n.ab.params.TargetingPlayerControls !== 'True' || (t.kind === 'object' && ctx.g.obj(t.id)?.controller === who)) && ((n.ab.params.TargetUnique !== 'True' && !otherThanParent(n)) || !taken.some((x) => same(x, t))) && pairOk(ctx, n.ab.params, taken[0], t));
    if (legal.length < n.min) return cancellable ? null : 'fail';
    if (legal.length === n.min && n.min > 0 && (autoPick || n.min === n.max)) { result[n.key] = [...legal]; continue; }
    if (!legal.length) { result[n.key] = []; continue; }
    if (n.ab.params.TargetsAtRandom === 'True') { result[n.key] = atRandom(ctx.g, n, legal); continue; }
    const resp = yield { kind: 'chooseTargets', player: who, prompt: `Choose targets for ${ctx.sourceName}`, sourceId: ctx.source?.id, specs: [{ id: 't0', prompt: n.prompt, min: n.min, max: Math.min(n.max, legal.length), legal }], cancellable: cancellable && who === player };
    if (resp.kind !== 'targets') return null;
    result[n.key] = resp.targets.t0 ?? [];
  }
  if (flag && flag.max > 1) {
    const got = result[flag.key] ?? [];
    if (!got.some(must)) result[flag.key] = [flag.legal.find(must)!, ...got].slice(0, Math.min(flag.max, got.length || 1));
  }
  // group restrictions across the chosen targets (the choice UI only knows min/max): trim to what's allowed
  for (const n of needs) {
    const fixed = groupRestrict(ctx, n, result[n.key] ?? []);
    if (fixed.length < Math.min(n.min, (result[n.key] ?? []).length)) return cancellable ? null : 'fail';
    result[n.key] = fixed;
  }
  return result;
}

/** "target creature chosen at random" (Goblin Test Pilot, Knight Rampager): the game picks. */
function atRandom(g: G, n: TargetNeed, legal: TargetRef[]): TargetRef[] {
  const max = Math.min(n.max, legal.length);
  const count = n.ab.params.RandomNumTargets === 'True' ? n.min + g.int(max - n.min + 1) : max;
  return g.shuffleArr([...legal]).slice(0, count);
}

/** Restrictions between the targets of one "two target creatures that ..." clause. */
function mateOk(ctx: Ctx, p: Record<string, string>, a: TargetRef, b: TargetRef): boolean {
  const g = ctx.g;
  const x = a.kind === 'object' ? g.obj(a.id) : undefined, y = b.kind === 'object' ? g.obj(b.id) : undefined;
  if (!x || !y) return true;
  const cx = chars(g, x), cy = chars(g, y);
  const shares = (l: string[], m: string[]) => l.some((v) => m.includes(v));
  if (p.TargetsWithSameCardType === 'True' && !shares(cx.types, cy.types)) return false;
  if (p.TargetsWithSameCreatureType === 'True' && !shares(cx.subtypes, cy.subtypes)) return false;
  if (p.TargetsWithoutSameCreatureType === 'True' && shares(cx.subtypes, cy.subtypes)) return false;
  if (p.TargetsWithDifferentNames === 'True' && g.nameOf(x) === g.nameOf(y)) return false;
  if (p.TargetsWithDifferentCMC === 'True' && cx.cmc === cy.cmc) return false;
  if (p.TargetsWithEqualToughness === 'True' && cx.toughness !== cy.toughness) return false;
  return true;
}
/** Restrictions of a second clause against the first one's target (exchange-control cards). */
// "any other target" (Special Move's Foot Toss): not the one the parent part targets
const otherThanParent = (n: TargetNeed): boolean => /\bNotDefinedParentTarget\b/.test(n.ab.params.ValidTgts ?? '');
const PAIRED = ['TargetsWithSharedCardType', 'TargetsWithSharedTypes', 'TargetsWithRelatedProperty'];
function pairOk(ctx: Ctx, p: Record<string, string>, first: TargetRef | undefined, t: TargetRef): boolean {
  const g = ctx.g;
  if (!PAIRED.some((k) => p[k])) return true;
  const word = p.TargetsWithSharedCardType;
  const ev = word === 'TriggeredCard' ? ctx.event?.card : undefined;
  const a = ev ? g.obj(ev) : first?.kind === 'object' ? g.obj(first.id) : undefined;
  const b = t.kind === 'object' ? g.obj(t.id) : undefined;
  if (!a || !b) return false;
  const ca = chars(g, a), cb = chars(g, b);
  if (word && !ca.types.some((v) => cb.types.includes(v))) return false;
  const list = p.TargetsWithSharedTypes?.toLowerCase().split(',');
  if (list && !list.some((v) => (ca.types as string[]).includes(v) && (cb.types as string[]).includes(v))) return false;
  if (p.TargetsWithRelatedProperty === 'LEPower' && (cb.power ?? 0) > (ca.power ?? 0)) return false;
  if (p.TargetsWithRelatedProperty === 'LECMC' && cb.cmc > ca.cmc) return false;
  return true;
}

/** TargetsWithSameController$ ("two target creatures controlled by the same player"), TargetsWithDifferentControllers$,
 *  MaxTotalTargetCMC$ / MaxTotalTargetPower$ ("with total mana value 6 or less"). Keeps the targets in order while they fit. */
function groupRestrict(ctx: Ctx, n: TargetNeed, picked: TargetRef[]): TargetRef[] {
  const p = n.ab.params;
  if (!Object.keys(p).some((k) => k.startsWith('TargetsWith') || k.startsWith('MaxTotalTarget') || k === 'TargetsForEachPlayer')) return picked;
  const g = ctx.g;
  const ctrlOf = (t: TargetRef) => (t.kind === 'player' ? t.id : g.obj(t.id)?.zone === 'battlefield' ? g.obj(t.id)?.controller : g.obj(t.id)?.owner);
  const out: TargetRef[] = [];
  let cmc = 0, pow = 0;
  const maxCmc = p.MaxTotalTargetCMC ? evalNum(ctx, p.MaxTotalTargetCMC) : Infinity;
  const maxPow = p.MaxTotalTargetPower ? evalNum(ctx, p.MaxTotalTargetPower) : Infinity;
  for (const t of picked) {
    const c = t.kind === 'object' && g.obj(t.id) ? chars(g, g.obj(t.id)!) : undefined;
    if (p.TargetsWithSameController === 'True' && out.length && ctrlOf(out[0]) !== ctrlOf(t)) continue;
    if (!out.every((x) => mateOk(ctx, p, x, t))) continue;
    // "for each opponent, up to one target ... from that player's graveyard" (TargetsForEachPlayer$: Assimilate the Wounded)
    if ((p.TargetsWithDifferentControllers === 'True' || p.TargetsForEachPlayer === 'True') && out.some((x) => ctrlOf(x) === ctrlOf(t))) continue;
    if (cmc + (c?.cmc ?? 0) > maxCmc || pow + (c?.power ?? 0) > maxPow) continue;
    cmc += c?.cmc ?? 0; pow += c?.power ?? 0;
    out.push(t);
  }
  return out;
}

/** Who picks the targets for "TargetingPlayer$ X": a Defined player, or (Player / Opponent) one the controller names. */
function* targetingPlayer(ctx: Ctx, spec: string, me: PlayerId): Gen<PlayerId> {
  const g = ctx.g;
  if (spec === 'Player' || spec === 'Opponent' || spec === 'Player.Opponent') {
    const cands = spec !== 'Player' ? g.opponents(me) : g.alivePlayers().map((p) => p.id);
    if (cands.length <= 1) return cands[0] ?? me;
    const resp = yield { kind: 'chooseOption', purpose: 'player', player: me, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: which player chooses the target?`, options: cands.map((id) => ({ id, label: g.pn(id), ref: { kind: 'player' as const, id } })), min: 1, max: 1, cancellable: false };
    const pick = resp.kind === 'options' ? resp.ids[0] : undefined;
    return cands.find((c) => c === pick) ?? cands[0];
  }
  // a Defined word that needs the parent's targets (ParentTargetedController) isn't resolvable while targets are being chosen
  try { return resolveDefined(ctx, spec).players.find((p) => g.player(p)?.status === 'playing') ?? me; } catch { return me; }
}

function g0(ctx: Ctx, player: PlayerId) {
  return ctx.g.player(player);
}

/** On resolution: filter out targets that became illegal. Returns whether anything legal remains among targeting abilities. */
export function recheckTargets(ctx: Ctx, abs: { key: string; ab: ScriptAbility }[]): { fizzled: boolean } {
  let hadAny = false;
  let anyLegal = false;
  for (const { key, ab } of abs) {
    const t = ctx.allTargets[key];
    if (!t || !targetsRequired(ab)) continue;
    if (t.length > 0) hadAny = true;
    const legal = legalTargetsFor(ctx, ab);
    const kept = t.filter((x) => {
      if (x.kind === 'object') {
        const o = ctx.g.obj(x.id);
        if (!o && !ctx.g.s.stack.some((i) => i.id === x.id && i.kind !== 'spell')) return false; // an ability on the stack has no card object
      }
      return legal.some((l) => l.kind === x.kind && l.id === x.id);
    });
    ctx.allTargets[key] = kept;
    if (kept.length > 0) anyLegal = true;
  }
  // fizzles if it had targets and all became illegal (608.2b)
  return { fizzled: hadAny && !anyLegal };
}

/** Fire BecomesTarget for every object targeted by a new stack item (Ward etc., CR 603.2). */
// changedBy: the name of the permanent whose ability changed these targets (Psychic Battle doesn't retrigger itself)
export function announceTargets(g: G, item: import('./state.js').StackItem, crime = true, changedBy?: string): void {
  for (const ts of Object.values(item.targets)) {
    for (const t of ts) if (t.kind === 'object') emit(g, { type: 'BecomesTarget', card: t.id, target: { kind: 'object', id: t.id }, player: item.controller, source: item.sourceId, extra: { itemId: item.id } });
  }
  // "Whenever one or more creatures you control become the target of ..." / "Whenever a player chooses one or more targets": once per item
  const all = Object.values(item.targets).flat();
  if (all.length) emit(g, { type: 'BecomesTargetOnce', player: item.controller, source: item.sourceId, extra: { itemId: item.id, kind: item.kind, cards: all.filter((t) => t.kind === 'object').map((t) => t.id), players: all.filter((t) => t.kind === 'player').map((t) => t.id), changedBy } });
  // 700.13: casting a spell, activating an ability or putting a trigger on the stack that targets an opponent, something an
  // opponent controls or a card in an opponent's graveyard is committing a crime (once per spell / ability)
  if (crime && !item.isCopy) {
    const opps = g.opponents(item.controller);
    const isCrime = Object.values(item.targets).flat().some((t) => {
      if (t.kind === 'player') return opps.includes(t.id);
      const o = g.obj(t.id);
      return !!o && (o.zone === 'battlefield' || o.zone === 'stack' ? opps.includes(o.controller) : o.zone === 'graveyard' && opps.includes(o.owner));
    });
    if (isCrime) (g.s.turnInfo.tally ??= {})[`crime:${item.controller}`] = 1;
    if (isCrime) emit(g, { type: 'CommitCrime', player: item.controller, source: item.sourceId });
  }
}
import { emit } from './events.js';
