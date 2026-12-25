// ============================================================================
// Registries (PLAN §0.5). Interpreter breadth is added by registering handlers; see REGISTRY.md.
// Each handler declares `handledParams`: every Forge param it understands. A param on a script line that is neither
// in the handler's list nor in the global COMMON_PARAMS list makes the card `partial` in cardSupport (never silently ignored).
// ============================================================================
import type { PlayerId, ScriptAbility, TargetRef, ManaSymbol, ManaPick } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject, GameEvent, LKI, StackItem, ContEffect } from './state.js';
import type { Gen } from './util.js';
import type { Chars } from './characteristics.js';

/** Context handed to effect handlers, value evaluators and filters while an ability is being resolved/checked. */
export interface Ctx {
  g: G;
  /** Controller of the ability. */
  controller: PlayerId;
  /** Source permanent/card (may have left; then `sourceLki` holds its last known info). */
  source?: GameObject;
  sourceLki?: LKI;
  sourceName: string;
  /** SVars of the source face (plus inline overrides). */
  svars: Record<string, string>;
  /** Targets of the *current* ability (own, or inherited from the nearest ancestor with targets). */
  targets: TargetRef[];
  /** All targets by ability key ('' root, else SVar name). */
  allTargets: Record<string, TargetRef[]>;
  x: number;
  item?: StackItem;
  event?: GameEvent;
  trigger?: ScriptAbility;
  /** "Remembered" list (object ids or "p:<player>"). Mutated by RememberX / Cleanup. */
  remembered: string[];
  imprinted: string[];
  /** Key of the ability currently executing ('' = root). */
  abKey: string;
  /** Chosen mana option when activating a mana ability with several options. */
  manaChoice?: number;
  /** storage mana paid by auto pay / the pay box: add exactly these symbols (each must be one this ability can make) */
  manaExact?: ManaSymbol[];
  /** Mana produced by the mana ability currently resolving (for TapsForMana-like and "Chosen"). */
  /** Free-form scratch for handlers (e.g. last chosen objects); not persisted. */
  scratch: Record<string, unknown>;
  /** Result bookkeeping used by `ConditionDefined`-style checks, e.g. how many objects the last effect changed. */
  lastCount?: number;
  /** Set when the ability was fully skipped by a condition */
  /** Optional chosen mode(s) for Charm */
  modes?: string[];
  /** the SVar chain loop guard */
  depth: number;
  /** Resolution contexts are strict: an unevaluable Count$ throws UnsupportedValue (-> manualResolve). Lenient contexts (statics, targeting, costs) read 0. */
  strict?: boolean;
  /** Targets inherited from the parent ability in the SubAbility chain (`Defined$ ParentTarget`). */
  parentTargets?: import('@commandery/shared').TargetRef[];
}

export interface EffectHandler {
  /** Forge params this handler understands (in addition to COMMON_PARAMS). */
  handledParams: string[];
  /** Resolve the ability. May yield decisions. Must not throw for illegal targets; throw only on bugs (the engine falls back to manualResolve). */
  resolve(ctx: Ctx, ab: ScriptAbility): Gen<void>;
  /**
   * Optional: how the ability picks targets when ValidTgts$ is NOT used (e.g. Charm chooses modes at cast time,
   * Dig-like effects need nothing). Return extra sub-abilities whose targets must be chosen when the spell is cast
   * (Charm: the chosen modes).
   */
  castTimeAbilities?(ctx: Ctx, ab: ScriptAbility): Gen<ScriptAbility[] | null>;
  /** Mana abilities: possible outputs (each inner array = one possible output of one activation). */
  manaOptions?(ctx: Ctx, ab: ScriptAbility): ManaSymbol[][] | null;
  /** Mana abilities whose output is a colour choice ("N mana in any combination of colors", "one mana of any color"):
   *  asked with a chooseMana stepper instead of a list of every option. Null when there is nothing to choose. */
  manaPick?(ctx: Ctx, ab: ScriptAbility): ManaPick | null;
  /** Extra info for the AI/bot: 'removal' | 'pump' | 'draw' | 'ramp' | 'damage' | 'counter' | 'token' ... */
  aiKind?: string;
}

