// Value expression evaluator: ints, X, SVar refs, `Count$...`, `Targeted$CardPower`, ..., with `/Plus.N` style math suffixes.
// Evaluators are registered with registerValue('Count$Valid', fn). Unknown expression => throws UnsupportedValue.
import { allFourBent } from './bend.js';
import { stepMatches } from './phases.js';
import type { GameObject } from './state.js';
import type { G } from './core.js';
import type { Ctx } from './registry.js';
import type { Color, PlayerId } from '@commandery/shared';
import { getValue, registerValue } from './registry.js';
import { matchesFilter, filterCtxFor, charsOf } from './filters.js';
import { resolveDefined, objOrLki } from './defined.js';
import { chars } from './characteristics.js';
import { splitTop } from './util.js';
import { FORMATS } from '@commandery/shared';
import { staticAmount } from './statics.js';
import { isCreatureType } from './creatureTypes.js';

const BOOL_VALUES = new Set<string>();
/** A yes/no Count$ (Kicked, Morbid, ...): `Count$Name` = 1/0 and `Count$Name.A.B` = A if true else B. */
export function registerBoolValue(name: string, pred: (ctx: Ctx, arg: string) => boolean): void {
  BOOL_VALUES.add(name);
  registerValue(name, (ctx, arg) => (pred(ctx, arg) ? 1 : 0));
}
interface Found { fn: ValueFn; arg: string; bool: boolean; extra: string; pred?: never }
/** Lookup `Ns$Key` (key may be dotted: `CardCounters.P1P1`, `Kicked.1.0`): exact, then longest dotted prefix, then wildcard. */
function findValue(ns: string, key: string, spaceArg: string): Found | undefined {
  const exact = getValue(`${ns}$${key}`);
  if (exact) return { fn: exact, arg: spaceArg, bool: false, extra: '' };
  const segs = key.split('.');
  for (let k = segs.length - 1; k >= 1; k--) {
    const name = `${ns}$${segs.slice(0, k).join('.')}`;
    const fn = getValue(name);
    if (!fn) continue;
    const extra = segs.slice(k).join('.');
    if (BOOL_VALUES.has(name)) return { fn, arg: spaceArg, bool: true, extra };
    return { fn, arg: spaceArg ? `${extra} ${spaceArg}` : extra, bool: false, extra };
  }
  const wild = getValue(`${ns}$*`);
  if (wild) return { fn: wild, arg: spaceArg ? `${key} ${spaceArg}` : key, bool: false, extra: '' };
  return undefined;
}
function evalBool(ctx: Ctx, f: Found, spaceArg: string): number | string {
  const truth = Number(f.fn(ctx, spaceArg, '')) > 0;
  const parts = f.extra.split('.');
  if (parts.length < 2) return truth ? 1 : 0;
  return evalValue(ctx, truth ? parts[0] : parts[1]);
}

import type { ValueFn } from './registry.js';
/** X paid: the resolving spell's / activated ability's own X; anything else on a permanent (its triggers, its statics, targets
 *  being chosen for a trigger) reads the X paid to cast it (107.3m). */
function xPaidOf(ctx: Ctx): number {
  const k = ctx.item?.kind;
  if (k === 'spell' || k === 'activated' || ctx.x) return ctx.x ?? 0;
  // "Whenever you cast a spell with {X} ... put X counters" (Zaxara): the X of the spell that triggered it
  if (ctx.event?.type === 'SpellCast' && typeof ctx.event.extra?.x === 'number') return ctx.event.extra.x;
  return ctx.source?.cast?.x ?? 0;
}
export class UnsupportedValue extends Error {
  constructor(public expr: string) {
    super(`unsupported value expression: ${expr}`);
  }
}

export function ctxForSource(g: G, source: GameObject | undefined, svars?: Record<string, string>): Ctx {
  let sv = svars;
  if (!sv && source) {
    try {
      sv = g.face(source).svars;
    } catch {
      sv = {};
    }
  }
  return {
    g, controller: source?.controller ?? g.s.activePlayer, source, sourceName: source ? safeName(g, source) : '',
    svars: sv ?? {}, targets: [], allTargets: {}, x: 0, remembered: source?.remembered ?? [], imprinted: source?.imprinted ?? [], abKey: '', scratch: {}, depth: 0,
  };
}
function safeName(g: G, o: GameObject): string {
  try {
    return g.face(o).name;
  } catch {
    return '?';
  }
}

/** Evaluate an expression to a number (strings only for names/types in some Count$ results). */
export function evalValue(ctx: Ctx, expr: string | number | undefined, depth = 0): number | string {
  if (expr === undefined) return 0;
  if (typeof expr === 'number') return expr;
  let e = expr.trim();
  if (e === '') return 0;
  // "+Spawner>TriggerCount$LifeAmount" (Hurska Sweet-Tooth): a leading plus changes nothing
  if (/^\+[A-Z]/.test(e)) e = e.slice(1);
  if (depth > 12) throw new UnsupportedValue(`${expr} (too deep)`);
  if (/^[+-]?\d+$/.test(e)) return parseInt(e, 10);
  // math suffix chain: "<base>/Plus.1/Times.2"
  const parts = splitTop(e, '/');
  if (parts.length > 1 && !/^Count\$.*\bValid\w* [^/]*$/.test(parts[0]) === false) {
    // fall through; handled below
  }
  let base = parts[0];
  const ops = parts.slice(1);
  // Some Count$ args legitimately contain '/', e.g. "Count$ValidGraveyard Card.YouOwn/Plus.1": only suffixes of the form Name.Arg or bare names are math.
  const mathOps: string[] = [];
  for (const p of ops) {
    if (/^(Plus|Minus|Times|NMinus|DivideEvenlyDown|DivideEvenlyUp|LimitMax|LimitMin|Half(Up|Down)|Third(Up|Down)|Twice|Negative|Thrice|Abs|Mod|Div)(\.|$)/.test(p)) mathOps.push(p);
    else base += '/' + p;
  }
  let v = evalBase(ctx, base, depth);
  if (mathOps.length) {
    let n = typeof v === 'number' ? v : parseInt(String(v), 10) || 0;
    for (const op of mathOps) {
      const [name, arg] = op.split('.');
      const a = arg === undefined ? 0 : /^-?\d+$/.test(arg) ? parseInt(arg, 10) : Number(evalValue(ctx, arg, depth + 1));
      switch (name) {
        case 'Plus': n += a; break;
        case 'Minus': n -= a; break;
        case 'NMinus': n = a - n; break;
        case 'Times': n *= a; break;
        case 'Twice': n *= 2; break;
        case 'Thrice': n *= 3; break;
        case 'HalfUp': n = Math.ceil(n / 2); break;
        case 'HalfDown': n = Math.floor(n / 2); break;
        case 'ThirdUp': n = Math.ceil(n / 3); break;
        case 'ThirdDown': n = Math.floor(n / 3); break;
        case 'DivideEvenlyDown': case 'Div': n = a ? Math.floor(n / a) : 0; break;
        case 'DivideEvenlyUp': n = a ? Math.ceil(n / a) : 0; break;
        case 'LimitMax': n = Math.min(n, a); break;
        case 'LimitMin': n = Math.max(n, a); break;
        case 'Negative': n = -n; break;
        case 'Abs': n = Math.abs(n); break;
        case 'Mod': n = a ? n % a : 0; break;
      }
    }
    v = n;
  }
  e = '';
  return v;
}

export function evalNum(ctx: Ctx, expr: string | number | undefined): number {
  const v = evalValue(ctx, expr);
  if (typeof v === 'number') return v;
  const n = parseInt(String(v), 10);
  return Number.isNaN(n) ? 0 : n;
}

