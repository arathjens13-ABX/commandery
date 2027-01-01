import { isCreatureType, isUnknownTypeWord } from './creatureTypes.js';
import type { PlayerId, TargetRef, Color } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject, LKI, GameEvent } from './state.js';
import { chars, baseChars, COLOR_NAME, CARD_TYPES, hasKeyword, type Chars } from './characteristics.js';
import { getFilterProp, registerFilterProp, registerFilterPropPrefix } from './registry.js';
import { evalValue, ctxForSource } from './values.js';
import { splitTop } from './util.js';

export interface FilterCtx {
  g: G;
  scratch?: Record<string, unknown>;
  controller: PlayerId;
  source?: GameObject;
  selfIds: string[];
  svars: Record<string, string>;
  x?: number;
  targets?: TargetRef[];
  allTargets?: Record<string, TargetRef[]>;
  remembered?: string[];
  imprinted?: string[];
  event?: GameEvent;
  lki?: Map<string, { obj: GameObject; chars: Chars }>;
  eventPlayer?: PlayerId;
  activator?: PlayerId;
  /** Protective Sphere */
  paidColors?: string[];
}

export function withRemembered(fc: FilterCtx, rem: string[] | undefined): FilterCtx {
  if (rem && rem.length) fc.remembered = [...(fc.remembered ?? []), ...rem];
  return fc;
}
export function filterCtxFor(g: G, controller: PlayerId, source?: GameObject, svars?: Record<string, string>): FilterCtx {
  return {
    g, controller, source, selfIds: source ? [source.id] : [],
    svars: svars ?? (source && (source.cardId || source.token) ? safeSvars(g, source) : {}),
  };
}
function safeSvars(g: G, o: GameObject): Record<string, string> {
  try {
    return g.face(o).svars;
  } catch {
    return {};
  }
}

export function filterCtxOf(ctx: import('./registry.js').Ctx): FilterCtx {
  const fc = filterCtxFor(ctx.g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars);
  fc.remembered = ctx.remembered;
  fc.scratch = ctx.scratch;
  fc.imprinted = ctx.imprinted;
  fc.targets = ctx.targets;
  fc.allTargets = ctx.allTargets;
  fc.event = ctx.event;
  fc.activator = ctx.controller;
  fc.eventPlayer = ctx.event?.player;
  fc.x = ctx.x; fc.scratch = ctx.scratch;
  fc.paidColors = ctx.item?.manaSpent?.colors;
  return fc;
}

function nameOfPlainCreature(g: G, name: string): boolean {
  const t = g.db.byName.get(name.toLowerCase())?.faces[0]?.types;
  return !!t && t.cardTypes.includes('Creature') && !t.supertypes.includes('Legendary');
}
/** Spy Kit */
export function sharesName(g: G, a: Chars, b: Chars): boolean {
  return a.name === b.name || (!!a.allCreatureNames && (!!b.allCreatureNames || nameOfPlainCreature(g, b.name))) || (!!b.allCreatureNames && nameOfPlainCreature(g, a.name));
}
export function charsOf(fc: FilterCtx, o: GameObject): Chars {
  const l = fc.lki?.get(o.id);
  if (l) return l.chars;
  return chars(fc.g, o);
}

interface ParsedAlt {
  type: string;
  props: { neg: boolean; text: string }[];
}
const parseCache = new Map<string, ParsedAlt[]>();

