import { targetFate, targetSays } from './pickFate.js';
import { cleanText } from './sanitize.js';
import { describeFilter } from './text.js';
// CR 608.2b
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

/** Animate Dead */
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
  if (ab.api === 'ChangeZone' && p.Origin && p.Origin.toLowerCase() !== 'battlefield' && !/^(Player|Opponent)\b/.test(p.ValidTgts ?? '')) return p.Origin.toLowerCase().split(',').map((s) => s.trim());
  return ['battlefield'];
}

/** CR 115.4, 702.11, 702.18 */
export function canTargetObject(g: G, obj: GameObject, ctrl: PlayerId, source?: GameObject): boolean {
  // CR 702.11a, 702.18a, 702.16
  if (obj.zone === 'battlefield') {
    const c = chars(g, obj);
    if (hasKeyword(c, 'Shroud') && !queryStatic(g, 'IgnoreShroud', obj, { source, controller: ctrl })) return false;
    if (hasKeyword(c, 'Hexproof') && obj.controller !== ctrl && !queryStatic(g, 'IgnoreHexproof', obj, { source, controller: ctrl })) return false;
    if (source && hasProtectionFrom(g, obj, source)) return false;
  }
  if (queryStatic(g, 'CantTarget', obj, { source, controller: ctrl })) return false;
  return true;
}
/** CR 702.11c, 702.18a */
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

/** ValidAfterStack$ of the Keepers */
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
  fc.remembered = ctx.source?.remembered.length ? [...new Set([...ctx.remembered, ...ctx.source.remembered])] : ctx.remembered;
  fc.activator = ctx.controller;
  // Tyrant's Familiar, Ojutai, Soul of Winter
  fc.event = ctx.event;
  fc.eventPlayer = ctx.event?.player;
  fc.x = ctx.x; fc.scratch = ctx.scratch;
  if (byParent(ab)) fc.targets = ctx.parentTargets;
  const out: TargetRef[] = [];
  // CR 115.4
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
        if (!targetingOk(ctx, it, ab.params)) continue;
        if (it.kind !== 'spell') {
          // Tale's End, Strionic Resonator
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
        if (ab.api === 'Attach' && ctx.source && !ab.params.Object && !ab.params.Defined && queryStatic(g, 'CantAttach', ctx.source, { to: o })) continue;
        if (matchesFilter(fc, z === 'battlefield' ? objSpec : spec, o) && canTargetObject(g, o, ctx.controller, ctx.source)) out.push({ kind: 'object', id: o.id });
      }
    }
  }
  // Drown in the Loch
  const own = /^(cmc|power)LECardsInGraveyard$/.exec(ab.params.TargetsWithControllerProperty ?? '')?.[1];
  if (own) {
    return out.filter((t) => {
      const o = t.kind === 'object' ? g.obj(t.id) : undefined;
      if (!o) return false;
      const cards = g.inZone('graveyard', o.controller);
      return own === 'cmc' ? chars(g, o).cmc <= cards.length : (chars(g, o).power ?? 0) <= cards.filter((c) => chars(g, c).types.includes('creature')).length;
    });
  }
  // Karmic Justice
  if (ab.params.TargetsWithDefinedController) {
    let who: PlayerId[] = [];
    try { who = resolveDefined(ctx, ab.params.TargetsWithDefinedController).players; } catch { return out; }
    return out.filter((t) => t.kind === 'object' && who.includes(g.obj(t.id)?.controller as PlayerId));
  }
  return out;
}

export function targetCounts(ctx: Ctx, ab: ScriptAbility): { min: number; max: number } {
  const p = ab.params;
  const num = (e: string, d: number): number => { try { return evalNum(ctx, e); } catch { return d; } };
  const min = p.TargetMin !== undefined ? num(p.TargetMin, 1) : 1;
  // TargetMax$ OneEach
  const max = p.TargetMax === 'OneEach' ? Math.max(1, ctx.g.opponents(ctx.controller).filter((x) => ctx.g.player(x).status === 'playing').length) : p.TargetMax !== undefined ? num(p.TargetMax, Math.max(1, min)) : Math.max(1, min);
  // CR 601.2d
  const cap = p.DividedAsYouChoose !== undefined ? num(p.DividedAsYouChoose, max) : max;
  return { min, max: Math.max(min, Math.min(max, cap)) };
}

