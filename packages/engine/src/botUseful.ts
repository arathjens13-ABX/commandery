import type { PlayerId, ScriptAbility, TargetRef } from '@commandery/shared';
import { chainOf } from './abilities.js';
import { canAttackNow, isCreature, pw, tough } from './botSense.js';
import { foes } from './botPolitics.js';
import { canAffordSlots } from './cast.js';
import { parseCosts } from './costs.js';
import { resolveX } from './mana.js';
import { chars, hasKeyword, parseInlineScript } from './characteristics.js';
import type { G } from './core.js';
import { animateMods } from './effects/animate.js';
import { subjects } from './effects/util.js';
import { filterCtxFor, matchesFilter } from './filters.js';
import type { Ctx } from './registry.js';
import type { GameObject } from './state.js';
import { conditionOk, ctxForSource, evalNum } from './values.js';

export const EVASION = ['Flying', 'Trample', 'Menace', 'Shadow', 'Horsemanship', 'Fear', 'Intimidate', 'Skulk'];
/** Keywords where a second copy counts */
const STACKS = /^(Exalted|Bushido|Annihilator|Toxic|Poisonous|Flanking|Afflict|Prowess|Rampage|Cascade|Battle cry|Myriad|Ward|Training|Melee|Mentor|Dethrone|Extort|Afterlife|Persist|Modular|Renown|Storm|Evolve|Firebending|Mobilize|Casualty)\b|additional|CanBlock/i;
const LOOKS = new Set(['ChooseColor', 'ChooseType', 'ChooseCard', 'ChoosePlayer', 'ChooseNumber', 'PeekAndReveal', 'Reveal', 'RevealHand', 'RearrangeTopOfLibrary', 'MustBlock', 'Clone']);
const SETUP = new Set(['Cleanup', 'StoreSVar', 'TargetOnly']);
const words = (s: string | undefined) => (s ?? '').split(/\s*&\s*/).map((k) => k.trim()).filter(Boolean);
const amount = (ctx: Ctx, e: string | undefined): number => (e === undefined ? 0 : evalNum(ctx, e));

export const onlyEvasion = (ab: ScriptAbility): boolean =>
  ab.api === 'Pump' && ab.params.NumAtt === undefined && ab.params.NumDef === undefined && !!ab.params.KW && words(ab.params.KW).every((k) => EVASION.includes(k));

function hasAlready(g: G, o: GameObject, k: string): boolean {
  if (STACKS.test(k)) return false;
  return hasKeyword(chars(g, o), k) || g.s.effects.some((e) => e.objs?.includes(o.id) && e.mods.addKeywords?.includes(k));
}