export function parseFilter(spec: string): ParsedAlt[] {
  let r = parseCache.get(spec);
  if (r) return r;
  // Mana Web
  const spec0 = spec.replace(/^TriggeredCard\.canProduceSameManaTypeWith\+Land$/, 'Land.canProduceSameManaTypeWithTriggered')
    .replace('HasCardsInExile_Card.ExiledWithSource_', 'HasCardsInExile_Card~ExiledWithSource_')
    // Martyr's Bond
    .replace(/^TriggeredCard\.(shares\w+With|SharesColorWith)(?=\+|$)/, 'Card.$1 TriggeredCard');
  // Aegar, the Freezing Flame
  const spec1 = spec0.replace(/\bDamagedBy(\w+\.YouCtrl(?:;\w+\.YouCtrl)*)/g, (_m, by: string) => `DamagedByYour ${by.replace(/\.YouCtrl/g, '').replace(/;/g, '|')}`);
  r = splitTop(spec1.replace('HasCardsInCommand_Effect.named', 'HasCardsInCommand_Effect_named').replace(/((?:named|sharesNameWith )[^,.+;]*)[,;] (?![A-Z]\w*\.)/g, '$1 '), /[,;]/).map((alt) => {
    alt = alt.trim();
    alt = alt.replace(/^(Card|Creature|Permanent|Artifact|Land|Enchantment|Equipment)~/, '$1.');
    // Silumgar, the Drifting Death
    if (alt.startsWith('TriggeredAttacker.')) alt = alt.slice('TriggeredAttacker.'.length).replace(/^(\w+)\+/, '$1.');
    // Ace, Fearless Rebel, Auron, Venerated Guardian
    alt = alt.replace(/\bSpawner>/g, '');
    const dot = alt.indexOf('.');
    const type = dot < 0 ? alt : alt.slice(0, dot);
    // Steel Hellkite
    const rest = dot < 0 ? '' : alt.slice(dot + 1).replace(/\b(ControlledBy|OwnedBy|attacking) (Player|Opponent)\./g, '$1 $2~').replace(/\b(ControlledBy|OwnedBy) (You|\w+Controller)\./g, '$1 $2~').replace(/(With) (?:Remembered|Imprinted)\.ExiledWithSource\b/g, '$1 ExiledWithSource').replace(/\bhasAbility Activated\.otherAbility/g, 'hasAbility Activated~otherAbility').replace(/\bCastSa Spell\.(\w+)/g, 'CastSa Spell~$1').replace(/\bEnchantedBy Aura\.(\w+)/g, 'EnchantedBy Aura~$1').replace(/(ThisTurnBy |ThisGameBy )(\w+)\./g, '$1$2~')
      .replace(/((?:With|To|Valid|ValidThisTurn) (?:Card|Creature|Permanent|Artifact|Land|Enchantment|Equipment|Player))\./g, '$1~')
      .replace(/\bcontrols([A-Z]\w*)\.([^+.]+)/g, 'controls$1~$2');
    const props = rest
      ? splitTop(rest, /[.+]/).map((t) => t.trim()).filter(Boolean).map((t) => ({ neg: false, text: t }))
      : [];
    return { type, props };
  });
  parseCache.set(spec, r);
  return r;
}

export function isPlayerCand(c: GameObject | PlayerId): c is PlayerId {
  return typeof c === 'string';
}

export function matchesFilter(fc: FilterCtx, spec: string, cand: GameObject | PlayerId): boolean {
  for (const alt of parseFilter(spec)) if (matchesAlt(fc, alt, cand)) return true;
  return false;
}

function matchesAlt(fc: FilterCtx, alt: ParsedAlt, cand: GameObject | PlayerId): boolean {
  const sameNameRel = DEFINED_WORDS.has(alt.type.trim().toLowerCase()) && alt.props.some((p) => p.text === 'sameName');
  const lowerType = alt.type.trim().toLowerCase();
  const attachedRel = DEFINED_WORDS.has(lowerType) && alt.props.some((p) => p.text === 'Attached');
  if (attachedRel) {
    // Word of Undoing
    const host = isPlayerCand(cand) ? undefined : cand.attachedTo ?? cand.lastAttachedTo;
    if (!host) return false;
    if (!definedSet(fc, lowerType).objs.some((o) => o.id === host)) return false;
  } else if (!typeMatches(fc, alt.type, cand, sameNameRel)) return false;
  for (const p of alt.props) if (!(sameNameRel && p.text === 'sameName') && !(attachedRel && p.text === 'Attached') && !(DEFINED_WORDS.has(lowerType) && p.text === 'Self') && !propMatches(fc, p.text, cand)) return false;
  return true;
}