function evalBase(ctx: Ctx, base: string, depth: number): number | string {
  const b = base.trim();
  if (/^[+-]?\d+$/.test(b)) return parseInt(b, 10);
  const dollar = b.indexOf('$');
  if (dollar > 0) {
    const ns = b.slice(0, dollar);
    const rest = b.slice(dollar + 1);
    const sp = rest.indexOf(' ');
    const key = sp < 0 ? rest : rest.slice(0, sp);
    const arg = sp < 0 ? '' : rest.slice(sp + 1).trim();
    const full = `${ns}$${key}`;
    const found = findValue(ns, key, arg);
    if (found) return found.bool ? evalBool(ctx, found, arg) : found.fn(ctx, found.arg, b);
    if (ns === 'Number') return parseInt(rest, 10) || 0;
    if (!ctx.strict) return 0;
    throw new UnsupportedValue(b);
  }
  // signed SVar reference: Pump's "NumAtt$ +X" / "NumDef$ -X"
  if (/^[+-][A-Za-z_]\w*$/.test(b)) {
    const v = evalBase(ctx, b.slice(1), depth + 1);
    const n = typeof v === 'number' ? v : parseInt(String(v), 10) || 0;
    return b[0] === '-' ? -n : n;
  }
  // life lost by the LoseLife earlier in this chain (overrides the script's "Number$0" placeholder)
  if (b === 'AFLifeLost' && ctx.scratch.AFLifeLost !== undefined) return Number(ctx.scratch.AFLifeLost) || 0;
  // SVar reference
  const sv = ctx.svars[b];
  if (sv !== undefined) {
    // SVar X may be "Count$xPaid"
    return evalValue(ctx, sv, depth + 1);
  }
  if (b === 'X' || b === 'xPaid') return xPaidOf(ctx);
  // "cmcEQChosen": the number chosen for the source (ChooseNumber, Effect SetChosenNumber$)
  if (b === 'Chosen' || b === 'ChosenNumber') return ctx.source?.chosen.number ?? 0;
  if (/^[A-Za-z_]\w*$/.test(b) && ctx.item?.paid && b in ctx.item.paid) return Number(ctx.item.paid[b]);
  if (!ctx.strict) return 0;
  throw new UnsupportedValue(b);
}

/** Check whether an expression is evaluable (support analysis). Returns the unsupported key or null. */
export function unsupportedValueKey(expr: string, svars: Record<string, string>, seen = new Set<string>()): string | null {
  const e = expr.trim();
  if (/^[+-]?\d+$/.test(e) || e === 'X' && !svars.X || e === 'xPaid') return null;
  if (/^[+-][A-Za-z_]\w*$/.test(e)) return unsupportedValueKey(e.slice(1), svars, seen);
  const parts = splitTop(e, '/');
  let base = parts[0];
  for (const p of parts.slice(1)) {
    if (/^(Plus|Minus|Times|NMinus|DivideEvenlyDown|DivideEvenlyUp|LimitMax|LimitMin|Half(Up|Down)|Twice|Negative|Thrice|Abs|Mod|Div)(\.|$)/.test(p)) {
      const arg = p.split('.')[1];
      if (arg && !/^-?\d+$/.test(arg) && svars[arg] !== undefined && !seen.has(arg)) {
        seen.add(arg);
        const r = unsupportedValueKey(svars[arg], svars, seen);
        if (r) return r;
      }
    } else base += '/' + p;
  }
  base = base.trim();
  const dollar = base.indexOf('$');
  if (dollar > 0) {
    const ns = base.slice(0, dollar);
    const rest = base.slice(dollar + 1);
    const key = rest.split(' ')[0];
    if (ns === 'Number') return null;
    if (findValue(ns, key, '')) return null;
    return `value:${ns}$${key.split('.')[0]}${key.includes('.') && !/^\d/.test(key.split('.')[1] ?? '') ? '.' + key.split('.')[1] : ''}`;
  }
  if (svars[base] !== undefined) {
    if (seen.has(base)) return null;
    seen.add(base);
    return unsupportedValueKey(svars[base], svars, seen);
  }
  if (/^[+-]?\d+$/.test(base)) return null;
  return `value:${base}`;
}

// ------------------------------------------------------------------------------------------------------------------
// Conditions (statics, triggers, abilities)
// ------------------------------------------------------------------------------------------------------------------
function compare(op: string, l: number, r: number): boolean {
  switch (op) {
    case 'GE': return l >= r;
    case 'LE': return l <= r;
    case 'EQ': return l === r;
    case 'NE': return l !== r;
    case 'GT': return l > r;
    case 'LT': return l < r;
  }
  return false;
}
/** "GE3" / "LEX" -> evaluates RHS as value. */
export function compareStr(ctx: Ctx, lhs: number, spec: string): boolean {
  const m = /^(GE|LE|EQ|NE|GT|LT)(.+)$/.exec(spec.trim());
  if (!m) return false;
  return compare(m[1], lhs, evalNum(ctx, m[2]));
}

/** Evaluate the generic condition params of a script line. prefix '' for statics/triggers, 'Condition' for abilities. */
const COLOR_SYM: Record<string, Color | 'C'> = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G', Colorless: 'C' };
/** All the mana spent, or only what came from one kind of source ("Treasure", "Snow"). */
function manaSpentFrom(item: { total: number; kinds?: Record<string, number> } | undefined, cast: { manaSpent: number; kinds?: Record<string, number> } | undefined, arg?: string): number {
  const kind = (arg ?? '').trim();
  if (!kind) return item?.total ?? cast?.manaSpent ?? 0;
  return (item ? item.kinds : cast?.kinds)?.[kind] ?? 0;
}

/** Mana of one colour spent to cast the spell being resolved, or the permanent it became (colourless = the rest). */
export function manaOfColor(ctx: Ctx, sym: Color | 'C'): number {
  const spell = ctx.item?.manaSpent ? { total: ctx.item.manaSpent.total, byColor: ctx.item.manaSpent.byColor } : ctx.source?.cast ? { total: ctx.source.cast.manaSpent, byColor: ctx.source.cast.byColor } : undefined;
  if (!spell) return 0;
  if (sym === 'C') return spell.total - Object.values(spell.byColor ?? {}).reduce((a, b) => a + (b ?? 0), 0);
  return spell.byColor?.[sym] ?? 0;
}
export const revolted = (g: Ctx['g'], player: PlayerId): boolean => g.s.turnInfo.entered.some((e) => e.from === 'battlefield' && e.controller === player);
/** "ConditionManaSpent$ W U": every listed symbol (with repeats) was spent */
function manaWasSpent(ctx: Ctx, list: string): boolean {
  const need: Record<string, number> = {};
  for (const s of list.trim().split(/\s+/)) need[s] = (need[s] ?? 0) + 1;
  return Object.entries(need).every(([s, n]) => manaOfColor(ctx, s as Color) >= n);
}

