import type { PlayerId, ScriptAbility, TargetRef, ManaSymbol, ManaPick } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject, GameEvent, LKI, StackItem, ContEffect } from './state.js';
import type { Gen } from './util.js';
import type { Chars } from './characteristics.js';

export interface Ctx {
  g: G;
  /** Controller of the ability. */
  controller: PlayerId;
  source?: GameObject;
  sourceLki?: LKI;
  sourceName: string;
  svars: Record<string, string>;
  targets: TargetRef[];
  allTargets: Record<string, TargetRef[]>;
  x: number;
  // Osgir, the Reconstructor
  xSet?: boolean;
  item?: StackItem;
  event?: GameEvent;
  trigger?: ScriptAbility;
  remembered: string[];
  imprinted: string[];
  abKey: string;
  manaChoice?: number;
  manaExact?: ManaSymbol[];
  scratch: Record<string, unknown>;
  lastCount?: number;
  /** Optional chosen mode(s) for Charm */
  modes?: string[];
  /** the SVar chain loop guard */
  depth: number;
  strict?: boolean;
  parentTargets?: import('@commandery/shared').TargetRef[];
}

export interface EffectHandler {
  handledParams: string[];
  resolve(ctx: Ctx, ab: ScriptAbility): Gen<void>;
  /** Optional */
  castTimeAbilities?(ctx: Ctx, ab: ScriptAbility): Gen<ScriptAbility[] | null>;
  /** Mana abilities */
  manaOptions?(ctx: Ctx, ab: ScriptAbility): ManaSymbol[][] | null;
  manaPick?(ctx: Ctx, ab: ScriptAbility): ManaPick | null;
  /** Extra info for the AI/bot */
  aiKind?: string;
}

export interface TrigCtx {
  g: G;
  source: GameObject;
  lki?: LKI;
  controller: PlayerId;
  trig: ScriptAbility;
  svars: Record<string, string>;
  remembered?: string[];
  event?: GameEvent;
}
export interface TriggerHandler {
  handledParams: string[];
  matches(tc: TrigCtx, ev: GameEvent): boolean;
  events?: string[];
}

export interface StaticHandler {
  handledParams: string[];
  applies?(sc: StaticCtx, subject: GameObject | PlayerId | null, extra?: Record<string, unknown>): boolean;
  amount?(sc: StaticCtx, subject: GameObject | PlayerId | null, extra?: Record<string, unknown>): number;
}
export interface StaticCtx {
  g: G;
  source: GameObject;
  controller: PlayerId;
  st: ScriptAbility;
  svars: Record<string, string>;
  from?: string;
  remembered?: string[];
}

export interface ReplacementCtx {
  g: G;
  source: GameObject;
  controller: PlayerId;
  repl: ScriptAbility;
  svars: Record<string, string>;
  remembered?: string[];
  effect?: { imprinted?: string[]; left?: number; spent?: boolean };
}
export interface ReplResult {
  ev: GameEvent;
  prevented?: boolean;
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
  passive?: boolean;
  abilities?(g: G, obj: GameObject, arg: string, chars: Chars): ScriptAbility[];
  triggers?(g: G, obj: GameObject, arg: string): { trigger: ScriptAbility; svars: Record<string, string> }[];
  statics?(g: G, obj: GameObject, arg: string): { st: ScriptAbility; svars: Record<string, string> }[];
  castOptions?(g: G, obj: GameObject, arg: string): KeywordCastOption[];
  replacements?(g: G, obj: GameObject, arg: string): { repl: ScriptAbility; svars: Record<string, string> }[];
}
export interface KeywordCastOption {
  kind: 'additional' | 'alternative';
  alt: string; // 'kicker' | 'flashback' ...
  zone?: 'hand' | 'graveyard' | 'exile' | 'command' | 'any';
  /** Forge cost string for the option */
  cost: string;
  label: string;
  /** For kicker */
  multi?: boolean;
}

export type FilterPred = (
  fc: import('./filters.js').FilterCtx,
  cand: GameObject | PlayerId,
  arg: string,
) => boolean;

export type ValueFn = (ctx: Ctx, arg: string, full: string) => number | string;

/** AlternateCost */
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
export function registerFilterProp(prop: string, pred: FilterPred): void {
  filterProps.set(prop, pred);
}
/** Prefix property */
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

/** Keyword name of a K */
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