/** This step changes nothing */
function idleStep(ctx: Ctx, src: GameObject, ab: ScriptAbility, done: boolean): boolean {
  const { g } = ctx;
  const p = ab.params;
  if (SETUP.has(ab.api)) return true;
  if (LOOKS.has(ab.api)) return done;
  const objs = () => subjects(ctx, ab, 'Self').objects;
  const all = (valid: string | undefined) => {
    const fc = filterCtxFor(g, ctx.controller, src, ctx.svars);
    fc.targets = ctx.targets; fc.x = ctx.x;
    return g.inZone('battlefield').filter((o) => matchesFilter(fc, valid ?? 'Creature', o));
  };
  const fromSrc = (o: GameObject) => g.s.effects.filter((e) => e.source === src.id && e.objs?.includes(o.id));
  switch (ab.api) {
    case 'Pump': case 'PumpAll': {
      if (p.PumpZone || p.AtEOT || p.DefinedKW || p.DefinedLandwalk || p.SharedKeywordsZone || p.CanBlockAmount || p.CanBlockAny || p.LeaveBattlefield || p.ReplaceDyingDefined || p.RememberPumped || p.RememberObjects) return false;
      if (/Double/.test(`${p.NumAtt} ${p.NumDef}`) || amount(ctx, p.NumAtt) || amount(ctx, p.NumDef)) return false;
      const on = ab.api === 'Pump' ? subjects(ctx, ab, 'Self') : { objects: all(p.ValidCards), players: [] };
      if (on.players.length) return false;
      if (p.KWChoice || p.RandomKeyword) {
        const any = (p.KWChoice ?? '').split(',').map((k) => k.trim()).concat(words(p.KW)).filter(Boolean);
        return on.objects.every((o) => any.every((k) => hasAlready(g, o, k)) || (!!p.KWChoice && fromSrc(o).some((e) => e.mods.addKeywords?.some((k) => any.includes(k)))));
      }
      return on.objects.every((o) => words(p.KW).every((k) => hasAlready(g, o, k)));
    }
    case 'Animate': case 'AnimateAll': {
      if (p.AtEOT || p.LeaveBattlefield) return false;
      // Blind Seer
      if (!['Power', 'Toughness', 'Types', 'RemoveTypes', 'Keywords', 'HiddenKeywords', 'RemoveKeywords', 'CantHaveKeyword', 'Abilities', 'Triggers', 'staticAbilities', 'StaticAbilities', 'Replacements', 'RemoveAllAbilities', 'RemoveCardTypes', 'RemoveLandTypes', 'RemoveCreatureTypes', 'AddAllCreatureTypes', 'Name', 'RevertCost', 'Crew'].some((k) => p[k] !== undefined)) return true;
      const same = JSON.stringify(animateMods(ctx, ab));
      return (ab.api === 'Animate' ? objs() : all(p.ValidCards)).every((o) => fromSrc(o).some((e) => JSON.stringify(e.mods) === same));
    }
    case 'Protection': return objs().every((o) => fromSrc(o).some((e) => e.mods.addKeywords?.some((k) => k.startsWith('Protection'))));
    case 'Debuff': return !p.AllSuffixKeywords && objs().every((o) => words(p.Keywords).every((k) => !hasKeyword(chars(g, o), k)));
    case 'Regenerate': return objs().every((o) => Number(o.flags.regenShield ?? 0) > 0);
    case 'Untap': return !p.Amount && !p.UntapType && objs().every((o) => !o.tapped);
    case 'Tap': return objs().every((o) => o.tapped);
    case 'AlterAttribute': return p.Attributes === 'Saddled' && objs().every((o) => o.special?.saddledTurn === g.s.turn);
    case 'Effect': {
      if (p.Triggers || p.Abilities || p.AtEOT || p.SetChosenNumber || !(p.StaticAbilities || p.ReplacementEffects)) return false;
      const marks = /Targeted/.test(p.RememberObjects ?? '') ? ctx.targets.map((t) => (t.kind === 'player' ? 'p:' + t.id : t.id)) : [];
      const lines = (names: string | undefined, kind: 'S' | 'R') => (names ?? '').split(',').map((n) => n.trim()).filter(Boolean).map((n) => parseInlineScript(ctx.svars[n] ?? '', kind));
      const live = g.s.effects.filter((e) => e.source === src.id);
      const st = lines(p.StaticAbilities, 'S'), rp = lines(p.ReplacementEffects, 'R');
      return st.every((l) => !!l && !/Add(Power|Toughness)\$/.test(l.raw) && live.some((e) => e.st?.line.raw === l.raw && marks.every((m) => e.st!.remembered.includes(m))))
        && rp.every((l) => !!l && l.params.Prevent === 'True' && live.some((e) => e.repl?.line.raw === l.raw && marks.every((m) => e.repl!.remembered.includes(m))));
    }
    default: return false;
  }
}

/** Changes nothing now, on `t` if targeted */
export function addsNothing(g: G, me: PlayerId, src: GameObject, svars: Record<string, string>, ab: ScriptAbility, done = false, t?: TargetRef): boolean {
  try {
    const ctx = ctxForSource(g, src, svars);
    ctx.controller = me;
    // Figure of Destiny
    if (!t && !conditionOk(ctx, ab.params, 'Condition')) return true;
    const chain = chainOf(svars, ab);
    const aimed = chain.filter((x) => x.ab.params.ValidTgts !== undefined);
    if (aimed.length && (!t || aimed.length > 1)) return false;
    if (t) ctx.targets = [t];
    for (const { key } of aimed) if (t) ctx.allTargets[key] = [t];
    // Equip
    if (ab.api === 'Attach' && t && !ab.params.Object && chars(g, src).subtypes.includes('Equipment') && src.attachedTo) {
      const host = g.obj(src.attachedTo), next = t.kind === 'object' ? g.obj(t.id) : undefined;
      return !!host && !!next && (host.id === next.id || (host.controller === next.controller && chars(g, next).cmc <= chars(g, host).cmc));
    }
    return chain.every((x) => idleStep(ctx, src, x.ab, done));
  } catch { return false; }
}