export interface TrigCtx {
  g: G;
  /** Object carrying the trigger (the card on the battlefield / its LKI) */
  source: GameObject;
  lki?: LKI;
  controller: PlayerId;
  trig: ScriptAbility;
  svars: Record<string, string>;
  /** What a delayed trigger (or an Effect's trigger) remembers: card ids, and "p:<player>" for players */
  remembered?: string[];
  /** a matcher's own copy of the event ("that many" for a batch trigger); the engine queues it instead of the shared one */
  event?: GameEvent;
}
export interface TriggerHandler {
  handledParams: string[];
  /** Does `ev` fire this trigger? (Mode-specific parameters like ValidCard$, Origin$; TriggerZones/conditions are checked by the engine.) */
  matches(tc: TrigCtx, ev: GameEvent): boolean;
  /** Event types this mode listens to (defaults to [mode]). */
  events?: string[];
}

export interface StaticHandler {
  handledParams: string[];
  /**
   * Static modes other than Continuous are consulted by rules code through `queryStatics(g, mode, ...)`.
   * `applies(sc, subject, extra)` returns true when this static line makes the query hold for `subject`.
   */
  applies?(sc: StaticCtx, subject: GameObject | PlayerId | null, extra?: Record<string, unknown>): boolean;
  /** Numeric statics (ReduceCost/RaiseCost, MinMaxBlocker, ...). */
  amount?(sc: StaticCtx, subject: GameObject | PlayerId | null, extra?: Record<string, unknown>): number;
}
export interface StaticCtx {
  g: G;
  source: GameObject;
  controller: PlayerId;
  st: ScriptAbility;
  svars: Record<string, string>;
  /** the name of the card behind an Effect-created static, whose `source` can be a stand-in */
  from?: string;
  /** remembered objects of an Effect-created static (Card.IsRemembered) */
  remembered?: string[];
}

export interface ReplacementCtx {
  g: G;
  source: GameObject;
  controller: PlayerId;
  repl: ScriptAbility;
  svars: Record<string, string>;
  /** Remembered objects of the effect that created this replacement (Effect | ReplacementEffects$ ...). */
  remembered?: string[];
  /** The effect's own record, for replacements from effects: its ImprintCards$ and what is left of a shield. */
  effect?: { imprinted?: string[]; left?: number };
}
/** Result of a replacement handler. `ev` is the (possibly modified) event; `prevented` stops it. */
export interface ReplResult {
  ev: GameEvent;
  prevented?: boolean;
  /** If set, replaces the event completely by running this sub-ability (Forge `ReplaceWith$`). */
  replacedBy?: { ability: ScriptAbility };
}
export interface ReplacementHandler {
  handledParams: string[];
  /** Does this replacement apply to `ev`? */
  applies(rc: ReplacementCtx, ev: GameEvent): boolean;
  apply(rc: ReplacementCtx, ev: GameEvent): Gen<ReplResult>;
}

export interface KeywordImpl {
  handledParams?: string[];
  /** Pure static keyword with engine-wide meaning (Flying etc.): nothing to implement here, just declare support. */
  passive?: boolean;
  /** Synthetic activated abilities the keyword grants (Equip, Cycling, Crew...). `arg` = text after the first ':'. */
  abilities?(g: G, obj: GameObject, arg: string, chars: Chars): ScriptAbility[];
  /** Synthetic triggers (Prowess, Annihilator, Cascade...). */
  triggers?(g: G, obj: GameObject, arg: string): { trigger: ScriptAbility; svars: Record<string, string> }[];
  /** Static abilities (Landwalk etc. are queried directly; Changeling/Devoid affect chars). */
  statics?(g: G, obj: GameObject, arg: string): { st: ScriptAbility; svars: Record<string, string> }[];
  /** Cast-time additional/alternative cost providers (Kicker, Flashback, Convoke...). */
  castOptions?(g: G, obj: GameObject, arg: string): KeywordCastOption[];
  /** Replacement effects the keyword gives (etbCounter, ETBReplacement). */
  replacements?(g: G, obj: GameObject, arg: string): { repl: ScriptAbility; svars: Record<string, string> }[];
}
export interface KeywordCastOption {
  kind: 'additional' | 'alternative';
  alt: string; // 'kicker' | 'flashback' ...
  zone?: 'hand' | 'graveyard' | 'exile' | 'command' | 'any';
  /** Forge cost string for the option */
  cost: string;
  label: string;
  /** For kicker: may be paid multiple times */
  multi?: boolean;
}