const COLOR_LETTER: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
export function conditionOk(ctx: Ctx, p: Record<string, string>, prefix = ''): boolean {
  const g = ctx.g;
  const you = ctx.controller;
  const named = p[prefix ? 'ConditionDefined' : 'Condition'];
  void named;
  if (p.ConditionManaSpent && !manaWasSpent(ctx, p.ConditionManaSpent)) return false;
  if (p.ConditionManaNotSpent && manaWasSpent(ctx, p.ConditionManaNotSpent)) return false;
  if (p.Adamant && !Object.values(COLOR_SYM).some((s) => (p.Adamant === 'Any' ? s !== 'C' : s === COLOR_SYM[p.Adamant]) && manaOfColor(ctx, s) >= 3)) return false;
  // "STATION 6+": the Spacecraft has at least that many charge counters (702.184)
  if (prefix === '' && p.Station !== undefined) {
    const src = ctx.source && g.obj(ctx.source.id);
    if (!src || (src.counters.CHARGE ?? 0) < (parseInt(p.Station, 10) || 0)) return false;
  }
  // "as long as the top card of your library is a creature card" (Mul Daya Channelers, Vampire Nocturnus); the top is the end of the list
  if (prefix === '' && p.TopCardOfLibraryIs !== undefined) {
    const id = g.s.lists[you].library.at(-1);
    const top = id ? g.obj(id) : undefined;
    if (!top || !matchesFilter(filterCtxFor(g, you, ctx.source), p.TopCardOfLibraryIs, top)) return false;
  }
  // "ConditionOptionalPaid$ True/False": was the spell's optional additional cost paid (OptionalCost statics)
  if (prefix !== '' && p.ConditionOptionalPaid !== undefined && optionalPaid(ctx) !== (p.ConditionOptionalPaid === 'True')) return false;
  // "that player: if it's an opponent's turn" (Fevered Visions)
  if (prefix !== '' && p.ConditionOpponentTurn === 'True' && !g.opponents(you).includes(g.s.activePlayer)) return false;
  // "if it's your turn" / "if you cast this spell during your main phase" (Addendum)
  if (prefix !== '' && p.ConditionPlayerTurn !== undefined && (g.s.activePlayer === you) !== (p.ConditionPlayerTurn === 'True')) return false;
  if (prefix !== '' && p.ConditionPhases && !stepMatches(p.ConditionPhases, g.s.step)) return false;
  // "create a token of the chosen color" (Sarpadian Empires)
  if (prefix !== '' && p.ConditionChosenColor && (ctx.source ?? ctx.sourceLki?.obj)?.chosen.color !== COLOR_LETTER[p.ConditionChosenColor.toLowerCase()]) return false;
  // "unless either one is a color the other isn't" (Dead Ringers)
  if (prefix !== '' && p.ConditionNoDifferentColors) {
    const sets = resolveDefined(ctx, p.ConditionNoDifferentColors).objects.map((o) => [...chars(g, o).colors].sort().join(''));
    if (new Set(sets).size > 1) return false;
  }
  // "if this ability has been activated four or more times this turn" (Dragon Whelp)
  if (prefix !== '' && p.ConditionActivationLimit && ctx.item && !compareStr(ctx, g.s.abilityUses[resolvedKey(g.s.turn, ctx.item.sourceId, ctx.item.trigger?.raw || ctx.item.ability.raw)] ?? 0, p.ConditionActivationLimit)) return false;
  const cond = p.Condition;
  if (cond) {
    switch (cond) {
      case 'Evolve': break; // sizes are compared when it triggers (events.ts)
      case 'PlayerTurn': if (g.s.activePlayer !== you) return false; break;
      case 'NotPlayerTurn': if (g.s.activePlayer === you) return false; break;
      case 'Threshold': if (g.s.lists[you].graveyard.length < 7) return false; break;
      case 'Hellbent': if (g.s.lists[you].hand.length > 0) return false; break;
      case 'FatefulHour': if (g.player(you).life > 5) return false; break;
      case 'Metalcraft': if (g.battlefieldOf(you).filter((o) => chars(g, o).types.includes('artifact')).length < 3) return false; break;
      case 'Delirium': {
        const ts = new Set<string>();
        for (const id of g.s.lists[you].graveyard) { const o = g.obj(id); if (o) for (const t of chars(g, o).types) ts.add(t); }
        if (ts.size < 4) return false;
        break;
      }
      case 'Revolt': if (!revolted(g, you)) return false; break;
      case 'Ferocious': if (!g.battlefieldOf(you).some((o) => !o.phasedOut && chars(g, o).types.includes('creature') && (chars(g, o).power ?? 0) >= 4)) return false; break;
      case 'Surge': if ((ctx.item?.alt ?? ctx.source?.cast?.alt) !== 'surge') return false; break;
      case 'ExtraTurn': if (g.s.extraTurnNow !== g.s.turn) return false; break;
      case 'Kicked': if (!(ctx.item?.kicked || ctx.source?.cast?.kicked)) return false; break;
      case 'OptionalCost': if (p.ConditionOptionalPaid === undefined && !optionalPaid(ctx)) return false; break;
      case 'Bargain': if (!bargained(ctx)) return false; break;
      case 'True': break;
      case 'Monarch': if (g.s.monarch !== you) return false; break;
      case 'Foretold': if ((ctx.item?.alt ?? ctx.source?.cast?.alt) !== 'foretell') return false; break;
      case 'Blessing': if (!g.player(you).cityBlessing) return false; break;
      case 'EnduringStory': if (!g.player(you).enduringStory) return false; break;
      case 'MaxSpeed': if ((g.player(you).speed ?? 0) < 4) return false; break;
      case 'Night': if (g.s.dayNight !== 'night') return false; break;
      case 'Day': if (g.s.dayNight !== 'day') return false; break;
      case 'Solved': if (!ctx.source?.special?.solved) return false; break;
      default: return false; // unknown condition -> not satisfied (support analysis reports it)
    }
  }
  // "If you have less life than an opponent" (ConditionLifeTotal$ You | ConditionLifeAmount$ LTX)
  if (prefix !== '' && p.ConditionLifeTotal && p.ConditionLifeAmount) {
    const who = p.ConditionLifeTotal === 'You' ? [you] : resolveDefined(ctx, p.ConditionLifeTotal).players;
    if (!who.length || !who.every((pl) => compareStr(ctx, g.player(pl).life, p.ConditionLifeAmount))) return false;
  }
  // "ConditionPlayerDefined$ Remembered | ConditionPlayerContains$ You": was it you (e.g. the voter / chooser)
  if (prefix !== '' && p.ConditionPlayerDefined && p.ConditionPlayerContains) {
    const have = resolveDefined(ctx, p.ConditionPlayerDefined).players;
    const want = p.ConditionPlayerContains === 'You' ? [you] : resolveDefined(ctx, p.ConditionPlayerContains).players;
    if (!want.some((pl) => have.includes(pl))) return false;
  }
  const chk = p[prefix + 'CheckSVar'] ?? p[prefix === '' ? 'CheckSVar' : 'ConditionCheckSVar'];
  const cmp = p[prefix + 'SVarCompare'] ?? p[prefix === '' ? 'SVarCompare' : 'ConditionSVarCompare'];
  // CheckSVar$ with no SVarCompare$ means "GE1" (Forge's default): "Activate only if you created a token this turn"
  if (chk) {
    // with the implied GE1, a value the engine can't compute yet keeps the old lenient behaviour instead of crashing
    let v: number | undefined;
    try { v = evalNum(ctx, chk); } catch (e) { if (cmp || !(e instanceof UnsupportedValue)) throw e; }
    // "if X is 1 or if X is 4 or more" (Multiple Choice): OrOtherConditionSVarCompare$ is a second way to pass
    const or = p['OrOther' + prefix + 'SVarCompare'] ?? (prefix === '' ? undefined : p.OrOtherConditionSVarCompare);
    if (v !== undefined && !compareStr(ctx, v, cmp ?? 'GE1') && !(or && compareStr(ctx, v, or))) return false;
  }
  // a second check (Blood Baron: "as long as you have 30 or more life and an opponent has 10 or less": CheckSecondSVar$)
  if (prefix === '' && p.CheckSecondSVar && !compareStr(ctx, evalNum(ctx, p.CheckSecondSVar), p.SecondSVarCompare ?? 'GE1')) return false;
  if (prefix === '' && p.CheckThirdSVar && !compareStr(ctx, evalNum(ctx, p.CheckThirdSVar), p.ThirdSVarCompare ?? 'GE1')) return false;
  // "ConditionNotPresent$ Card.Self+escaped" (Uro): the same check, wanting none
  if (prefix !== '' && p.ConditionNotPresent && !p.ConditionPresent) {
    if (!conditionOk(ctx, { ...p, ConditionNotPresent: '', ConditionPresent: p.ConditionNotPresent, ConditionCompare: 'EQ0' }, prefix)) return false;
  }
  // a second "is present" check on the same line ("the target has flying and CARDNAME doesn't": ConditionPresent2$)
  const second = p[prefix === '' ? 'IsPresent2' : 'ConditionPresent2'];
  if (second && !conditionOk(ctx, { ConditionPresent: second, ConditionCompare: p[prefix === '' ? 'PresentCompare2' : 'ConditionCompare2'] ?? 'GE1' }, 'Condition')) return false;
  const pres = p[prefix === '' ? 'IsPresent' : 'ConditionPresent'];
  if (pres) {
    const zone = (p[prefix === '' ? 'PresentZone' : 'ConditionZone'] ?? 'Battlefield').toLowerCase();
    const pc = p[prefix === '' ? 'PresentCompare' : 'ConditionCompare'] ?? 'GE1';
    const pp = p[prefix === '' ? 'PresentPlayer' : 'ConditionPlayer'];
    const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
    fc.remembered = ctx.remembered;
    // "another card sharing a name with the imprinted one" (Hint of Insanity)
    fc.imprinted = ctx.imprinted;
    // "Creature.targetedBy+withHaste" (Super-Adaptoid): the check looks at what the ability targeted
    fc.targets = ctx.targets;
    fc.allTargets = ctx.allTargets;
    let cands: GameObject[];
    // "ConditionDefined$ Self | ConditionPresent$ Creature.powerGE7": the filter is applied to the defined objects only (not to every
    // permanent in the zone). Ignoring it made "if NICKNAME has power 7 or greater" true whenever anything had power 7.
    const defd = prefix === '' ? undefined : p['ConditionDefined'];
    if (defd !== undefined) cands = resolveDefined(ctx, defd).objects;
    else if (zone === 'battlefield') cands = g.inZone('battlefield');
    else if (zone === 'stack') {
      cands = g.s.stack.filter((i) => i.kind === 'spell').map((i) => g.s.objects[i.id]).filter(Boolean);
      // the resolving spell itself is already off the stack list but still in the stack zone ("ConditionPresent$ Card.Self+kicked")
      const me = ctx.source && g.s.objects[ctx.source.id];
      if (me && me.zone === 'stack' && !cands.includes(me)) cands.push(me);
    }
    else cands = g.inZone(zone as GameObject['zone']);
    let n = cands.filter((o) => matchesFilter(fc, pres, o)).length;
    if (pp === 'You') n = cands.filter((o) => o.controller === you && matchesFilter(fc, pres, o)).length;
    if (!compareStr(ctx, n, pc)) return false;
  }
  return true;
}