// ------------------------------------------------------------------------------------------------ whole-board effects
const weight = (g: G, o: GameObject) => 1 + chars(g, o).cmc * 0.5 + pw(g, o);
/** Mirror Entity */
function resizeScore(g: G, me: PlayerId, ctx: Ctx, src: GameObject, ab: ScriptAbility, on: GameObject[]): number {
  const p = ab.params;
  let sum = 0;
  for (const o of on) {
    const extra = (o.counters.P1P1 ?? 0) - (o.counters.M1M1 ?? 0);
    const power = p.Power === undefined ? pw(g, o) : amount(ctx, p.Power) + extra;
    const health = p.Toughness === undefined ? tough(g, o) : amount(ctx, p.Toughness) + extra - o.damage;
    const mine = o.controller === me;
    const was = isCreature(g, o);
    if (health <= 0) { sum += (mine ? -4 : 1) * (1 + weight(g, o)); continue; }
    if (!mine) { sum -= was ? (power - pw(g, o)) * 0.5 : 0; continue; }
    const fresh = o.ctrlTs > (g.s.turnStartTs[me] ?? 0) && !hasKeyword(chars(g, o), 'Haste');
    const defends = hasKeyword(chars(g, o), 'Defender') || /Defender/.test(p.Keywords ?? '');
    const fights = g.s.activePlayer === me && g.s.step === 'main1' && !o.tapped && !fresh && !defends;
    const gain = power - (was ? pw(g, o) : 0);
    sum += gain > 0 ? (fights ? gain : 0) : gain;
    if (was && health < tough(g, o)) sum -= (tough(g, o) - health) * 0.5;
  }
  return sum;
}
/** Crypt Rats, Toxic Deluge */
function wipeScore(g: G, me: PlayerId, ctx: Ctx, ab: ScriptAbility, on: GameObject[]): number {
  const p = ab.params;
  const dies = (o: GameObject) => {
    if (ab.api === 'DestroyAll') return !hasKeyword(chars(g, o), 'Indestructible');
    if (ab.api === 'PumpAll') return -amount(ctx, p.NumDef) >= tough(g, o);
    return isCreature(g, o) && amount(ctx, p.NumDmg) >= tough(g, o) && !hasKeyword(chars(g, o), 'Indestructible');
  };
  const rivals = Math.max(1, foes(g, me).length);
  return on.filter(dies).reduce((a, o) => a + (o.controller === me ? -weight(g, o) : foes(g, me).includes(o.controller) ? weight(g, o) * (rivals > 1 ? 1.4 / rivals : 1) : 0), 0);
}
/** Worth of a whole-board effect at X, null for other effects */
export function boardScore(g: G, me: PlayerId, src: GameObject, svars: Record<string, string>, root: ScriptAbility, x: number): number | null {
  const ctx = ctxForSource(g, src, svars);
  ctx.controller = me; ctx.x = x; ctx.xSet = true;
  const usesX = /\bX\b/.test(root.params.Cost ?? '');
  let sum: number | null = null;
  for (const { ab } of chainOf(svars, root)) {
    const p = ab.params;
    const all = () => {
      const fc = filterCtxFor(g, me, src, svars);
      fc.x = x;
      return g.inZone('battlefield').filter((o) => matchesFilter(fc, p.ValidCards ?? 'Creature', o));
    };
    try {
      if (p.ValidTgts !== undefined) continue;
      if ((ab.api === 'AnimateAll' || (ab.api === 'Animate' && usesX)) && (p.Power !== undefined || p.Toughness !== undefined)) sum = (sum ?? 0) + resizeScore(g, me, ctx, src, ab, ab.api === 'AnimateAll' ? all() : subjects(ctx, ab, 'Self').objects);
      else if (ab.api === 'DamageAll' || ab.api === 'DestroyAll' || (ab.api === 'PumpAll' && amount(ctx, p.NumDef) < 0)) sum = (sum ?? 0) + wipeScore(g, me, ctx, ab, all());
      // Flowstone Hellion
      else if (ab.api === 'Pump' && amount(ctx, p.NumDef) < 0) for (const o of subjects(ctx, ab, 'Self').objects) if (o.controller === me && tough(g, o) + amount(ctx, p.NumDef) <= 0) sum = (sum ?? 0) - 1 - weight(g, o);
    } catch { continue; }
  }
  return sum;
}
/** Best X for the whole board; undefined: X is for something else, null: none helps */
export function bestX(g: G, me: PlayerId, src: GameObject, svars: Record<string, string>, root: ScriptAbility, min: number, max: number): number | null | undefined {
  let best: number | null = null, top = 0;
  const life = /PayLife<X/.test(JSON.stringify(src.zone === 'battlefield' ? root.params.Cost ?? '' : chars(g, src).statics)) ? 0.4 : 0;
  for (let x = min; x <= Math.min(max, 20); x++) {
    const s = boardScore(g, me, src, svars, root, x);
    if (s === null) { if (x > 0) return undefined; continue; }
    if (s - life * x > top) { top = s - life * x; best = x; }
  }
  return best;
}