export type FilterPred = (
  fc: import('./filters.js').FilterCtx,
  cand: GameObject | PlayerId,
  arg: string,
) => boolean;

export type ValueFn = (ctx: Ctx, arg: string, full: string) => number | string;

/** Params every ability line may carry that the engine itself understands (never make a card partial). */
/** AlternateCost: the card parser splits the ability in two. */
export const COMMON_PARAMS = new Set<string>(['XMax', 'OrOtherConditionSVarCompare', 'ValidAfterStack', 'OfKeyword', 'ReduceAmount', 'Forecast', 'XMin', 'OrString', 'CantCopy', 'AlternateCost', 'PowerUp', 'ReduceCost', 'RaiseCost', 'ActivationGameTypes', 'Activation', 'Exhaust', 'ModeCost', 
  'Pawprint', 'Cost', 'SubAbility', 'ValidTgts', 'TgtPrompt', 'TargetMin', 'TargetMax', 'TargetsWithDifferentControllers', 'TargetsWithSameController', 'TargetsWithDefinedController', 'TargetsForEachPlayer',
  'SpellDescription', 'StackDescription', 'Defined', 'PrecostDesc', 'CostDesc', 'Announce', 'AnnounceTitle', 'AnnounceType', 'AILogic', 'AIPreference',
  'AICheckSVar', 'AISVarCompare', 'AIPlayOffensive', 'SorcerySpeed', 'ActivationLimit', 'ActivationZone', 'AdditionalActivationZone', 'PlayerTurn',
  'OpponentTurn', 'ActivationPhases', 'ActivationAfterBlockers', 'ActivationFirstCombat', 'Activator', 'Planeswalker', 'Ultimate', 'Secondary', 'NonBasicSpell', 'Conspire', 'ConditionDefined',
  'ConditionManaSpent', 'ConditionManaNotSpent', 'Adamant', 'ManaSpent', 'ConditionPresent', 'ConditionPresent2', 'ConditionCompare', 'ConditionCheckSVar', 'ConditionSVarCompare', 'ConditionZone', 'ConditionPlayerContains',
  'ConditionLifeTotal', 'ConditionGameType', 'ConditionDescription', 'ConditionNotPresent', 'ConditionCheckSVar2', 'ConditionSVarCompare2',
  'ConditionCheckCardAttr', 'Mandatory', 'Optional', 'OptionalDecider', 'GameActivationLimit', 'Boast', 'ChangeValidDesc', 'ChangeNumDesc', 'LockInText', 'UnlessCost', 'UnlessPayer', 'UnlessSwitched', 'UnlessAI',
  'RememberObjects', 'References', 'AdditionalDesc', 'NoTgtDesc', 'TargetType', 'TargetUnique', 'TargetRestriction', 'MaxTotalTargetCMC',
  'MaxTotalTargetPower', 'DividedAsYouChoose', 'TargetingPlayer', 'IsCurse', 'NonCombat', 'SubAbility2', 'Image', 'Static',
  'LeaveStorm', 'DamageMap', 'Chapter', 'Level', 'MinCharges', 'ActivatorOnly', 'ChangeZoneTable', 'RememberTargets', 'StackDescriptionCost',
  'ActivationNumberSacrifice', 'ForgetOtherTargets', 'ForgetCounter', 'Bonus', 'DefinedDesc', 'Hidden', 'UseDifferentTargets',
  'ChosenPlayerCanSeeInfo', 'Ability', 'WithStackDescription', 'ShowCardInPrompt', 'SelectPrompt', 'AILogicNoPlayChance', 'AIRemoveDeck',
  'Dummy', 'ActivationCondition', 'CheckSVar', 'SVarCompare', 'TriggerDescription', 'Description', 'Mode', 'Execute', 'TriggerZones',
  'Secondary', 'Zone', 'ChoiceDesc', 'Radiance', 'ShowMilledCards', 'ShowSacrificedCards', 'OptionalPrompt', 'RevealTitle', 'ChoicesDesc', 'IfDesc', 'OptionQuestion', 'ManaNotSpent', 'CheckDefinedPlayer', 'CheckOnTriggeredCard', 'AIPhase', 'ForgetOnMoved', 'Duration', 'PrecostDesc', 'ValidTgtsDesc', 'SpellType',
]);