export const DEFINED_WORDS = new Set(['remembered', 'imprinted', 'targeted', 'targetedcard', 'parenttarget', 'triggered', 'triggeredcard', 'triggerednewcard', 'triggeredcards', 'triggeredtarget', 'triggeredsource', 'triggeredattacker', 'triggeredblocker', 'enchanted', 'equipped', 'enchantedby', 'equippedby', 'chosencard']);
export function definedSet(fc: FilterCtx, lower: string): { objs: GameObject[]; players: PlayerId[] } {
  const out = { objs: [] as GameObject[], players: [] as PlayerId[] };
  const g = fc.g;
  const find = (id: string): GameObject | undefined => g.s.objects[id] ?? g.s.lki[id]?.obj;
  const addIds = (list?: string[]) => {
    for (const r of list ?? []) {
      if (r.startsWith('p:')) out.players.push(r.slice(2));
      else { const o = find(r); if (o) out.objs.push(o); }
    }
  };
  const addRef = (t: TargetRef | undefined) => {
    if (!t) return;
    if (t.kind === 'player') out.players.push(t.id);
    else { const o = find(t.id); if (o) out.objs.push(o); }
  };
  switch (lower) {
    case 'remembered': addIds(fc.remembered); break;
    case 'imprinted': addIds(fc.imprinted ?? fc.source?.imprinted); break;
    case 'targeted': case 'targetedcard': case 'parenttarget': for (const t of fc.targets ?? []) addRef(t); break;
    case 'triggered': case 'triggeredcard': case 'triggerednewcard': {
      const ev = fc.event;
      for (const id of [ev?.card, ev?.oldId]) if (id) { const o = find(id); if (o && !out.objs.includes(o)) out.objs.push(o); }
      break;
    }
    case 'triggeredcards': { const ids = (fc.event?.extra?.cards as string[] | undefined) ?? (fc.event?.card ? [fc.event.card] : []); for (const id of ids) { const o = find(id); if (o) out.objs.push(o); } break; }
    case 'triggeredattacker': addIds(fc.event?.type === 'Attacks' && fc.event.card ? [fc.event.card] : fc.event?.attackers); break;
    case 'triggeredblocker': addIds(fc.event?.blockers); break;
    case 'triggeredtarget': addRef(fc.event?.target); break;
    case 'triggeredsource': if (fc.event?.source) { const o = find(fc.event.source); if (o) out.objs.push(o); } break;
    case 'enchanted': case 'equipped': case 'enchantedby': case 'equippedby': if (fc.source?.attachedTo) { const o = find(fc.source.attachedTo); if (o) out.objs.push(o); } break;
    case 'chosencard': if (fc.source?.chosen.card) { const o = find(fc.source.chosen.card); if (o) out.objs.push(o); } break;
  }
  return out;
}
export function definedSetHas(fc: FilterCtx, lower: string, cand: GameObject | PlayerId, sameName: boolean): boolean | undefined {
  if (!DEFINED_WORDS.has(lower)) return undefined;
  const set = definedSet(fc, lower);
  if (isPlayerCand(cand)) return !sameName && set.players.includes(cand);
  if (sameName) {
    const c = charsOf(fc, cand);
    return set.objs.some((o) => { try { return fc.g.face(o).name === fc.g.face(cand).name || sharesName(fc.g, charsOf(fc, o), c); } catch { return false; } });
  }
  return set.objs.some((o) => o.id === cand.id);
}