/** Targets of a permanent's ability that would gain nothing from it */
export function idleTargets(g: G, me: PlayerId, src: GameObject, svars: Record<string, string>, ab: ScriptAbility, from: TargetRef[], evades: boolean, done = false): TargetRef[] {
  if (src.zone !== 'battlefield') return [];
  return from.filter((t) => {
    const o = t.kind === 'object' ? g.obj(t.id) : undefined;
    return (evades && !!o && o.controller === me && !canAttackNow(g, me, o)) || addsNothing(g, me, src, svars, ab, done, t);
  });
}
/** The highest X the bot can pay for */
export function payableX(g: G, me: PlayerId, src: GameObject, ab: ScriptAbility): number {
  const pc = parseCosts(ab.params.Cost);
  if (!pc.hasX) return 20;
  const color = ({ White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' } as const)[ab.params.XColor ?? ''];
  let x = 0;
  while (x < 20 && canAffordSlots(g, me, resolveX(pc.slots, x + 1, color), pc.tap ? new Set([src.id]) : undefined)) x++;
  return x;
}
/** An activation that does nothing, comes at a bad time or costs the bot its own creatures */
export function pointless(g: G, me: PlayerId, src: GameObject, ab: ScriptAbility, done: boolean): boolean {
  const svars = chars(g, src).svars;
  const cost = ab.params.Cost ?? '';
  const walker = ab.params.Planeswalker === 'True';
  if (!walker && addsNothing(g, me, src, svars, ab, done)) return true;
  const mine = g.s.activePlayer === me && g.s.step === 'main1';
  const able = (o: GameObject) => canAttackNow(g, me, o);
  if (!walker && onlyEvasion(ab) && !ab.params.SubAbility) {
    if (!mine) return true;
    if (ab.params.ValidTgts === undefined) { try { const ctx = ctxForSource(g, src, svars); if (!subjects(ctx, ab, 'Self').objects.some(able)) return true; } catch { return false; } }
  }
  // Crew
  if (ab.params.Crew === 'True' && (!mine || src.tapped)) return true;
  if (/(^|\s)X(\s|$)|Waterbend<X>/.test(cost)) return boardScore(g, me, src, svars, ab, 1) !== null && bestX(g, me, src, svars, ab, 1, payableX(g, me, src, ab)) == null;
  if (/\bX\b/.test(cost)) return false;
  const s = boardScore(g, me, src, svars, ab, 0);
  return s !== null && s <= 0;
}