// Searing Blaze, Yosei
const byParent = (ab: ScriptAbility): boolean => /ParentTarget/.test(ab.params.TargetsWithDefinedController ?? '') || /(?<!NotDefined)ParentTarget/.test(ab.params.ValidTgts ?? '');

export function collectNeeds(ctx: Ctx, root: ScriptAbility, modes: string[] = []): TargetNeed[] {
  const needs: TargetNeed[] = [];
  const promptOf = (ab: ScriptAbility) => (ab.params.TgtPrompt ? cleanText(ab.params.TgtPrompt, { name: ctx.sourceName }) : defaultPrompt(ab));
  const visit = (key: string, ab: ScriptAbility) => {
    if (!targetsRequired(ab)) return;
    const prev = needs[needs.length - 1];
    if (prev && byParent(ab)) {
      // Goblin Welder, Mutiny
      const each = prev.legal.map((t) => {
        const cx = { ...ctx, targets: [t], parentTargets: [t] };
        return { t, ...targetCounts(cx, ab), legal: legalTargetsFor(cx, ab).filter((x) => ab.params.TargetUnique !== 'True' || x.id !== t.id) };
      });
      const ok = each.filter((e) => e.legal.length >= e.min);
      if (prev.min > 0) prev.legal = ok.map((e) => e.t);
      const legal = ok.flatMap((e) => e.legal);
      needs.push({ key, ab, prompt: promptOf(ab), min: Math.min(...ok.map((e) => e.min), each.length ? Infinity : 0) || 0, max: Math.max(0, ...ok.map((e) => e.max)), legal: legal.filter((t, i) => legal.findIndex((x) => x.id === t.id) === i) });
      return;
    }
    const { min, max } = targetCounts(ctx, ab);
    needs.push({ key, ab, prompt: promptOf(ab), min, max, legal: legalTargetsFor(ctx, ab) });
  };
  for (const { key, ab } of chainOf(ctx.svars, root)) visit(key, ab);
  for (const m of modes) {
    const mab = svarAbility(ctx.svars, m);
    if (!mab) continue;
    const from = needs.length;
    for (const { key, ab } of chainOf(ctx.svars, mab)) visit(key === '' ? m : key, ab);
    // Unite the Coalition: say which mode each pick is for
    const says = mab.params.SpellDescription;
    if (modes.length > 1 && says) for (const n of needs.slice(from)) n.prompt = `${n.prompt} — ${cleanText(says, { name: ctx.sourceName })}`;
  }
  return needs;
}

function defaultPrompt(ab: ScriptAbility): string {
  const d = describeFilter(ab.params.ValidTgts, 'target');
  return d === 'any target' ? 'Choose any target' : `Choose target ${d}`;
}

export function targetStillLegal(ctx: Ctx, ab: ScriptAbility, ref: TargetRef): boolean {
  const legal = legalTargetsFor(ctx, ab);
  return legal.some((t) => t.kind === ref.kind && t.id === ref.id);
}

export interface TargetAux { needs: { ab: ScriptAbility; num?: number }[]; svars: Record<string, string> }
function targetAux(ctx: Ctx, list: TargetNeed[]): TargetAux {
  const num = (e: string | undefined) => { if (e === undefined) return undefined; try { return evalNum(ctx, e); } catch { return undefined; } };
  return { needs: list.map((n) => ({ ab: n.ab, num: num(n.ab.params.NumDmg ?? n.ab.params.NumDef ?? n.ab.params.LifeAmount) })), svars: ctx.svars };
}