function typeMatches(fc: FilterCtx, type: string, cand: GameObject | PlayerId, sameName = false): boolean {
  const t = type.trim();
  const lower = t.toLowerCase();
  const ds = definedSetHas(fc, lower, cand, sameName);
  if (ds !== undefined) return ds;
  if (isPlayerCand(cand)) {
    if (lower === 'player' || lower === 'any') return true;
    if (lower === 'you') return cand === fc.controller;
    if (lower === 'opponent') return cand !== fc.controller;
    return false;
  }
  const c = charsOf(fc, cand);
  switch (lower) {
    case 'card': case 'any': case '': return true;
    case 'permanent': return cand.zone === 'battlefield' || c.types.some((x) => ['creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'battle'].includes(x));
    case 'spell': return cand.zone === 'stack';
    case 'self': return fc.selfIds.includes(cand.id);
    case 'player': case 'opponent': case 'you': return false;
    case 'nonland': return !c.types.includes('land');
    case 'noncreature': return !c.types.includes('creature');
    case 'token': return cand.isToken;
    case 'creatureorplaneswalker': return c.types.includes('creature') || c.types.includes('planeswalker');
    default:
      if (lower.startsWith('non')) return !wordMatch(c, t.slice(3), cand);
      return wordMatch(c, t, cand);
  }
}

/** Type word match */
function wordMatch(c: Chars, w: string, cand: GameObject): boolean {
  const l = w.toLowerCase();
  if (CARD_TYPES.has(l)) return c.types.includes(l);
  if (l === 'permanent') return c.types.some((x) => ['creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'battle'].includes(x));
  if (l === 'token') return cand.isToken;
  if (c.supertypes.some((s) => s.toLowerCase() === l)) return true;
  if (c.subtypes.some((s) => s.toLowerCase() === l)) return true;
  if (c.allCreatureTypes && isCreatureType(l)) return true;
  if (COLOR_NAME[l]) return c.colors.includes(COLOR_NAME[l]);
  // Torbran, Thane of Red Fell, Fire Servant
  if (l.endsWith('source') && COLOR_NAME[l.slice(0, -6)]) return c.colors.includes(COLOR_NAME[l.slice(0, -6)]);
  if (l === 'colorless') return c.colors.length === 0;
  if (l === 'multicolor' || l === 'multicolored') return c.colors.length > 1;
  if (l === 'monocolor' || l === 'monocolored') return c.colors.length === 1;
  return false;
}

function propMatches(fc: FilterCtx, text: string, cand: GameObject | PlayerId): boolean {
  let neg = false;
  let t = text;
  if (t.startsWith('!')) { neg = true; t = t.slice(1); }
  if (/^non[A-Z]/.test(t) && !getFilterProp(t) && getFilterProp(t.slice(3))) { neg = !neg; t = t.slice(3); }
  const found = getFilterProp(t);
  let res: boolean;
  if (found) res = found.pred(fc, cand, found.arg);
  else {
    if (isPlayerCand(cand)) res = false;
    else {
      const c = charsOf(fc, cand);
      if (/^non[A-Z]/.test(t)) res = !wordMatch(c, t.slice(3), cand);
      else res = wordMatch(c, t, cand);
    }
  }
  return neg ? !res : res;
}

export function unknownFilterParts(spec: string): string[] {
  const out: string[] = [];
  // Nightkin Ambusher
  if (spec === 'Player.Condition Counters.RAD') return out;
  for (const alt of spec.split(' & ').flatMap(parseFilter)) {
    const saSpec = ['Activated', 'SpellAbility', 'Ability'].includes(alt.type.trim());
    for (const p of alt.props) {
      let t = p.text;
      if (t.startsWith('!')) t = t.slice(1);
      if (['Spell', 'Instant', 'Sorcery', 'Land', 'LandAbility'].includes(alt.type.trim()) && ['MayPlaySource', 'Kicked', 'Flashback', 'Dash', 'Blitz', 'Warp', 'singleTarget', 'Modal', 'ManaFromCard', 'StrictlySelf'].includes(t) || /^numTargets (EQ|GE|LE)\d+$/.test(t)) continue;
      // Nowhere to Run, Zabaz, the Glimmerwasp
      if (['Ward', 'Modular'].includes(t) && alt.type.trim() === 'Triggered') continue;
      if (['Unlock', 'MorphUp'].includes(t) && alt.type.trim() === 'Static') continue;
      if (['Buyback'].includes(t) || /^ManaFromCreature_\d+$/.test(t)) continue;
      if (spec === 'Activated.Cycling+nonLand') continue;
      if (t === 'LastChapter' && ['Ability', 'Triggered'].includes(alt.type.trim())) continue; // Tom Bombadil
      if (saSpec) { if (SA_PROPS.has(t) || /^ManaSpent ?(GE|LE|EQ)\d+$/.test(t) || /^CountersRemovedToPayGE\d+$/.test(t)) continue; out.push(t); continue; }
      if (getFilterProp(t)) continue;
      if (/^non[A-Z]/.test(t) && getFilterProp(t.slice(3))) continue;
      if (/^(non)?[A-Z][A-Za-z\-]*$/.test(t) && !looksLikeProp(t) && knownWord(t.replace(/^non(?=[A-Z])/, '').toLowerCase())) continue;
      out.push(t);
    }
  }
  return out;
}
const SA_PROPS = new Set(['MayPlaySource', 'ManaAbility', 'Loyalty', 'Ninjutsu', 'Exhaust', 'PowerUp', 'Equip', 'Cycling', 'Crew', 'Vehicle', 'Mount', 'Saddle', 'Boast', 'SacrificedToPay', 'ManaFromTreasure', 'ManaFromCard', 'StrictlySelf', 'hasTapCost', 'YouCtrl', 'OppCtrl', 'Outlast', 'Embalm', 'Eternalize', 'Backup', 'Station', 'Spacecraft']);
/** A word wordMatch understands */
function knownWord(l: string): boolean {
  if (CARD_TYPES.has(l) || COLOR_NAME[l] || ['permanent', 'token', 'colorless', 'multicolor', 'multicolored', 'monocolor', 'monocolored', 'card'].includes(l)) return true;
  if (l.endsWith('source') && COLOR_NAME[l.slice(0, -6)]) return true;
  return !isUnknownTypeWord(l);
}
function looksLikeProp(t: string): boolean {
  return /^(Triggered|Defined|Remembered|Chosen|Targeted|Enchanted|Equipped|Imprinted|Exiled|Sacrificed|Discarded|Valid|Is[A-Z]|With|Has|Dealt|Damaged|Cast|Kicked|Entered|Cycled|Paired|Haunted|Encoded)/.test(t) && !getFilterProp(t);
}

// --------------------------------------------------------------------------------------------------------------
// Property table
// --------------------------------------------------------------------------------------------------------------
const obj = (c: GameObject | PlayerId): GameObject | null => (isPlayerCand(c) ? null : c);
export { obj as asObject };

export function numArg(fc: FilterCtx, a: string): number {
  if (/^-?\d+$/.test(a)) return parseInt(a, 10);
  const src = fc.source;
  const ctx = src ? ctxForSource(fc.g, src, fc.svars) : undefined;
  if (ctx) {
    ctx.controller = fc.controller;
    if (fc.x !== undefined) ctx.x = fc.x;
    if (fc.scratch) ctx.scratch = fc.scratch;
    if (fc.targets) ctx.targets = fc.targets;
    if (fc.remembered) ctx.remembered = fc.remembered;
    if (fc.event) ctx.event = fc.event;
    const v = evalValue(ctx, a);
    return typeof v === 'number' ? v : parseInt(String(v), 10) || 0;
  }
  const sv = fc.svars[a];
  return sv && /^-?\d+$/.test(sv) ? parseInt(sv, 10) : 0;
}
export function cmp(op: string, left: number, right: number): boolean {
  switch (op) {
    case 'GE': return left >= right;
    case 'LE': return left <= right;
    case 'EQ': return left === right;
    case 'NE': return left !== right;
    case 'GT': return left > right;
    case 'LT': return left < right;
  }
  return false;
}

const attachedNow = (fc: FilterCtx, x: GameObject, host: string): boolean => x.attachedTo === host || (x.attachedTo === undefined && x.lastAttachedTo === host && !fc.g.s.objects[host]);
function chosenCardMatch(fc: FilterCtx, c: GameObject | PlayerId): boolean {
  const o = obj(c);
  if (!o) return false;
  const marks = (fc.remembered ?? []).filter((x) => x.startsWith('ch:'));
  if (marks.length) return marks.includes('ch:' + o.id);
  return !!fc.source && (fc.source.chosen.card === o.id || !!fc.source.chosen.cards?.includes(o.id));
}
export function registerCoreFilterProps(): void {
  const r = registerFilterProp;
  r('YouCtrl', (fc, c) => { const o = obj(c); return o ? o.controller === fc.controller : c === fc.controller; });
  r('YouDontCtrl', (fc, c) => { const o = obj(c); return o ? o.controller !== fc.controller : c !== fc.controller; });
  r('OppCtrl', (fc, c) => { const o = obj(c); return o ? o.controller !== fc.controller : c !== fc.controller; });
  r('YouOwn', (fc, c) => { const o = obj(c); return o ? o.owner === fc.controller : c === fc.controller; });
  r('OppOwn', (fc, c) => { const o = obj(c); return o ? o.owner !== fc.controller : c !== fc.controller; });
  r('You', (fc, c) => (isPlayerCand(c) ? c === fc.controller : false));
  r('Opponent', (fc, c) => (isPlayerCand(c) ? c !== fc.controller : false));
  r('Other', (fc, c) => { const o = obj(c); return o ? !fc.selfIds.includes(o.id) : c !== fc.controller; });
  // Bone Rattler
  r('Self', (fc, c) => {
    const o = obj(c); if (!o) return false;
    if (fc.selfIds.includes(o.id)) return true;
    let cur: string | undefined = o.id;
    for (let hop = 0; hop < 6 && cur; hop++) {
      const e: { id: string; oldId?: string } | undefined = fc.g.s.turnInfo.entered.find((x) => x.id === cur);
      cur = e?.oldId;
      if (cur && fc.selfIds.includes(cur)) return true;
    }
    return false;
  });
  r('tapped', (_fc, c) => !!obj(c)?.tapped);
  r('untapped', (_fc, c) => { const o = obj(c); return !!o && !o.tapped; });
  r('Token', (_fc, c) => !!obj(c)?.isToken);
  r('nonToken', (_fc, c) => { const o = obj(c); return !!o && !o.isToken; });
  r('token', (_fc, c) => !!obj(c)?.isToken);
  r('tokenCreated', (_fc, c) => !!obj(c)?.isToken);
  r('nonBasic', (fc, c) => { const o = obj(c); return !!o && !charsOf(fc, o).supertypes.includes('Basic'); });
  r('Basic', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).supertypes.includes('Basic'); });
  r('Legendary', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).supertypes.includes('Legendary'); });
  r('nonLegendary', (fc, c) => { const o = obj(c); return !!o && !charsOf(fc, o).supertypes.includes('Legendary'); });
  r('Snow', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).supertypes.includes('Snow'); });
  r('attacking', (fc, c) => { const o = obj(c); return !!o && (!!o.special?.lkiAttacking || !!fc.g.s.combat?.attackers.some((a) => a.id === o.id)); });
  r('Attacking', (fc, c) => { const o = obj(c); return !!o && (!!o.special?.lkiAttacking || !!fc.g.s.combat?.attackers.some((a) => a.id === o.id)); });
  r('blocking', (fc, c) => { const o = obj(c); return !!o && (!!o.special?.lkiBlocking || (fc.g.s.combat?.blocks[o.id]?.length ?? 0) > 0); });
  r('blocked', (fc, c) => { const o = obj(c); return !!o && !!fc.g.s.combat?.attackers.find((a) => a.id === o.id)?.blocked; });
  r('unblocked', (fc, c) => { const o = obj(c); return !!o && !!fc.g.s.combat?.attackers.find((a) => a.id === o.id && !a.blocked); });
  r('attackingYou', (fc, c) => { const o = obj(c); return !!o && !!fc.g.s.combat?.attackers.find((a) => a.id === o.id && a.defender === fc.controller); });
  for (const k of ['attackingYouOrYourPW', 'attackingYouOrYourPWLKI']) r(k, (fc, c) => { const o = obj(c); return !!o && !!fc.g.s.combat?.attackers.find((a) => a.id === o.id && a.defender === fc.controller); });
  r('enchanted', (fc, c) => { const o = obj(c); return !!o && fc.g.inZone('battlefield').some((x) => attachedNow(fc, x, o.id) && charsOf(fc, x).subtypes.includes('Aura')); });
  r('equipped', (fc, c) => { const o = obj(c); return !!o && fc.g.inZone('battlefield').some((x) => attachedNow(fc, x, o.id) && charsOf(fc, x).subtypes.includes('Equipment')); });
  r('EnchantedBy', (fc, c) => { if (isPlayerCand(c)) return !!fc.source && fc.source.attachedTo === c; const o = obj(c); const src = fc.source; return !!o && !!src && (src.attachedTo === o.id || (src.lastAttachedTo === o.id && !fc.g.s.objects[o.id])); });
  r('EquippedBy', (fc, c) => { const o = obj(c); const src = fc.source; return !!o && !!src && (src.attachedTo === o.id || (src.lastAttachedTo === o.id && !fc.g.s.objects[o.id])); });
  r('Enchanting', (fc, c) => { const o = obj(c); const src = fc.source; return !!o && !!src && o.attachedTo === src.id; });
  r('Equipping', (fc, c) => { const o = obj(c); const src = fc.source; return !!o && !!src && o.attachedTo === src.id; });
  r('AttachedTo', (fc, c) => { const o = obj(c); const src = fc.source; return !!o && !!src && o.attachedTo === src.id; });
  const remKey = (c: GameObject | PlayerId) => (isPlayerCand(c) ? 'p:' + c : c.id);
  // Dihada, Binder of Wills
  const isRemembered = (fc: FilterCtx, c: GameObject | PlayerId): boolean => {
    if (!fc.remembered?.length) return false;
    let cur: string | undefined = remKey(c);
    for (let hop = 0; hop < 6 && cur; hop++) {
      if (fc.remembered.includes(cur)) return true;
      const id: string = cur;
      cur = fc.g.s.turnInfo.entered.find((x) => x.id === id)?.oldId;
    }
    return false;
  };
  r('IsRemembered', (fc, c) => isRemembered(fc, c));
  r('IsNotRemembered', (fc, c) => !isRemembered(fc, c));
  // Dino DNA
  r('IsImprinted', (fc, c) => !!(fc.imprinted ?? fc.source?.imprinted)?.includes(remKey(c)));
  r('ChosenCard', (fc, c) => chosenCardMatch(fc, c));
  r('ChosenCardStrict', (fc, c) => chosenCardMatch(fc, c));
  r('EffectSource', (fc, c) => { const o = obj(c); return !!o && fc.selfIds.includes(o.id); });
  // Atraxa, Grand Unifier
  const ofChosenType = (fc: FilterCtx, o: GameObject) => { const t = fc.source?.chosen.type; const ch = charsOf(fc, o); return !!t && (ch.subtypes.includes(t) || ch.types.includes(t.toLowerCase())); };
  r('IsNotChosenType', (fc, c) => { const o = obj(c); return !!o && !!fc.source?.chosen.type && !ofChosenType(fc, o); });
  r('ChosenType', (fc, c) => { const o = obj(c); return !!o && ofChosenType(fc, o); });
  r('ChosenColor', (fc, c) => { const o = obj(c); return !!o && !!fc.source?.chosen.color && charsOf(fc, o).colors.includes(fc.source.chosen.color); });
  r('ChosenPlayer', (fc, c) => isPlayerCand(c) && fc.source?.chosen.player === c);
  r('targetedBy', (fc, c) => {
    const o = obj(c);
    if (!o) return false;
    const it = fc.source ? fc.g.s.stack.find((x) => x.sourceId === fc.source!.id || x.id === fc.source!.id) : undefined;
    if (it && Object.values(it.targets).some((ts) => ts.some((t) => t.kind === 'object' && t.id === o.id))) return true;
    if (fc.allTargets && Object.values(fc.allTargets).some((ts) => ts.some((t) => t.kind === 'object' && t.id === o.id))) return true;
    return !!fc.targets?.some((t) => t.kind === 'object' && t.id === o.id);
  });
  r('TargetedBy', (fc, c) => { const o = obj(c); return !!o && !!fc.targets?.some((t) => t.kind === 'object' && t.id === o.id); });
  r('IsTargeted', (fc, c) => { const o = obj(c); return !!o && !!fc.targets?.some((t) => t.kind === 'object' && t.id === o.id); });
  r('IsCommander', (_fc, c) => !!obj(c)?.commanderKey);
  r('nonCommander', (_fc, c) => { const o = obj(c); return !!o && !o.commanderKey; });
  r('DrawnThisTurn', (fc, c) => { const o = obj(c); return !!o && o.drawnTurn === fc.g.s.turn; });
  r('ThisTurnEntered', (fc, c) => { const o = obj(c); return !!o && fc.g.s.turnInfo.entered.some((e) => e.id === o.id); });
  r('summoningSick', (fc, c) => { const o = obj(c); return !!o && fc.g.s.turnStartTs[o.controller] !== undefined && o.ctrlTs > fc.g.s.turnStartTs[o.controller]; });
  r('Colorless', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).colors.length === 0; });
  r('nonColorless', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).colors.length > 0; });
  r('MultiColor', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).colors.length > 1; });
  r('MonoColor', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).colors.length === 1; });
  r('nonMultiColor', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).colors.length <= 1; });
  r('hasXCost', (fc, c) => { const o = obj(c); return !!o && (charsOf(fc, o).manaCost ?? '').includes('{X}'); });
  r('faceDown', (_fc, c) => !!obj(c)?.faceDown);
  r('faceUp', (_fc, c) => { const o = obj(c); return !!o && !o.faceDown; });
  r('Historic', (fc, c) => { const o = obj(c); if (!o) return false; const ch = charsOf(fc, o); return ch.types.includes('artifact') || ch.supertypes.includes('Legendary') || ch.subtypes.includes('Saga'); });
  r('TopLibrary', (fc, c) => { const o = obj(c); return !!o && fc.g.s.lists[o.zoneOwner]?.library.at(-1) === o.id; });
  r('withFlash', (fc, c) => { const o = obj(c); return !!o && hasKeyword(charsOf(fc, o), 'Flash'); });
  r('Chosen', (fc, c) => { if (isPlayerCand(c)) return fc.source?.chosen.player === c; const o = obj(c); return !!o && fc.source?.chosen.card === o.id; });
  r('Multicolor', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).colors.length > 1; });
  r('TriggeredPlayer', (fc, c) => isPlayerCand(c) && c === fc.eventPlayer);
  r('Activator', (fc, c) => isPlayerCand(c) && c === fc.activator);

  const num = (kind: 'power' | 'toughness' | 'cmc') => (op: string) =>
    registerFilterPropPrefix(kind + op, (fc, c, arg) => {
      const o = obj(c);
      if (!o) return false;
      const ch = charsOf(fc, o);
      const left = kind === 'power' ? ch.power : kind === 'toughness' ? ch.toughness : ch.cmc;
      if (left === null) return false;
      return cmp(op, left, numArg(fc, arg));
    });
  for (const k of ['power', 'toughness', 'cmc'] as const) for (const op of ['GE', 'LE', 'EQ', 'NE', 'GT', 'LT']) num(k)(op);
  // Bess, Soul Nourisher, Rapid Augmenter
  for (const k of ['Power', 'Toughness'] as const) for (const op of ['GE', 'LE', 'EQ', 'NE', 'GT', 'LT']) registerFilterPropPrefix('base' + k + op, (fc, c, arg) => {
    const o = obj(c);
    if (!o) return false;
    const b = baseChars(fc.g, o);
    const v = k === 'Power' ? b.power : b.toughness;
    return v !== null && cmp(op, v, numArg(fc, arg));
  });

  registerFilterPropPrefix('counters_', (fc, c, arg) => {
    // counters_GE1_P1P1
    const m = /^(GE|LE|EQ|NE|GT|LT)(\w*?)_(\w+)$/.exec(arg);
    const o = obj(c);
    if (!m || !o) return false;
    return cmp(m[1], o.counters[m[3]] ?? 0, numArg(fc, m[2] || '1'));
  });
  registerFilterPropPrefix('with', (fc, c, arg) => {
    const o = obj(c);
    if (!o) return false;
    const ch = charsOf(fc, o);
    if (arg === 'out' || arg.startsWith('out')) return false; // handled by 'without' prefix (longest wins)
    return hasKeyword(ch, arg.replace(/([a-z])([A-Z])/g, '$1 $2'));
  });
  registerFilterPropPrefix('hasKeyword', (fc, c, arg) => {
    const o = obj(c);
    return !!o && hasKeyword(charsOf(fc, o), arg.replace(/([a-z])([A-Z])/g, '$1 $2'));
  });
  registerFilterPropPrefix('without', (fc, c, arg) => {
    const o = obj(c);
    if (!o) return false;
    return !hasKeyword(charsOf(fc, o), arg.replace(/([a-z])([A-Z])/g, '$1 $2'));
  });
  const hasName = (fc: FilterCtx, o: GameObject, arg: string): boolean => {
    const c = charsOf(fc, o);
    const plain = (t: string): string => t.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
    return plain(c.name) === plain(arg) || (!!c.allCreatureNames && nameOfPlainCreature(fc.g, arg));
  };
  registerFilterPropPrefix('named', (fc, c, arg) => { const o = obj(c); return !!o && hasName(fc, o, arg); });
  registerFilterPropPrefix('notnamed', (fc, c, arg) => { const o = obj(c); return !!o && !hasName(fc, o, arg); });
  void ({} as Color);
}
registerCoreFilterProps();