const effects = new Map<string, EffectHandler>();
const triggers = new Map<string, TriggerHandler>();
const statics = new Map<string, StaticHandler>();
const replacements = new Map<string, ReplacementHandler>();
const keywords = new Map<string, KeywordImpl>();
const filterProps = new Map<string, FilterPred>();
const filterPropPrefixes: { prefix: string; pred: FilterPred }[] = [];
const values = new Map<string, ValueFn>();

export function registerEffect(api: string, handler: EffectHandler): void {
  effects.set(api, handler);
}
export function registerTrigger(mode: string, handler: TriggerHandler): void {
  triggers.set(mode, handler);
}
export function registerStatic(mode: string, handler: StaticHandler): void {
  statics.set(mode, handler);
}
export function registerReplacement(event: string, handler: ReplacementHandler): void {
  replacements.set(event, handler);
}
export function registerKeyword(name: string, impl: KeywordImpl): void {
  keywords.set(name.toLowerCase(), impl);
}
/** Exact property (e.g. 'nonLand', 'YouCtrl'). The predicate gets the prop's argument as '' */
export function registerFilterProp(prop: string, pred: FilterPred): void {
  filterProps.set(prop, pred);
}
/** Prefix property: `powerGE3` with prefix 'powerGE' -> pred(fc, cand, '3'). Longest prefix wins. */
export function registerFilterPropPrefix(prefix: string, pred: FilterPred): void {
  filterPropPrefixes.push({ prefix, pred });
  filterPropPrefixes.sort((a, b) => b.prefix.length - a.prefix.length);
}
export function registerValue(name: string, fn: ValueFn): void {
  values.set(name, fn);
}

export const getEffect = (api: string) => effects.get(api);
export const getTrigger = (mode: string) => triggers.get(mode);
export const getStatic = (mode: string) => statics.get(mode);
export const getReplacement = (event: string) => replacements.get(event);
export const getKeyword = (name: string) => keywords.get(name.toLowerCase());
export const getValue = (name: string) => values.get(name);
export function getFilterProp(prop: string): { pred: FilterPred; arg: string } | undefined {
  const exact = filterProps.get(prop);
  if (exact) return { pred: exact, arg: '' };
  for (const p of filterPropPrefixes) if (prop.startsWith(p.prefix)) return { pred: p.pred, arg: prop.slice(p.prefix.length) };
  return undefined;
}
export const allEffects = () => effects;
export const allTriggers = () => triggers;
export const allStatics = () => statics;
export const allReplacements = () => replacements;
export const allKeywords = () => keywords;
export const allValues = () => values;

/** Keyword name of a K: line: "Flying" -> "Flying", "Ward:2" -> "Ward", "Protection from red" -> "Protection". */
export function keywordName(k: string): string {
  if (/^protection\b/i.test(k)) return 'Protection';
  const i = k.indexOf(':');
  return i >= 0 ? k.slice(0, i) : k;
}
export function keywordArg(k: string): string {
  const i = k.indexOf(':');
  return i >= 0 ? k.slice(i + 1) : '';
}
export type { ContEffect };