const doesFor = (ctx: Ctx, n: TargetNeed): { does?: string; says?: string } => {
  const does = targetFate(ctx, n.ab, n.max > 1);
  const says = does ? undefined : targetSays(ctx, n.ab, n.prompt);
  return does ? { does } : says ? { says } : {};
};

/** CR 601.2c, 603.3d */
export interface TargetRun { index: number; of: number; same?: Record<string, TargetRef[]> }
export function reuseTargets(needs: TargetNeed[], same: Record<string, TargetRef[]> | undefined): Record<string, TargetRef[]> | null {
  if (!same || Object.keys(same).length !== needs.length) return null;
  const ok = needs.every((n) => {
    const ts = same[n.key];
    return !!ts && ts.length >= n.min && ts.length <= n.max && ts.every((t) => n.legal.some((l) => l.kind === t.kind && l.id === t.id));
  });
  return ok ? structuredClone(same) : null;
}

export const targetNames = (g: G, ts: TargetRef[]): string => ts.map((t) => (t.kind === 'player' ? g.pn(t.id) : g.obj(t.id) ? g.nameOf(g.obj(t.id)!) : g.s.stack.find((i) => i.id === t.id)?.sourceName ?? 'something gone')).join(', ');

export interface TargetAsk {
  prompt?: string;
  /** Deflecting Swat */
  decline?: string;
  /** Blood Artist */
  repeat?: { index: number; of: number };
  onRest?: () => void;
}
export function* chooseTargetsFor(ctx: Ctx, needs: TargetNeed[], cancellable: boolean, player: PlayerId = ctx.controller, how: TargetAsk = {}): Gen<Record<string, TargetRef[]> | null | 'fail'> {
  const result: Record<string, TargetRef[]> = {};
  const prompt = how.prompt ?? `Choose targets for ${ctx.sourceName}`;
  const ask: TargetNeed[] = [];
  const autoPick = g0(ctx, player).stops.autoPick !== false;
  const later: TargetNeed[] = [];
  const same = (a: TargetRef, b: TargetRef) => a.kind === b.kind && a.id === b.id;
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
    if (i > 0 && (byParent(n.ab) || n.ab.params.TargetUnique === 'True' || otherThanParent(n) || PAIRED.some((k) => n.ab.params[k]))) { later.push(n); continue; }
    if (n.legal.length < n.min) return 'fail';
    // Echo Chamber
    if (n.ab.params.TargetingPlayerControls === 'True') { ask.push(n); continue; }
    if (n.ab.params.TargetsAtRandom === 'True') { result[n.key] = atRandom(ctx.g, n, n.legal); continue; }
    if (!how.decline && n.legal.length === n.min && n.min > 0 && (autoPick || n.min === n.max)) result[n.key] = [...n.legal];
    else if (n.legal.length === 0) result[n.key] = [];
    else ask.push(n);
  }
  // Curse of Inertia, Dueling Grounds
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
  const repeat = how.repeat && how.repeat.of > 1 && groups.size === 1 && !later.length && groups.has(player) ? how.repeat : undefined;
  // Kitsune, Dragon's Daughter
  for (const n of ask) if (grouped(n) && n.min > 1 && !firstFit(ctx, n)) return 'fail';
  for (const [who, list] of groups) for (let tries = 0; ; tries++) {
    const specs: TargetSpec[] = list.map((n, i) => ({ id: `t${i}`, prompt: n.ab.params.TargetsWithDifferentControllers === 'True' && n.max > 1 ? `${n.prompt} (each controlled by a different player)` : n.prompt, min: n.min, max: Math.min(n.max, n.legal.length), legal: n.legal, ...doesFor(ctx, n) }));
    const resp = yield { kind: 'chooseTargets', player: who, prompt, sourceId: ctx.source?.id, specs, cancellable: cancellable && who === player, ...(how.decline && who === player ? { decline: how.decline } : {}), ...(repeat ? { repeat } : {}), aux: targetAux(ctx, list) };
    if (resp.kind === 'cancel') return null;
    if (resp.kind !== 'targets') return null;
    if (repeat && resp.forRest) how.onRest?.();
    list.forEach((n, i) => { result[n.key] = resp.targets[`t${i}`] ?? []; });
    const wrong = list.filter((n) => grouped(n) && n.min > 1 && groupRestrict(ctx, n, result[n.key]!).length < n.min);
    if (!wrong.length) break;
    if (tries < 2) continue;
    for (const n of wrong) result[n.key] = firstFit(ctx, n)!;
    break;
  }
  for (let n of later) {
    const taken = needs.slice(0, needs.indexOf(n)).flatMap((m) => result[m.key] ?? []);
    // Loaming Shaman
    if (byParent(n.ab)) {
      const sofar = { ...ctx, targets: taken, parentTargets: taken };
      n = { ...n, ...targetCounts(sofar, n.ab), legal: legalTargetsFor(sofar, n.ab) };
    }
    const who = n.ab.params.TargetingPlayer ? yield* targetingPlayer(ctx, n.ab.params.TargetingPlayer, player) : player;
    const legal = n.legal.filter((t) => (n.ab.params.TargetingPlayerControls !== 'True' || (t.kind === 'object' && ctx.g.obj(t.id)?.controller === who)) && ((n.ab.params.TargetUnique !== 'True' && !otherThanParent(n)) || !taken.some((x) => same(x, t))) && pairOk(ctx, n.ab.params, taken[0], t));
    if (legal.length < n.min) return cancellable ? null : 'fail';
    if (legal.length === n.min && n.min > 0 && (autoPick || n.min === n.max)) { result[n.key] = [...legal]; continue; }
    if (!legal.length) { result[n.key] = []; continue; }
    if (n.ab.params.TargetsAtRandom === 'True') { result[n.key] = atRandom(ctx.g, n, legal); continue; }
    const resp = yield { kind: 'chooseTargets', player: who, prompt, sourceId: ctx.source?.id, specs: [{ id: 't0', prompt: n.prompt, min: n.min, max: Math.min(n.max, legal.length), legal, ...doesFor(ctx, n) }], cancellable: cancellable && who === player, ...(how.decline && who === player ? { decline: how.decline } : {}) };
    if (resp.kind !== 'targets') return null;
    result[n.key] = resp.targets.t0 ?? [];
  }
  if (flag && flag.max > 1) {
    const got = result[flag.key] ?? [];
    if (!got.some(must)) result[flag.key] = [flag.legal.find(must)!, ...got].slice(0, Math.min(flag.max, got.length || 1));
  }
  for (const n of needs) {
    const fixed = groupRestrict(ctx, n, result[n.key] ?? []);
    if (fixed.length < Math.min(n.min, (result[n.key] ?? []).length)) return cancellable ? null : 'fail';
    result[n.key] = fixed;
  }
  return result;
}