// ------------------------------------------------------------------------------------------------------------------
// Core value registrations
// ------------------------------------------------------------------------------------------------------------------
function highestOverPlayers(ctx: Ctx, arg: string, zones: GameObject['zone'][]): number {
  const g = ctx.g;
  let best = 0;
  for (const pl of g.alivePlayers()) {
    const fc = filterCtxFor(g, pl.id, ctx.source, ctx.svars); fc.event = ctx.event;
    fc.remembered = ctx.remembered;
    fc.targets = ctx.targets;
    fc.event = ctx.event;
    const n = zones.flatMap((z) => g.inZone(z, pl.id)).filter((o) => matchesFilter(fc, arg, o)).length;
    best = Math.max(best, n);
  }
  return best;
}

function countZone(zone: GameObject['zone'] | 'any' | GameObject['zone'][]): (ctx: Ctx, arg: string) => number {
  return (ctx, arg) => {
    const g = ctx.g;
    const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
    fc.remembered = ctx.remembered;
    fc.targets = ctx.targets;
    fc.imprinted = ctx.imprinted;
    fc.event = ctx.event;
    // "Count$Valid Creature.YouCtrl$GreatestCardPower": an aggregate over the matching objects
    const dl = arg.lastIndexOf('$');
    const agg = dl > 0 && /^[A-Za-z]+(\.[A-Za-z0-9_]+)?$/.test(arg.slice(dl + 1)) ? arg.slice(dl + 1) : '';
    const filt = agg ? arg.slice(0, dl) : arg;
    const spec = filt.split(' ')[0] === '' ? 'Card' : filt;
    const cands = zone === 'any' ? (['battlefield', 'graveyard', 'hand', 'exile', 'library', 'command', 'stack'] as const).flatMap((z) => g.inZone(z)) : Array.isArray(zone) ? zone.flatMap((z) => g.inZone(z)) : g.inZone(zone);
    const hits = cands.filter((o) => matchesFilter(fc, spec, o));
    if (!agg) return hits.length;
    const cs = hits.map((o) => chars(g, o));
    const max = (xs: number[]) => (xs.length ? Math.max(...xs) : 0);
    switch (agg) {
      case 'GreatestCardPower': return max(cs.map((c) => c.power ?? 0));
      case 'GreatestCardToughness': return max(cs.map((c) => c.toughness ?? 0));
      case 'GreatestCardManaCost': return max(cs.map((c) => c.cmc));
      case 'LeastCardPower': return cs.length ? Math.min(...cs.map((c) => c.power ?? 0)) : 0;
      case 'CardPower': return cs.reduce((a, c) => a + (c.power ?? 0), 0);
      case 'CardToughness': return cs.reduce((a, c) => a + (c.toughness ?? 0), 0);
      case 'CardManaCost': return cs.reduce((a, c) => a + c.cmc, 0);
      case 'DifferentCardNames': return new Set(cs.map((c) => c.name)).size;
      // "each different color pair among permanents you control that are exactly two colors" (Niv-Mizzet, Guildpact)
      case 'DifferentColorPair': return new Set(cs.filter((c) => c.colors.length === 2).map((c) => [...c.colors].sort().join(''))).size;
      case 'DifferentCardPower': return new Set(cs.map((c) => c.power ?? 0)).size;
      case 'DifferentCardManaCost': return new Set(cs.map((c) => c.cmc)).size;
      case 'Colors': return new Set(cs.flatMap((c) => c.colors)).size;
      case 'CardTypes': return new Set(cs.flatMap((c) => c.types)).size;
      case 'CardTypesPermanent': return new Set(cs.flatMap((c) => c.types).filter((t) => ['artifact', 'creature', 'enchantment', 'land', 'planeswalker', 'battle'].includes(t))).size;
      case 'CreatureType': return new Set(cs.flatMap((c) => c.subtypes)).size;
      case 'PlaneswalkerType': return new Set(cs.filter((c) => c.types.includes('planeswalker')).flatMap((c) => c.subtypes)).size;
      default:
        if (agg === 'CardCounters.ALL') return hits.reduce((a, o) => a + Object.values(o.counters).reduce((x, y) => x + y, 0), 0);
        if (agg.startsWith('CardCounters.')) { const t = counterKey(agg.slice(13)); return hits.reduce((a, o) => a + (o.counters[t] ?? 0), 0); }
        if (!ctx.strict) return 0;
        throw new UnsupportedValue(`Count$Valid ...$${agg}`);
    }
  };
}

function targetObj(ctx: Ctx): GameObject | undefined {
  const t = ctx.targets.find((x) => x.kind === 'object');
  return t && t.kind === 'object' ? objOrLki(ctx, t.id) : undefined;
}
function chInfo(ctx: Ctx, o: GameObject | undefined, what: string): number {
  if (!o) return 0;
  const lki = ctx.g.s.lki[o.id];
  const c = lki ? lki.chars : charsOf(filterCtxFor(ctx.g, ctx.controller, ctx.source), o);
  switch (what) {
    case 'Power': return c.power ?? 0;
    case 'Toughness': return c.toughness ?? 0;
    case 'ManaCost': return c.cmc;
    case 'Colors': return c.colors.length;
  }
  return 0;
}