/** Goblin Test Pilot, Knight Rampager */
function atRandom(g: G, n: TargetNeed, legal: TargetRef[]): TargetRef[] {
  const max = Math.min(n.max, legal.length);
  const count = n.ab.params.RandomNumTargets === 'True' ? n.min + g.int(max - n.min + 1) : max;
  return g.shuffleArr([...legal]).slice(0, count);
}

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
// Special Move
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

const grouped = (n: TargetNeed): boolean => Object.keys(n.ab.params).some((k) => k.startsWith('TargetsWith') || k.startsWith('MaxTotalTarget') || k === 'TargetsForEachPlayer');
function firstFit(ctx: Ctx, n: TargetNeed): TargetRef[] | undefined {
  for (const t of n.legal) {
    const got = groupRestrict(ctx, n, [t, ...n.legal.filter((x) => x !== t)]);
    if (got.length >= n.min) return got.slice(0, n.min);
  }
  return undefined;
}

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
    // Assimilate the Wounded
    if ((p.TargetsWithDifferentControllers === 'True' || p.TargetsForEachPlayer === 'True') && out.some((x) => ctrlOf(x) === ctrlOf(t))) continue;
    if (cmc + (c?.cmc ?? 0) > maxCmc || pow + (c?.power ?? 0) > maxPow) continue;
    cmc += c?.cmc ?? 0; pow += c?.power ?? 0;
    out.push(t);
  }
  return out;
}

function* targetingPlayer(ctx: Ctx, spec: string, me: PlayerId): Gen<PlayerId> {
  const g = ctx.g;
  if (spec === 'Player' || spec === 'Opponent' || spec === 'Player.Opponent') {
    const cands = spec !== 'Player' ? g.opponents(me) : g.alivePlayers().map((p) => p.id);
    if (cands.length <= 1) return cands[0] ?? me;
    const resp = yield { kind: 'chooseOption', purpose: 'player', player: me, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: which player chooses the target?`, options: cands.map((id) => ({ id, label: g.pn(id), ref: { kind: 'player' as const, id } })), min: 1, max: 1, cancellable: false };
    const pick = resp.kind === 'options' ? resp.ids[0] : undefined;
    return cands.find((c) => c === pick) ?? cands[0];
  }
  try { return resolveDefined(ctx, spec).players.find((p) => g.player(p)?.status === 'playing') ?? me; } catch { return me; }
}

function g0(ctx: Ctx, player: PlayerId) {
  return ctx.g.player(player);
}

/** On resolution */
export function recheckTargets(ctx: Ctx, abs: { key: string; ab: ScriptAbility }[]): { fizzled: boolean } {
  let hadAny = false;
  let anyLegal = false;
  let parents: TargetRef[] = [];
  for (const { key, ab } of abs) {
    const t = ctx.allTargets[key];
    if (!t || !targetsRequired(ab)) continue;
    if (t.length > 0) hadAny = true;
    const legal = legalTargetsFor(byParent(ab) ? { ...ctx, targets: parents, parentTargets: parents } : ctx, ab);
    parents = [...t];
    const kept = t.filter((x) => {
      if (x.kind === 'object') {
        const o = ctx.g.obj(x.id);
        if (!o && !ctx.g.s.stack.some((i) => i.id === x.id && i.kind !== 'spell')) return false;
      }
      return legal.some((l) => l.kind === x.kind && l.id === x.id);
    });
    ctx.allTargets[key] = kept;
    if (kept.length > 0) anyLegal = true;
  }
  // CR 608.2b
  return { fizzled: hadAny && !anyLegal };
}

// Chira, All In
function picksAtRandom(item: import('./state.js').StackItem): boolean {
  const seen = new Set<string>();
  const look = (raw: string): boolean => /TargetsAtRandom\$ True/.test(raw)
    || [...raw.matchAll(/(?:SubAbility|Choices)\$ ([\w,]+)/g)].flatMap((m) => m[1].split(',')).some((n) => !seen.has(n) && !!seen.add(n) && look(item.svars?.[n] ?? ''));
  return look(item.ability?.raw ?? '');
}

/** CR 603.2 */
// Psychic Battle
export function announceTargets(g: G, item: import('./state.js').StackItem, crime = true, changedBy?: string, randomBy?: PlayerId): void {
  for (const ts of Object.values(item.targets)) {
    for (const t of ts) if (t.kind === 'object') emit(g, { type: 'BecomesTarget', card: t.id, target: { kind: 'object', id: t.id }, player: item.controller, source: item.sourceId, extra: { itemId: item.id } });
  }
  const all = Object.values(item.targets).flat();
  const random = randomBy ?? (all.length && !changedBy && picksAtRandom(item) ? item.controller : undefined);
  if (all.length) emit(g, { type: 'BecomesTargetOnce', player: item.controller, source: item.sourceId, extra: { itemId: item.id, kind: item.kind, cards: all.filter((t) => t.kind === 'object').map((t) => t.id), players: all.filter((t) => t.kind === 'player').map((t) => t.id), changedBy, random } });
  // CR 700.13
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