export function registerCoreValues(): void {
  const rv = registerValue;
  // "PlayerCountPlayers$HighestValidGraveyard,Library,Exile Card.IsRemembered+YouOwn" (Windfall): the greatest count over the players, "You" being each player in turn
  rv('PlayerCountPlayers$HighestValidGraveyard,Library,Exile', (ctx, arg) => highestOverPlayers(ctx, arg, ['graveyard', 'library', 'exile']));
  rv('PlayerCountPlayers$HighestValidGraveyard,Library', (ctx, arg) => highestOverPlayers(ctx, arg, ['graveyard', 'library']));
  // damage tallies (Drain Life, Corrupt, Impact Resonance): per-source totals dealt this turn
  rv('Count$TotalDamageDoneByThisTurn', (ctx) => (ctx.source ? ctx.g.s.turnInfo.tally?.[`dmgby:${ctx.source.id}`] ?? 0 : 0));
  rv('Count$SingleMaxDamageThisTurn', (ctx) => Math.max(0, ...Object.entries(ctx.g.s.turnInfo.tally ?? {}).filter(([k]) => k.startsWith('dmgby:')).map(([, v]) => v)));
  rv('CardTriggeredTarget$ExcessDamageReceivedThisTurn', (ctx) => { const t = ctx.event?.target; return t?.kind === 'object' ? ctx.g.s.turnInfo.tally?.[`excessamt:${t.id}`] ?? 0 : 0; });
  rv('TargetedPlayer$DamageThisTurn', (ctx) => { const t = ctx.targets.find((x) => x.kind === 'player'); return t ? ctx.g.s.turnInfo.damageDealtToPlayers[t.id as never] ?? 0 : 0; });
  rv('Count$Valid', countZone('battlefield'));
  rv('Count$ValidBattlefield', countZone('battlefield'));
  // as countZone('battlefield'): the engine resolves these while the objects are still there
  rv('Count$LastStateBattlefieldWithFallback', countZone('battlefield'));
  rv('Count$TopOfLibraryCMC', (ctx) => { const lib = ctx.g.s.lists[ctx.controller].library; const o = lib.length ? ctx.g.s.objects[lib[lib.length - 1]] : undefined; return o ? chars(ctx.g, o).cmc : 0; });
  rv('Count$EnchantedControllerCreatures', (ctx) => { const host = ctx.source?.attachedTo ? ctx.g.s.objects[ctx.source.attachedTo] : undefined; return host ? ctx.g.battlefieldOf(host.controller).filter((o) => chars(ctx.g, o).types.includes('creature')).length : 0; });
  // chroma: mana symbols of that color among mana costs of permanents you control
  rv('Count$Chroma', (ctx, arg) => { const col = ({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' } as Record<string, string>)[(arg ?? '').replace(/^\./, '').toLowerCase()]; return col ? ctx.g.battlefieldOf(ctx.controller).reduce((n, o) => n + [...(chars(ctx.g, o).manaCost ?? '').matchAll(/\{([^}]+)\}/g)].filter((m) => m[1].includes(col)).length, 0) : 0; });
  registerBoolValue('Count$Landfall', (ctx) => ctx.g.s.turnInfo.entered.some((e) => e.to === 'battlefield' && e.controller === ctx.controller && e.types.includes('land')));
  rv('Count$ValidGraveyard', countZone('graveyard'));
  rv('Count$ValidBattlefield,Command', countZone(['battlefield', 'command']));
  rv('Count$ValidCommand', countZone('command'));
  rv('Count$ValidHand,Graveyard', countZone(['hand', 'graveyard']));
  rv('Count$ValidGraveyard,Hand,Library', countZone(['graveyard', 'hand', 'library']));
  rv('Count$ValidGraveyard,Library,Hand', countZone(['graveyard', 'library', 'hand']));
  rv('Count$ValidBattlefield,Hand', countZone(['battlefield', 'hand']));
  rv('Count$ValidBattlefield,Graveyard', countZone(['battlefield', 'graveyard']));
  rv('Count$ValidGraveyard,Battlefield', countZone(['battlefield', 'graveyard']));
  rv('Count$ValidGraveyard,Exile', countZone(['graveyard', 'exile']));
  rv('Count$ValidExile,Graveyard', countZone(['exile', 'graveyard']));
  // "Count$LeftGraveyardThisTurn Card.YouOwn": cards that left a graveyard this turn (matched as they were)
  rv('Count$LeftGraveyardThisTurn', (ctx, arg) => {
    const fc = filterCtxFor(ctx.g, ctx.controller, ctx.source, ctx.svars); fc.event = ctx.event;
    const spec = arg.trim() || 'Card';
    return ctx.g.s.turnInfo.entered.filter((e) => e.from === 'graveyard').filter((e) => {
      const o = ctx.g.s.lki[e.oldId ?? '']?.obj ?? ctx.g.s.objects[e.id];
      return !!o && matchesFilter(fc, spec, { ...o, zone: 'graveyard' });
    }).length;
  });
  rv('Count$LeftBattlefieldThisTurn', (ctx, arg) => {
    const fc = filterCtxFor(ctx.g, ctx.controller, ctx.source, ctx.svars); fc.event = ctx.event;
    const spec = arg.trim() || 'Card';
    return ctx.g.s.turnInfo.entered.filter((e) => e.from === 'battlefield').filter((e) => {
      const o = ctx.g.s.lki[e.oldId ?? '']?.obj ?? ctx.g.s.objects[e.id];
      return !!o && matchesFilter(fc, spec, { ...o, zone: 'battlefield' });
    }).length;
  });
  rv('Count$ValidHand', countZone('hand'));
  rv('Count$ValidLibrary', countZone('library'));
  rv('Count$ValidExile', countZone('exile'));
  rv('Count$ValidAll', countZone('any'));
  rv('Count$ValidStack', countZone('stack'));
  // a permanent's triggered ability ("When this enters, draw X cards") reads the X paid to cast it (107.3m)
  rv('Count$xPaid', (ctx) => xPaidOf(ctx));
  // dungeons (309.7) and the initiative (725)
  rv('DungeonsCompleted$Amount', (ctx) => (ctx.g.player(ctx.controller).dungeonsCompleted ?? []).length);
  rv('DungeonsCompleted$DifferentCardNames', (ctx) => new Set(ctx.g.player(ctx.controller).dungeonsCompleted ?? []).size);
  registerBoolValue('Count$Initiative', (ctx) => ctx.g.s.initiative === ctx.controller);
  registerBoolValue('Count$Blessing', (ctx) => !!ctx.g.player(ctx.controller).cityBlessing);
  registerBoolValue('Count$Night', (ctx) => ctx.g.s.dayNight === 'night');
  // Urza's Mine / Power-Plant / Tower: "if you control an Urza's Power-Plant and an Urza's Tower" (the other two Urza lands)
  registerBoolValue('Count$UrzaLands', (ctx) => {
    const g = ctx.g, me = ctx.source;
    const URZA = ['Mine', 'Power-Plant', 'Tower'];
    const names = new Set(g.inZone('battlefield').filter((o) => o.controller === ctx.controller).flatMap((o) => { const st = chars(g, o).subtypes ?? []; return st.includes("Urza's") ? st.filter((t) => URZA.includes(t)) : []; }));
    const mine = me ? (chars(g, me).subtypes ?? []).filter((t) => URZA.includes(t)) : [];
    return URZA.filter((t) => !mine.includes(t)).every((t) => names.has(t));
  });
  registerBoolValue('Count$Day', (ctx) => ctx.g.s.dayNight === 'day');
  // Storm: spells cast before the triggering one this turn
  rv('Count$PermanentsToGraveyardThisTurn', (ctx) => ctx.g.s.turnInfo.tally?.bf2gy ?? 0);
  rv('Count$KWStormBefore', (ctx) => Number((ctx.event?.extra as { stormBefore?: number } | undefined)?.stormBefore ?? 0));
  rv('Count$YourLifeTotal', (ctx) => ctx.g.player(ctx.controller).life);
  rv('Count$OppGreatestLifeTotal', (ctx) => Math.max(0, ...ctx.g.opponents(ctx.controller).map((p) => ctx.g.player(p).life)));
  // the Ring (701.54): how many times the Ring has tempted you
  rv('Count$RingTemptedYou', (ctx) => ctx.g.player(ctx.controller).ringTempted ?? 0);
  rv('Count$NumRingTempted', (ctx) => ctx.g.player(ctx.controller).ringTempted ?? 0);
  // "if this is the second time this ability has resolved this turn" (stack.ts counts resolutions per source + ability)
  rv('Count$ResolvedThisTurn', (ctx) => { const it = ctx.item; if (!it) return 0; return ctx.g.s.abilityUses[resolvedKey(ctx.g.s.turn, it.sourceId, it.trigger?.raw || it.ability.raw)] ?? 0; });
  rv('Count$OppLifeTotal', (ctx) => Math.max(0, ...ctx.g.opponents(ctx.controller).map((p) => ctx.g.player(p).life)));
  rv('Count$YourStartingLife', (ctx) => FORMATS[ctx.g.s.format].startingLife);
  rv('Count$CardsInYourHand', (ctx) => ctx.g.s.lists[ctx.controller].hand.length);
  rv('Count$CardsInYourLibrary', (ctx) => ctx.g.s.lists[ctx.controller].library.length);
  rv('Count$CardsInYourYard', (ctx) => ctx.g.s.lists[ctx.controller].graveyard.length);
  rv('Count$CardPower', (ctx) => chInfo(ctx, ctx.source ?? ctx.sourceLki?.obj, 'Power'));
  rv('Count$CardToughness', (ctx) => chInfo(ctx, ctx.source ?? ctx.sourceLki?.obj, 'Toughness'));
  rv('Count$CardManaCost', (ctx) => chInfo(ctx, ctx.source ?? ctx.sourceLki?.obj, 'ManaCost'));
  rv('Count$CardCounters', (ctx, arg) => {
    const o = ctx.source ?? ctx.sourceLki?.obj;
    if (!o) return 0;
    const t = counterKey(arg);
    if (t === 'ALL') return Object.values(o.counters).reduce((a, b) => a + b, 0);
    return o.counters[t] ?? 0;
  });
  for (const c of ['Threshold', 'Delirium', 'Hellbent', 'Metalcraft']) registerBoolValue('Count$' + c, (ctx) => conditionOk(ctx, { Condition: c }));
  // how the spell was cast (Baleful Mastery: AltCostPaid; Avacyn's Judgment: Count$Madness.X.2; Adipose Offspring: Count$Emerged.T.1)
  const castAlt = (ctx: Ctx): string | undefined => ctx.item?.alt ?? ctx.source?.cast?.alt;
  registerBoolValue('Count$AltCost', (ctx) => { const a = castAlt(ctx); return !!a && a !== 'cast' && a !== 'mayplay' && a !== 'free'; });
  registerValue('AltCostPaid', (ctx) => { const a = castAlt(ctx); return a && a !== 'cast' && a !== 'mayplay' && a !== 'free' ? 1 : 0; });
  registerBoolValue('Count$Foretold', (ctx) => castAlt(ctx) === 'foretell');
  registerBoolValue('Count$Freerunning', (ctx) => castAlt(ctx) === 'freerunning');
  registerBoolValue('Count$Bargain', (ctx) => bargained(ctx));
  rv('Count$LastStateGraveyardWithFallback', countZone('graveyard'));
  registerBoolValue('Count$Madness', (ctx) => castAlt(ctx) === 'madness');
  registerBoolValue('Count$Emerged', (ctx) => castAlt(ctx) === 'emerge');
  registerValue('Emerged$CardToughness', (ctx) => Number(ctx.item?.paid?.emergedToughness ?? ctx.source?.cast?.paid?.emergedToughness ?? 0));
  registerBoolValue('Count$Kicked', (ctx) => ((ctx.item?.kicked || ctx.source?.cast?.kicked || 0) > 0));
  registerBoolValue('Count$OptionalGenericCostPaid', (ctx) => optionalPaid(ctx));
  registerBoolValue('CastSA>Count$OptionalGenericCostPaid', (ctx) => optionalPaid(ctx));
  registerBoolValue('Count$Bargained', (ctx) => bargained(ctx));
  registerBoolValue('Count$Teamwork', (ctx) => { const pd = ctx.item?.paid ?? ctx.source?.cast?.paid; return !!pd?.teamwork; });
  // Void (EOE): a nonland permanent left the battlefield this turn, or a spell was warped this turn
  registerBoolValue('Count$Void', (ctx) => {
    const ti = ctx.g.s.turnInfo;
    if (ti.entered.some((e) => e.from === 'battlefield' && !e.types.includes('land'))) return true;
    return Object.values(ti.cast).flat().some((c) => { const o = ctx.g.s.objects[c.id] ?? ctx.g.s.lki[c.id]?.obj; return o?.cast?.alt === 'warp'; });
  });
  // a permanent's own "enters" trigger is a new item (kicked 0): the permanent remembers how it was cast
  rv('Count$TimesKicked', (ctx) => ctx.item?.kicked || ctx.source?.cast?.kicked || 0);
  rv('Count$ChosenNumber', (ctx) => ctx.source?.chosen.number ?? 0);
  rv('Count$RememberedSize', (ctx) => ctx.remembered.length);
  rv('Count$TriggerRememberAmount', (ctx) => Number(ctx.svars.__TriggerRememberAmount) || 0);
  registerBoolValue('Count$Escaped', (ctx) => ctx.source?.cast?.alt === 'escape');
  for (const [k, z] of [['Graveyard', 'graveyard'], ['Exile', 'exile'], ['YourHand', 'hand'], ['YourHandByYou', 'hand'], ['YourLibrary', 'library']] as const) {
    registerBoolValue(`Count$wasCastFrom${k}`, (ctx) => ctx.source?.cast?.from === z && !(ctx.source.cast as { alt?: string }).alt?.startsWith('copy'));
  }
  registerBoolValue('Count$AllFourBend', (ctx) => allFourBent(ctx.g, ctx.controller));
  registerBoolValue('Count$IfCastInOwnMainPhase', (ctx) => !!ctx.item?.castInOwnMain);
  rv('Count$RememberedNumber', (ctx) => Number(ctx.scratch.rememberedNumber) || 0);
  rv('Count$MaxOppDamageThisTurn', (ctx) => Math.max(0, ...ctx.g.opponents(ctx.controller).map((p) => ctx.g.s.turnInfo.damageDealtToPlayers[p] ?? 0)));
  rv('Count$DamageAmount', (ctx) => ctx.event?.amount ?? 0);
  rv('Count$LifeYouGainedThisTurn', (ctx) => ctx.g.player(ctx.controller).lifeGained);
  rv('Count$LifeYouLostThisTurn', (ctx) => ctx.g.player(ctx.controller).lifeLost);
  rv('Count$LifeGained', (ctx) => ctx.g.player(ctx.controller).lifeGained);
  rv('Count$YouDrewThisTurn', (ctx) => ctx.g.player(ctx.controller).cardsDrawn);
  rv('Count$LifeOppsLostThisTurn', (ctx) => Math.max(0, ...ctx.g.opponents(ctx.controller).map((p) => ctx.g.player(p).lifeLost)));
  registerBoolValue('Count$Monarch', (ctx) => (ctx.g.s.monarch === ctx.controller));
  registerBoolValue('Count$Morbid', (ctx) => (ctx.g.s.turnInfo.diedCreatures.length > 0));
  rv('Count$AttackersDeclared', (ctx) => Math.max(ctx.g.s.combat?.attackers.length ?? 0, ctx.g.s.activePlayer === ctx.controller ? ctx.g.s.turnInfo.attacked.length : 0));
  rv('Count$CastTotalManaSpent', (ctx, arg) => manaSpentFrom(ctx.item?.manaSpent, ctx.source?.cast, arg));
  rv('Count$TotalManaSpent', (ctx, arg) => manaSpentFrom(ctx.item?.manaSpent, ctx.source?.cast, arg));
  rv('Count$Converge', (ctx) => ctx.source?.cast?.colorsSpent.length ?? 0);
  for (const [word, sym] of Object.entries(COLOR_SYM)) {
    registerBoolValue(`Count$Adamant.${word}`, (ctx) => manaOfColor(ctx, sym) >= 3);
    for (let n = 1; n <= 7; n++) registerBoolValue(`CastSA>Count$Adamant_${n}.${word}`, (ctx) => manaOfColor(ctx, sym) >= n);
    for (let n = 1; n <= 7; n++) registerBoolValue(`Count$Adamant_${n}.${word}`, (ctx) => manaOfColor(ctx, sym) >= n);
  }
  registerBoolValue('Count$Adamant.Any', (ctx) => Object.values(COLOR_SYM).some((s) => s !== 'C' && manaOfColor(ctx, s) >= 3));
  for (const sym of Object.values(COLOR_SYM)) rv(`Count$EachSpentToCast.${sym}`, (ctx) => manaOfColor(ctx, sym));
  const targetPlayer = (ctx: Ctx) => { const t = ctx.targets.find((x) => x.kind === 'player'); return t ? ctx.g.player(t.id as PlayerId) : undefined; };
  rv('TargetedPlayer$CardsDrawn', (ctx) => targetPlayer(ctx)?.cardsDrawn ?? 0);
  rv('TargetedPlayer$CardsDiscardedThisTurn', (ctx) => { const p = targetPlayer(ctx); return p ? ctx.g.s.turnInfo.entered.filter((e) => e.cause === 'discard' && e.owner === p.id).length : 0; });
  rv('TargetedPlayer$DomainPlayer', (ctx) => { const p = targetPlayer(ctx); if (!p) return 0; const basics = new Set<string>(); for (const o of ctx.g.battlefieldOf(p.id)) for (const st of chars(ctx.g, o).subtypes) if (['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(st)) basics.add(st); return basics.size; });
  rv('ExiledCards$Amount', (ctx) => resolveDefined(ctx, 'Exiled').objects.length);
  rv('Count$ChosenSize', (ctx) => resolveDefined(ctx, 'ChosenCard').objects.length);
  registerBoolValue('Count$Revolt', (ctx) => revolted(ctx.g, ctx.controller));
  registerBoolValue('Count$FatefulHour', (ctx) => ctx.g.player(ctx.controller).life <= 5);
  rv('TargetedPlayer$TotalCommanderCastFromCommandZone', (ctx) => { const t = ctx.targets.find((x) => x.kind === 'player'); return t ? Object.values(ctx.g.player(t.id as never).cmdrCasts).reduce((a, b) => a + b, 0) : 0; });
  rv('Count$TotalCommanderCastFromCommandZone', (ctx) => Object.values(ctx.g.player(ctx.controller).cmdrCasts).reduce((a, b) => a + b, 0));
  rv('Count$CommanderCastFromCommandZone', (ctx) => Object.values(ctx.g.player(ctx.controller).cmdrCasts).reduce((a, b) => a + b, 0));
  rv('Count$YourCountersEnergy', (ctx) => ctx.g.player(ctx.controller).counters['ENERGY'] ?? 0);
  rv('Count$YourCountersExperience', (ctx) => ctx.g.player(ctx.controller).counters['EXPERIENCE'] ?? 0);
  rv('Count$Domain', (ctx) => {
    const cols = new Set<string>();
    for (const o of ctx.g.battlefieldOf(ctx.controller)) for (const st of chars(ctx.g, o).subtypes) if (['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(st)) cols.add(st);
    return cols.size;
  });
  rv('Count$Devotion', (ctx, arg) => {
    const colorWord = arg.split(' ')[0].toLowerCase();
    const map: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
    const col = map[colorWord];
    let n = 0;
    for (const o of ctx.g.battlefieldOf(ctx.controller)) {
      const mc = chars(ctx.g, o).manaCost ?? '';
      if (col) n += (mc.match(new RegExp(`\\{[^}]*${col}[^}]*\\}`, 'g')) ?? []).length;
    }
    return n + (col ? staticAmount(ctx.g, 'Devotion', ctx.controller) : 0);
  });
  // devotion to two colors (Athreos, Purphoros' Emissary-style gods): a hybrid symbol of both counts once
  rv('Count$DevotionDual', (ctx, arg) => {
    const map: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
    const cols = arg.split(/[.\s]/).map((w) => map[w.toLowerCase()]).filter(Boolean);
    if (!cols.length) return 0;
    const re = new RegExp(`\\{[^}]*[${cols.join('')}][^}]*\\}`, 'g');
    let n = 0;
    for (const o of ctx.g.battlefieldOf(ctx.controller)) n += ((chars(ctx.g, o).manaCost ?? '').match(re) ?? []).length;
    return n + staticAmount(ctx.g, 'Devotion', ctx.controller);
  });
  // turns you've begun this game, counting this one (Black Tulip, Jace Reawakened)
  rv('Count$YourTurns', (ctx) => ctx.g.s.turnsTaken?.[ctx.controller] ?? 0);
  // "if you weren't the starting player" (Desert Cenote): X.<then>.<else>
  rv('Count$StartingPlayer', (ctx, arg) => { const m = /^\.?(\d+)\.(\d+)/.exec(arg ?? ''); const yes = ctx.g.s.startingPlayer === ctx.controller; return m ? Number(yes ? m[1] : m[2]) : yes ? 1 : 0; });
  // "Count$ThisTurnCast_<Type>[.<props>]": spells you cast this turn of that type; extra props (nonLegendary, nonCreature, White...)
  // are checked against the spell's object or its last-known information
  for (const T of ['Card', 'Instant', 'Sorcery', 'Creature', 'Artifact', 'Enchantment', 'Planeswalker', 'Battle']) {
    rv(`Count$ThisTurnCast_${T}`, (ctx, arg) => {
      // "... ControlledBy Player.Active / TriggeredPlayer": the casts of that player, not of this card's controller
      const by = /ControlledBy (Player\.Active|TriggeredPlayer|TriggeredActivator)/.exec(arg ?? '');
      const who = !by ? ctx.controller : by[1] === 'Player.Active' ? ctx.g.s.activePlayer : ctx.event?.player ?? ctx.controller;
      const list = (ctx.g.s.turnInfo.cast[who] ?? []).filter((c) => T === 'Card' || c.types.includes(T.toLowerCase()));
      // "$CardTypes": how many card types those spells had between them (April O'Neil)
      const types = /\$CardTypes$/.test(arg ?? '');
      const count = (cs: typeof list) => (types ? new Set(cs.flatMap((c) => c.types)).size : cs.length);
      const props = (arg ?? '').replace(/\$CardTypes$/, '').replace(/\+?ControlledBy [A-Za-z.]+/, '').split(' ')[0].split('+').filter((x) => x && x !== 'YouCtrl');
      if (!props.length) return count(list);
      const fc = filterCtxFor(ctx.g, ctx.controller, ctx.source, ctx.svars); fc.event = ctx.event;
      return count(list.filter((c) => { const o = objOrLki(ctx, c.id); if (!o) return true; try { return matchesFilter(fc, `Card.${props.join('+')}`, o); } catch { return true; } }));
    });
  }
  rv('Count$ThisTurnEntered_Battlefield_Creature', (ctx) => ctx.g.s.turnInfo.entered.filter((e) => e.to === 'battlefield' && e.types.includes('creature')).length);
  rv('Count$ThisTurnEntered_Graveyard_from_Battlefield_Creature', (ctx) => ctx.g.s.turnInfo.entered.filter((e) => e.to === 'graveyard' && e.from === 'battlefield' && e.types.includes('creature')).length);
  rv('Count$Compare', (ctx, arg) => {
    // "X GE3.1.0": if X >= 3 then 1 else 0   (forms: <expr> <OP><n>.<then>.<else>)
    const m = /^(\S+)\s+(GE|LE|EQ|NE|GT|LT)(\w+)\.(\w+)\.(\w+)$/.exec(arg);
    if (!m) throw new UnsupportedValue(`Count$Compare ${arg}`);
    return compare(m[2], evalNum(ctx, m[1]), evalNum(ctx, m[3])) ? evalNum(ctx, m[4]) : evalNum(ctx, m[5]);
  });
  rv('Count$Random', (ctx, arg) => {
    const m = /^(\d+)\.(\d+)$/.exec(arg.trim());
    return m ? parseInt(m[1], 10) + ctx.g.int(parseInt(m[2], 10) - parseInt(m[1], 10) + 1) : 0;
  });

  // Targeted$ / Sacrificed$ / Remembered$ / Triggered$ namespaces
  const cardInfo = (getter: (ctx: Ctx) => GameObject[]) => (what: string) => (ctx: Ctx) => {
    const objs = getter(ctx);
    return objs.reduce((a, o) => a + chInfo(ctx, o, what), 0);
  };
  const targeted = cardInfo((ctx) => ctx.targets.filter((t) => t.kind === 'object').map((t) => objOrLki(ctx, (t as { id: string }).id)).filter(Boolean) as GameObject[]);
  rv('Targeted$CardPower', targeted('Power'));
  rv('Targeted$CardToughness', targeted('Toughness'));
  rv('Targeted$CardManaCost', targeted('ManaCost'));
  rv('SpellTargeted$CardManaCostLKI', targeted('ManaCost'));
  rv('SpellTargeted$CardManaCost', targeted('ManaCost'));
  rv('Targeted$Amount', (ctx) => ctx.targets.length);
  rv('Targeted$Valid', (ctx, arg) => {
    const fc = filterCtxFor(ctx.g, ctx.controller, ctx.source, ctx.svars); fc.event = ctx.event;
    return ctx.targets.filter((t) => t.kind === 'object' && objOrLki(ctx, t.id) && matchesFilter(fc, arg, objOrLki(ctx, t.id)!)).length;
  });
  // number of different card types among cards (Occult Epiphany, Polluted Cistern)
  const typeCount = (ctx: Ctx, objs: GameObject[]) => new Set(objs.flatMap((o) => (ctx.g.s.lki[o.id]?.chars ?? charsOf(filterCtxFor(ctx.g, ctx.controller, ctx.source), o)).types)).size;
  rv('Remembered$CardTypes', (ctx) => typeCount(ctx, ctx.remembered.filter((r) => !r.startsWith('p:')).map((r) => objOrLki(ctx, r)).filter(Boolean) as GameObject[]));
  // "X is the greatest mana value among those cards" (Amzu)
  rv('TriggerObjectsCards$GreatestCardManaCost', (ctx) => Math.max(0, ...((ctx.event?.extra?.cards as string[] | undefined) ?? (ctx.event?.card ? [ctx.event.card] : [])).map((id) => objOrLki(ctx, id)).filter(Boolean).map((o) => chars(ctx.g, o!).cmc)));
  // "X is the total power of those creatures" (The Skullspore Nexus): as they last were on the battlefield
  rv('TriggerObjectsCards$CardPower', (ctx) => ((ctx.event?.extra?.oldCards ?? ctx.event?.extra?.cards ?? []) as string[]).reduce((n, id) => { const o = objOrLki(ctx, id); return n + (o ? (ctx.g.s.lki[id]?.chars ?? chars(ctx.g, o)).power ?? 0 : 0); }, 0));
  // the creature that was exploited (Henry Wu)
  rv('TriggeredExploited$CardPower', (ctx) => ctx.event?.cardLki?.chars.power ?? 0);
  rv('TriggeredExploited$CardToughness', (ctx) => ctx.event?.cardLki?.chars.toughness ?? 0);
  rv('TriggeredActivator$SpellsCastThisTurn', (ctx) => (ctx.event?.player ? ctx.g.s.turnInfo.cast[ctx.event.player]?.length ?? 0 : 0));
  rv('TriggerObjectsCards$CardTypes', (ctx) => typeCount(ctx, ((ctx.event?.extra?.cards as string[] | undefined) ?? (ctx.event?.card ? [ctx.event.card] : [])).map((id) => objOrLki(ctx, id)).filter(Boolean) as GameObject[]));
  // "the number of creatures you control that share the most common creature type" (Skemfar Shadowsage)
  rv('Count$MostProminentCreatureType', (ctx, arg) => {
    const fc = filterCtxFor(ctx.g, ctx.controller, ctx.source, ctx.svars); fc.event = ctx.event;
    const tally: Record<string, number> = {};
    let changelings = 0;
    for (const o of ctx.g.inZone('battlefield')) {
      if (!matchesFilter(fc, arg.trim() || 'Creature', o)) continue;
      const c = charsOf(fc, o);
      if (c.allCreatureTypes) { changelings++; continue; }
      for (const t of c.subtypes) if (isCreatureType(t.toLowerCase())) tally[t] = (tally[t] ?? 0) + 1;
    }
    return Math.max(0, ...Object.values(tally)) + changelings;
  });
  rv('SVar$CostCountersRemoved', (ctx) => (ctx.scratch.costCountersRemoved as number | undefined) ?? 0);
  rv('Targeted$CardSumPT', (ctx) => targeted('Power')(ctx) + targeted('Toughness')(ctx));
  // the chosen card ("Choose a commander you own": Stinging Study)
  const chosenCard = cardInfo((ctx) => { const ids = new Set([...(ctx.source?.chosen.card ? [ctx.source.chosen.card] : []), ...(ctx.source?.chosen.cards ?? [])]); return [...ids].map((id) => objOrLki(ctx, id)).filter(Boolean) as GameObject[]; });
  rv('ChosenCard$CardManaCost', chosenCard('ManaCost'));
  rv('ChosenCard$CardPower', chosenCard('Power'));
  const remembered = cardInfo((ctx) => ctx.remembered.filter((r) => !r.startsWith('p:')).map((r) => objOrLki(ctx, r)).filter(Boolean) as GameObject[]);
  rv('Remembered$CardPower', remembered('Power'));
  rv('Remembered$CardToughness', remembered('Toughness'));
  rv('Remembered$CardManaCost', remembered('ManaCost'));
  // "the greatest mana value among the revealed cards" (Alexander, Ship's Fool)
  rv('Remembered$GreatestCardManaCost', (ctx) => Math.max(0, ...ctx.remembered.filter((r) => !r.startsWith('p:')).map((r) => objOrLki(ctx, r)).filter(Boolean).map((o) => chInfo(ctx, o as GameObject, 'ManaCost'))));
  // cards only: "each player shuffles their hand into their library, then draws that many cards" (Winds of Change) also remembers whose turn it is
  rv('Remembered$Amount', (ctx) => ctx.remembered.filter((id) => !id.startsWith('p:') && !id.startsWith('ch:')).length);
  rv('Remembered$Valid', (ctx, arg) => {
    const fc = filterCtxFor(ctx.g, ctx.controller, ctx.source, ctx.svars); fc.event = ctx.event;
    fc.remembered = ctx.remembered; // "Card.RememberedPlayerCtrl" (Braids: did this opponent sacrifice one?)
    return ctx.remembered.filter((r) => { const o = objOrLki(ctx, r); return o && matchesFilter(fc, arg, o); }).length;
  });
  const sacrificed = cardInfo((ctx) => (ctx.scratch.sacrificed as GameObject[] | undefined) ?? []);
  rv('CastSA>Discarded$CardManaCost', (ctx) => Number(ctx.source?.cast?.paid?.discardedCMC ?? 0));
  rv('CastSA>Returned$CardManaCost', (ctx) => Number(ctx.source?.cast?.paid?.returnedCMC ?? 0));
  rv('CastSA>Collected$Amount', (ctx) => Number(ctx.source?.cast?.paid?.collected ?? 0));
  rv('TriggerCount$ScryBottom', (ctx) => Number(ctx.event?.extra?.bottom ?? 0));
  // "for each creature with power 3 or less among all the targets" (Raft Security Officer)
  rv('AllTargeted$Valid', (ctx, arg) => {
    const fc = filterCtxFor(ctx.g, ctx.controller, ctx.source, ctx.svars); fc.event = ctx.event;
    const all = Object.values(ctx.allTargets ?? {}).flat();
    return (all.length ? all : ctx.targets).filter((t) => t.kind === 'object' && objOrLki(ctx, t.id) && matchesFilter(fc, arg, objOrLki(ctx, t.id)!)).length;
  });
  rv('Collected$Amount', (ctx) => ((ctx.scratch.collected as unknown[] | undefined) ?? []).length);
  rv('Sacrificed$CardPower', sacrificed('Power'));
  rv('Sacrificed$CardTypes', (ctx) => new Set(((ctx.scratch.sacrificed as GameObject[] | undefined) ?? []).flatMap((o) => (ctx.g.s.lki[o.id]?.chars ?? chars(ctx.g, o)).types)).size);
  rv('Sacrificed$CardToughness', sacrificed('Toughness'));
  rv('Spawner>Sacrificed$CardPower', (ctx) => parseInt(ctx.svars.__SpawnerSacP ?? '', 10) || sacrificed('Power')(ctx));
  rv('Spawner>Sacrificed$CardToughness', (ctx) => parseInt(ctx.svars.__SpawnerSacT ?? '', 10) || sacrificed('Toughness')(ctx));
  rv('Spawner>Sacrificed$CardManaCost', (ctx) => parseInt(ctx.svars.__SpawnerSacMC ?? '', 10) || sacrificed('ManaCost')(ctx));
  rv('Sacrificed$CardManaCost', sacrificed('ManaCost'));
  const discarded = cardInfo((ctx) => (ctx.scratch.discarded as GameObject[] | undefined) ?? []);
  rv('Discarded$CardManaCost', discarded('ManaCost'));
  // "Reveal a creature card from your hand" as a cost (Disaster Radius): X is that card's mana value
  const revealedCost = cardInfo((ctx) => (ctx.scratch.revealedCost as GameObject[] | undefined) ?? []);
  rv('Revealed$CardManaCost', revealedCost('ManaCost'));
  rv('Revealed$CardPower', revealedCost('Power'));
  const tappedCost = cardInfo((ctx) => (ctx.scratch.tapped as GameObject[] | undefined) ?? []);
  rv('Tapped$CardPower', tappedCost('Power'));
  rv('Self$CardPower', (ctx) => chInfo(ctx, ctx.source ?? ctx.sourceLki?.obj, 'Power'));
  rv('Self$CardToughness', (ctx) => chInfo(ctx, ctx.source ?? ctx.sourceLki?.obj, 'Toughness'));
  rv('Self$CardManaCost', (ctx) => chInfo(ctx, ctx.source ?? ctx.sourceLki?.obj, 'ManaCost'));
  rv('TriggerCount$DamageAmount', (ctx) => ctx.event?.amount ?? 0);
  rv('TriggerCount$LifeAmount', (ctx) => ctx.event?.amount ?? 0);
  rv('TriggerCount$Amount', (ctx) => ctx.event?.amount ?? 0);
  rv('TriggerCount$Result', (ctx) => ctx.event?.amount ?? 0); // the die roll that triggered it (Steel Squirrel)
  rv('TriggerCountMax$Result', (ctx) => Number(ctx.event?.extra?.max ?? ctx.event?.amount ?? 0)); // the highest of the dice rolled together (Farideh)
  rv('TriggerCount$CardPower', (ctx) => { const id = ctx.event?.card ?? ctx.event?.oldId; return chInfo(ctx, id ? objOrLki(ctx, id) : undefined, 'Power'); });
  rv('TriggerCount$CardManaCost', (ctx) => { const id = ctx.event?.card ?? ctx.event?.oldId; return chInfo(ctx, id ? objOrLki(ctx, id) : undefined, 'ManaCost'); });
  rv('Triggered$CardPower', (ctx) => { const id = ctx.event?.card ?? ctx.event?.oldId; return chInfo(ctx, id ? objOrLki(ctx, id) : undefined, 'Power'); });
  rv('Triggered$CardManaCost', (ctx) => { const id = ctx.event?.card ?? ctx.event?.oldId; return chInfo(ctx, id ? objOrLki(ctx, id) : undefined, 'ManaCost'); });
  rv('Triggered$CardToughness', (ctx) => { const id = ctx.event?.card ?? ctx.event?.oldId; return chInfo(ctx, id ? objOrLki(ctx, id) : undefined, 'Toughness'); });
  void targetObj;
  void resolveDefined;
}

export function counterKey(name: string): string {
  const n = name.trim();
  const map: Record<string, string> = { '+1/+1': 'P1P1', '-1/-1': 'M1M1', P1P1: 'P1P1', M1M1: 'M1M1' };
  if (map[n]) return map[n];
  return n.toUpperCase().replace(/\s+/g, '');
}
registerCoreValues();

/** abilityUses key counting how often an ability of a source resolved this turn (Count$ResolvedThisTurn). */
export function resolvedKey(turn: number, sourceId: string, raw: string): string {
  let h = 0;
  for (let i = 0; i < raw.length; i++) h = (h * 31 + raw.charCodeAt(i)) | 0;
  return `res:${sourceId}:${h}@${turn}`;
}

function bargained(ctx: Ctx): boolean {
  const pd = ctx.item?.paid ?? ctx.source?.cast?.paid;
  return !!pd?.bargain;
}
function optionalPaid(ctx: Ctx): boolean {
  const pd = ctx.item?.paid ?? ctx.source?.cast?.paid;
  return !!pd?.optionalCost;
}
