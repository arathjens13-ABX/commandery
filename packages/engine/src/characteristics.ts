import { changedFace } from './textChange.js';
import { NOT_CREATURE_TYPES } from './creatureTypes.js';
import { stepMatches } from './phases.js';
// Layered characteristic computation (CR 613; PLAN §4.1). Dependencies are not modelled (documented simplification).
// Results are memoised per state `ver` (bumped by G.touch()).
import { addImplicitTargets } from '@commandery/shared';
import { sharedKeywords } from './sharedKeywords.js';
import { renameClashes } from './abilities.js';
import type { Color, CardFace, ScriptAbility } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject, ContEffect, Mods } from './state.js';
import { parseManaCost } from './mana.js';
import { matchesFilter, filterCtxFor } from './filters.js';
import { evalValue, conditionOk, ctxForSource, UnsupportedValue } from './values.js';
import { getKeyword, keywordName, keywordArg } from './registry.js';
import { splitTop } from './util.js';

export interface Chars {
  name: string;
  manaCost: string | null;
  cmc: number;
  colors: Color[];
  supertypes: string[];
  types: string[]; // lowercased card types
  subtypes: string[];
  power: number | null;
  toughness: number | null;
  loyalty: number | null;
  defense: number | null;
  keywords: string[];
  abilities: ScriptAbility[]; // SP/AB incl. keyword-granted synthetic abilities
  triggers: ScriptAbility[];
  statics: ScriptAbility[];
  replacements: ScriptAbility[];
  svars: Record<string, string>;
  controller: string;
  text: string;
  /** which extra scripts came from effects (index start) -- informational */
  abilitiesLost: boolean;
  /** Changeling / "is every creature type" */
  allCreatureTypes?: boolean;
  faceDown: boolean;
}

export const CARD_TYPES = new Set([
  'creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'instant', 'sorcery', 'battle', 'kindred', 'tribal', 'conspiracy', 'dungeon', 'plane', 'phenomenon', 'scheme', 'vanguard',
]);
export const COLOR_NAME: Record<string, Color> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', w: 'W', u: 'U', b: 'B', r: 'R', g: 'G' };
export const COLOR_ORDER: Color[] = ['W', 'U', 'B', 'R', 'G'];

function intOrZero(s: string | undefined): number {
  if (!s) return 0;
  const n = parseInt(s, 10);
  return Number.isNaN(n) ? 0 : n;
}

export function baseChars(g: G, o: GameObject): Chars {
  const room = roomChars(g, o);
  if (room) return room;
  const face: CardFace = g.face(o);
  if (o.faceDown) {
    // FaceDownSetType$ "Land & Forest" / "Artifact & Creature & Cyberman" (Missy, Yedora): face down as something other than a 2/2
    const fdt = typeof o.special?.fdTypes === 'string' ? o.special.fdTypes.split(/\s*&\s*/).filter(Boolean) : undefined;
    const fdCard = fdt?.filter((t) => CARD_TYPES.has(t.toLowerCase())).map((t) => t.toLowerCase());
    const isCre = fdCard ? fdCard.includes('creature') : true;
    return {
      name: '', manaCost: null, cmc: 0, colors: [], supertypes: [], types: fdCard ?? ['creature'], subtypes: fdt ? fdt.filter((t) => !CARD_TYPES.has(t.toLowerCase())) : [],
      power: isCre ? (typeof o.special?.fdPower === 'number' ? o.special.fdPower : 2) : null, toughness: isCre ? (typeof o.special?.fdToughness === 'number' ? o.special.fdToughness : 2) : null,
      loyalty: null, defense: null, keywords: o.cloaked || face.keywords.some((k) => keywordName(k) === 'Disguise') ? ['Ward:2'] : [], abilities: [], triggers: [], statics: [], replacements: [], svars: {}, controller: o.controller,
      text: '', abilitiesLost: true, faceDown: true,
    };
  }
  // Prototype (702.160): cast prototyped, it has the prototype mana cost, power and toughness (and the colors of that cost)
  let proto: { cost: string; p: string; t: string } | undefined;
  if (o.cast?.alt === 'prototype' && (o.zone === 'stack' || o.zone === 'battlefield')) {
    const k = face.keywords.find((x) => keywordName(x) === 'Prototype');
    if (k) { const [cost, p, t] = keywordArg(k).split(':'); proto = { cost, p, t }; }
  }
  const pc = parseManaCost(proto ? proto.cost : face.manaCost);
  const res: Chars = {
    name: face.name,
    manaCost: proto ? proto.cost : face.manaCost,
    cmc: pc.cmc,
    colors: proto ? (['W', 'U', 'B', 'R', 'G'] as const).filter((col) => new RegExp(`\\b${col}\\b|${col}/|/${col}`).test(proto!.cost)) as typeof face.colors : [...face.colors],
    supertypes: [...face.types.supertypes],
    types: face.types.cardTypes.map((t) => t.toLowerCase()),
    subtypes: [...face.types.subtypes],
    power: face.power !== undefined ? intOrZero(face.power) : null,
    toughness: face.toughness !== undefined ? intOrZero(face.toughness) : null,
    loyalty: face.loyalty !== undefined ? intOrZero(face.loyalty) : null,
    defense: face.defense !== undefined ? intOrZero(face.defense) : null,
    keywords: [...face.keywords],
    abilities: [...face.abilities],
    triggers: [...face.triggers],
    statics: [...face.statics],
    replacements: [...face.replacements],
    svars: { ...face.svars },
    controller: o.controller,
    text: face.oracle,
    abilitiesLost: false,
    faceDown: false,
  };
  if (proto) { res.power = intOrZero(proto.p); res.toughness = intOrZero(proto.t); }
  // a prepared creature with a prepare spell: casting a copy of that spell is offered as an action (cast.ts CastPrepared)
  if (o.special?.prepared && o.zone === 'battlefield') {
    const d = g.def(o);
    const spell = d && d.layout === 'prepare' ? d.faces[d.faces.length - 1] : undefined;
    if (spell) {
      const sorcery = !spell.types.cardTypes.includes('Instant');
      const ab = parseInlineScript(`AB$ CastPrepared | Cost$ 0 |${sorcery ? ' SorcerySpeed$ True |' : ''} SpellDescription$ Cast a copy of ${spell.name} (prepared)`, 'AB');
      if (ab) res.abilities.push(ab);
    }
  }
  return res;
}

/** A Room on the battlefield (709.5): the characteristics of its unlocked doors together, plus "unlock" special actions for the locked
 *  ones (pay that door's mana cost, as a sorcery). */
function roomChars(g: G, o: GameObject): Chars | null {
  if (o.zone !== 'battlefield' || o.faceDown || o.copyFace || o.token) return null;
  const d = g.def(o);
  if (!d || d.faces.length !== 2 || !d.faces.every((f) => f.types.subtypes.includes('Room'))) return null;
  const v = o.special?.doors;
  const open = typeof v === 'string' && v.length ? v.split(',').map((x) => parseInt(x, 10)) : [o.faceIndex];
  const faces = open.map((i) => d.faces[i]).filter(Boolean);
  const base = { ...o, faceIndex: open[0] ?? 0, special: { ...(o.special ?? {}), doors: '' } } as GameObject;
  const c = baseChars(g, { ...base, zone: 'exile' } as GameObject);
  c.controller = o.controller;
  for (const f of faces.slice(1)) {
    c.name = `${c.name} // ${f.name}`;
    const pc = parseManaCost(f.manaCost);
    c.cmc += pc.cmc;
    for (const col of f.colors) if (!c.colors.includes(col)) c.colors.push(col);
    c.keywords.push(...f.keywords); c.abilities.push(...f.abilities); c.triggers.push(...f.triggers); c.statics.push(...f.statics); c.replacements.push(...f.replacements);
    Object.assign(c.svars, f.svars);
    c.text = `${c.text}\n${f.oracle}`;
  }
  // locked doors: their "When you unlock this door" triggers still matter (they trigger as the door unlocks), so keep them
  d.faces.forEach((f, i) => {
    if (open.includes(i)) return;
    const cost = (f.manaCost ?? '').replace(/\{([^}]+)\}/g, ' $1').trim().replace(/\//g, '/') || '0';
    const ab = parseInlineScript(`AB$ UnlockDoor | Cost$ ${cost} | SorcerySpeed$ True | Door$ ${i} | SpellDescription$ Unlock ${f.name}`, 'AB');
    if (ab) c.abilities.push(ab);
    for (const t of f.triggers) if (t.api === 'UnlockDoor') { c.triggers.push(t); Object.assign(c.svars, f.svars); }
  });
  return c;
}

// ---------------------------------------------------------------------------------------------------------------
interface EffInst {
  ts: number;
  controller: string;
  source?: GameObject;
  mods: Mods;
  /** static line (for Affected$ filter evaluation) */
  st?: ScriptAbility;
  svars?: Record<string, string>;
  explicit?: ContEffect;
  active?: boolean;
  evaluating?: boolean;
  cda?: boolean;
}
interface EffCache {
  list: EffInst[];
}

function gatherEffects(g: G): EffInst[] {
  const cached = g.effectCache as EffCache | null;
  if (cached) return cached.list;
  const list: EffInst[] = [];
  const cache: EffCache = { list };
  g.effectCache = cache;
  const s = g.s;
  for (const e of s.effects) {
    list.push({ ts: e.ts, controller: e.controller, source: e.source ? s.objects[e.source] : undefined, mods: e.mods, explicit: e, active: true });
  }
  const scan = (o: GameObject) => {
    if (o.phasedOut || o.faceDown) return;
    // statics come from the printed face plus script lines granted by effects (addScripts kind 'S')
    const face = g.face(o);
    for (const st of face.statics) {
      if (st.api !== 'Continuous' || !worksFrom(o, st.params)) continue;
      list.push(instFromStatic(g, o, st, face.svars));
      // "STATION 6+ ... Artifact creatures you control have flying": a static the permanent grants itself carries its own
      // continuous effect too, under the same condition (Station$, Condition$, IsPresent$ ...)
      if (st.params.AddStaticAbility && (st.params.AffectedDefined === 'Self' || st.params.Affected === 'Card.Self')) {
        const cond: Record<string, string> = {};
        for (const k of ['Station', 'TopCardOfLibraryIs', 'Condition', 'CheckSVar', 'SVarCompare', 'CheckSecondSVar', 'SecondSVarCompare', 'IsPresent', 'IsPresent2', 'PresentCompare', 'PresentCompare2', 'PresentZone', 'PresentPlayer']) if (st.params[k] !== undefined) cond[k] = st.params[k];
        for (const nm of st.params.AddStaticAbility.split(/\s*&\s*/)) {
          const sub = face.svars[nm] ? parseInlineScript(face.svars[nm], 'S') : null;
          if (sub && sub.api === 'Continuous' && !Object.keys(cond).some((k) => sub.params[k] !== undefined)) list.push(instFromStatic(g, o, { ...sub, params: { ...sub.params, ...cond } }, face.svars));
        }
      }
    }
    // continuous statics a printed keyword stands for (living metal); granted keywords can't add layer effects here
    for (const k of face.keywords) {
      const impl = getKeyword(keywordName(k));
      if (!impl?.statics) continue;
      for (const x of impl.statics(g, o, keywordArg(k))) if (x.st.api === 'Continuous' && worksFrom(o, x.st.params)) list.push(instFromStatic(g, o, x.st, { ...face.svars, ...x.svars }));
    }
    for (const e of s.effects) {
      if (!e.mods.addScripts) continue;
      const affects = e.objs ? e.objs.includes(o.id) : false;
      if (!affects) continue;
      for (const sc of e.mods.addScripts) if (sc.kind === 'S' && sc.ab.api === 'Continuous') list.push(instFromStatic(g, o, sc.ab, sc.svars));
    }
  };
  for (const id of s.battlefield) {
    const o = s.objects[id];
    if (o) scan(o);
  }
  for (const p of s.seatOrder) for (const id of s.lists[p].command) {
    const o = s.objects[id];
    if (o) scan(o);
  }
  // "As long as Anger is in your graveyard ...": statics that name another zone as the one they work from
  for (const p of s.seatOrder) for (const z of ['graveyard', 'hand', 'exile'] as const) for (const id of s.lists[p][z]) {
    const o = s.objects[id];
    if (!o || o.faceDown) continue;
    const face = g.face(o);
    for (const st of face.statics) if (st.api === 'Continuous' && st.params.EffectZone && st.params.CharacteristicDefining !== 'True' && st.params.EffectZone.toLowerCase().split(',').includes(z)) list.push(instFromStatic(g, o, st, face.svars));
  }
  return list;
}

/**
 * A card in the command zone is not on the battlefield: a commander's anthem does nothing from there unless the line
 * says it works there (eminence: EffectZone$ Battlefield,Command). Planes, schemes and emblem-like objects live there,
 * and characteristic-defining abilities work in every zone.
 */
function worksFrom(o: GameObject, p: Record<string, string>): boolean {
  if (o.zone !== 'command' || o.variant || o.isToken || p.CharacteristicDefining === 'True') return true;
  const zones = (p.EffectZone ?? 'Battlefield').toLowerCase().split(',').map((z) => z.trim());
  return zones.includes('command') || zones.includes('all');
}
/** "Phases$ Main1,Main2" / "End of Turn" on a continuous static (Scotty, Zurgo): only during those steps. */
function instFromStatic(g: G, o: GameObject, st: ScriptAbility, svars: Record<string, string>): EffInst {
  const p = st.params;
  const mods: Mods = {};
  const ctxFor = () => ctxForSource(g, o, svars);
  const num = (k: string): number | undefined => {
    const v = p[k];
    if (v === undefined) return undefined;
    const n = evalValue(ctxFor(), v);
    return typeof n === 'number' ? n : parseInt(String(n), 10) || 0;
  };
  // Evaluate lazily where values may depend on the board: store expressions and evaluate at apply time (see applyInst).
  if (p.AddPower !== undefined) mods.addPowerExpr = p.AddPower;
  if (p.AddToughness !== undefined) mods.addToughnessExpr = p.AddToughness;
  if (p.SetPower !== undefined) (mods as Mods & { setPowerExpr?: string }).setPowerExpr = p.SetPower;
  if (p.SetToughness !== undefined) (mods as Mods & { setToughnessExpr?: string }).setToughnessExpr = p.SetToughness;
  if (p.AddKeyword) mods.addKeywords = p.AddKeyword.split(/\s*&\s*/).map((s) => s.trim()).filter(Boolean);
  // "has soulshift X, where X is the number of Spirits you control" (Kodama of the Center Tree)
  if (p.CalcKeywordN !== undefined) { const n = num('CalcKeywordN') ?? 0; mods.addKeywords = mods.addKeywords?.map((k) => k.replace(/:N$/, `:${n}`)); }
  if (p.KeywordDefined) mods.addKeywords = mods.addKeywords?.map((k) => k.replace('EachCMCAmongDefined', `EachCMCAmong:${p.KeywordDefined}`));
  if (p.RemoveKeyword) mods.removeKeywords = p.RemoveKeyword.split(/\s*&\s*/).map((s) => s.trim());
  if (p.RemoveAllAbilities === 'True') mods.removeAllAbilities = true;
  if (p.RemoveNonManaAbilities === 'True') mods.removeNonMana = true;
  if (p.SetName) mods.setName = p.SetName;
  if (p.AddType) {
    const items = p.AddType.split(/\s*&\s*/).flatMap((s) => {
      s = s.trim();
      // Omo, Queen of Vesuva: "every land type" (CR 205.3i)
      if (s === 'AllBasicLandType') return ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
      if (s === 'AllNonBasicLandType') return ['Desert', 'Gate', 'Lair', 'Locus', 'Cave', 'Sphere', 'Mine', 'Power-Plant', 'Tower', 'Town', "Urza's"];
      return [s];
    });
    mods.addTypes = items.filter((t) => CARD_TYPES.has(t.toLowerCase())).map((t) => t.toLowerCase());
    mods.addSubtypes = items.filter((t) => !CARD_TYPES.has(t.toLowerCase()) && t !== 'ChosenType' && t !== 'ChosenType2');
    if (items.includes('ChosenType') && o.chosen.type) mods.addSubtypes.push(o.chosen.type);
    if (items.includes('ChosenType2') && o.chosen.type2) mods.addSubtypes.push(o.chosen.type2);
  }
  if (p.RemoveType) {
    const items = p.RemoveType.split(/\s*&\s*/).map((s) => s.trim());
    mods.removeTypes = items.filter((t) => CARD_TYPES.has(t.toLowerCase())).map((t) => t.toLowerCase());
    // "except it isn't legendary" (Aeve's storm copies)
    if (items.includes('Legendary')) mods.removeSupertypes = ['Legendary'];
    mods.removeSubtypes = items.filter((t) => !CARD_TYPES.has(t.toLowerCase()));
  }
  if (p.RemoveCreatureTypes === 'True') mods.removeCreatureTypes = true;
  if (p.AddAllCreatureTypes === 'True') mods.allCreatureTypes = true;
  // "it loses all other card types" (Darksteel Mutation, Kenrith's Transformation)
  if (p.RemoveCardTypes === 'True') mods.removeTypes = [...(mods.removeTypes ?? []), ...[...CARD_TYPES].filter((t) => !(mods.addTypes ?? []).includes(t))];
  if (p.RemoveLandTypes === 'True') mods.removeSubtypes = [...(mods.removeSubtypes ?? []), 'Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Power-Plant', 'Tower', 'Urza\'s', 'Cave', 'Sphere', 'Town'];
  // "is a Treasure artifact ... (loses its other artifact types)" (Minimus Containment, Swift Reconfiguration)
  if (p.RemoveArtifactTypes === 'True') mods.removeSubtypes = [...(mods.removeSubtypes ?? []), 'Equipment', 'Vehicle', 'Fortification', 'Clue', 'Food', 'Gold', 'Blood', 'Powerstone', 'Map', 'Incubator', 'Contraption', 'Attraction', 'Bobblehead', 'Junk', 'Spacecraft', 'Lander', 'Terminus'];
  // CR 305.7: SETTING a land's basic type (Blood Moon, Song of the Dryads), unlike adding one (Urborg), strips its rules-text abilities
  if (p.RemoveLandTypes === 'True' && (mods.addSubtypes ?? []).some((t) => t in BASIC_LAND_MANA)) mods.landTypeSet = true;
  if (p.CantHaveKeyword) mods.cantHaveKeywords = p.CantHaveKeyword.split(/\s*&\s*/).map((x) => x.trim());
  if (p.SetColor) mods.setColors = parseColors(p.SetColor, o);
  if (p.AddColor) mods.addColors = parseColors(p.AddColor, o);
  if (p.CantAttack) mods.cantAttack = true;
  return { ts: o.ts, controller: o.controller, source: o, mods, st, svars, cda: p.CharacteristicDefining === 'True' };
}

function parseColors(s: string, o: GameObject): Color[] {
  const out: Color[] = [];
  for (const part of s.split(/\s*[&,]\s*/)) {
    const t = part.trim().toLowerCase();
    if (t === 'chosencolor' && o.chosen.color) out.push(o.chosen.color);
    else if (t === 'all') out.push(...COLOR_ORDER);
    else if (COLOR_NAME[t]) out.push(COLOR_NAME[t]);
  }
  return out;
}

/** Does effect instance `e` apply to `o` given its (partial) characteristics? */
function affects(g: G, e: EffInst, o: GameObject): boolean {
  if (e.explicit) {
    const ex = e.explicit;
    if (ex.objs) return ex.objs.includes(o.id);
    if (ex.filter) {
      const src = e.source;
      const fc = filterCtxFor(g, ex.controller, src);
      return matchesFilter(fc, ex.filter, o);
    }
    return false;
  }
  const st = e.st!;
  const src = e.source!;
  // activation conditions (once per gather, memoised)
  if (e.active === undefined) {
    if (e.evaluating) return false;
    e.evaluating = true;
    try {
      e.active = conditionOk(ctxForSource(g, src, e.svars!), st.params) && stepMatches(st.params.Phases, g.s.step);
      // a source that has lost all abilities (Darksteel Mutation, Humility, Blood Moon) stops generating its static effects (Benalish Marshal, Urborg)
      if (e.active && !e.cda && !e.explicit) {
        for (const x of gatherEffects(g)) {
          if (x === e || x.evaluating || !(x.mods.removeAllAbilities || x.mods.landTypeSet) || x.source?.id === src.id) continue;
          if (affects(g, x, src)) { e.active = false; break; }
        }
      }
    } finally {
      e.evaluating = false;
    }
  }
  if (!e.active) return false;
  const p = st.params;
  const fc = filterCtxFor(g, src.controller, src);
  if (p.AffectedDefined) {
    const d = p.AffectedDefined;
    let ok = false;
    if (d === 'Self') ok = o.id === src.id;
    else if (d === 'Equipped' || d === 'Enchanted' || d === 'AttachedBy Self') ok = src.attachedTo === o.id;
    else if (d === 'Remembered') ok = src.remembered.includes(o.id);
    else if (d === 'ChosenCard') ok = src.chosen.card === o.id;
    else if (d === 'You' || d === 'Player') return false;
    else ok = o.id === src.id;
    if (!ok) return false;
    if (p.Affected && p.Affected !== 'Card.Self') return matchesFilter(fc, p.Affected, o);
    return true;
  }
  const spec = p.Affected ?? 'Card.Self';
  // statics on the battlefield normally only affect the battlefield, unless AffectedZone says otherwise
  // "As long as Grist isn't on the battlefield, it's a 1/1 Insect creature": ExcludeZone$ names where it does NOT apply
  if (p.ExcludeZone && p.ExcludeZone.split(',').map((z) => z.trim().toLowerCase()).includes(o.zone)) return false;
  const zone = p.AffectedZone ?? (p.ExcludeZone ? 'All' : 'Battlefield');
  if (zone !== 'All' && !zone.split(',').map((z) => z.trim().toLowerCase()).includes(o.zone)) return false;
  return matchesFilter(fc, spec, o);
}

/** GainsValidAbilities$: "all loyalty abilities of ...", "... activated abilities that aren't mana abilities". */
function gainable(ab: ScriptAbility, spec: string | undefined): boolean {
  const want = /^Activated\.(!)?(Loyalty|ManaAbility)$/.exec(spec ?? '');
  if (!want) return true;
  const is = want[2] === 'Loyalty' ? ab.params.Planeswalker === 'True' || /Counter<\d+\/LOYALTY>/.test(ab.params.Cost ?? '') : ab.api === 'Mana';
  return is !== !!want[1];
}
function gainAbilitiesOf(g: G, e: EffInst, o: GameObject, c: Chars, p: Record<string, string>): void {
  const src = e.source;
  const pool: GameObject[] = [];
  const add = (x: GameObject | undefined) => { if (x && x.id !== o.id && x.cardId && !pool.includes(x)) pool.push(x); };
  const look = (id: string) => g.obj(id) ?? g.s.lki[id]?.obj;
  if (p.GainsAbilitiesOfDefined) {
    const d = p.GainsAbilitiesOfDefined;
    if (d === 'Self') add(src);
    else if (d === 'ChosenCard') { if (src?.chosen.card) add(look(src.chosen.card)); }
    else if (/^Remembered/.test(d)) for (const id of e.explicit?.st?.remembered ?? src?.remembered ?? []) { if (!id.startsWith('p:')) add(look(id)); }
    else if (d === 'Imprinted') for (const id of src?.imprinted ?? []) add(look(id));
    else if (d === 'ExiledWith' && src) { const fc = filterCtxFor(g, src.controller, src); for (const x of g.inZone('exile')) if (matchesFilter(fc, 'Card.ExiledWithSource', x)) add(x); }
  } else if (src) {
    const zones = (p.GainsAbilitiesOfZones ?? 'Battlefield').split(',').map((z) => z.trim().toLowerCase()) as GameObject['zone'][];
    const fc = filterCtxFor(g, src.controller, src);
    fc.imprinted = src.imprinted;
    const spec = p.GainsAbilitiesOf ?? p.GainsTriggerAbsOf;
    for (const z of zones) for (const x of g.inZone(z)) if (x.id !== o.id && matchesFilter(fc, spec, x)) add(x);
  }
  for (const x of pool) {
    const f = g.face(x);
    if (p.GainsAbilitiesOf || p.GainsAbilitiesOfDefined) for (const ab of f.abilities) if (ab.kind === 'AB' && gainable(ab, p.GainsValidAbilities) && !c.abilities.some((a) => a.raw === ab.raw)) {
      const got = grant(c, ab, f.svars, x.id);
      // "activate each of those abilities only once each turn" (Mairsil)
      c.abilities.push(p.GainsAbilitiesLimitPerTurn ? { ...got, params: { ...got.params, ActivationLimit: p.GainsAbilitiesLimitPerTurn } } : got);
    }
    if (p.GainsTriggerAbsOf) for (const t of f.triggers) if (!c.triggers.some((a) => a.raw === t.raw)) c.triggers.push(grant(c, t, f.svars, x.id));
  }
}

const COLOR_WORD: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
function applyInstLayerPart(g: G, e: EffInst, o: GameObject, c: Chars, layer: string): void {
  const m = e.mods as Mods & { setPowerExpr?: string; setToughnessExpr?: string };
  const ev = (expr: string): number => {
    // "AddPower$ AffectedX" (Coat of Arms, Alpha Status): the SVar is evaluated from the point of view of the affected creature
    const src = /^[+-]?AffectedX$/.test(expr) ? o : e.source ?? o;
    try {
      const v = evalValue(ctxForSource(g, src, e.svars ?? (e.source ?? o) ? (e.svars ?? g.face(e.source ?? o).svars) : {}), expr);
      return typeof v === 'number' ? v : parseInt(String(v), 10) || 0;
    } catch (err) {
      if (err instanceof UnsupportedValue) return 0; // characteristics never throw: unknown expressions read 0 outside resolution (REGISTRY rule 7)
      throw err;
    }
  };
  switch (layer) {
    case 'copy':
      if (m.copyFace) {
        const f = o.textMods || o.textBox ? changedFace(g.s, o, m.copyFace) : m.copyFace;
        const pc = parseManaCost(f.manaCost);
        c.name = f.name; c.manaCost = f.manaCost; c.cmc = pc.cmc; c.colors = [...f.colors];
        c.supertypes = [...f.types.supertypes]; c.types = f.types.cardTypes.map((t) => t.toLowerCase()); c.subtypes = [...f.types.subtypes];
        c.power = f.power !== undefined ? intOrZero(f.power) : null; c.toughness = f.toughness !== undefined ? intOrZero(f.toughness) : null;
        c.keywords = [...f.keywords]; c.abilities = [...f.abilities]; c.triggers = [...f.triggers]; c.statics = [...f.statics];
        c.replacements = [...f.replacements]; c.svars = { ...f.svars }; c.text = f.oracle;
      }
      break;
    case 'type':
      if (m.setName) c.name = m.setName;
      if (m.removeCreatureTypes) { c.subtypes = c.subtypes.filter((t) => !isCreatureSubtype(t, c)); c.allCreatureTypes = false; }
      if (m.allCreatureTypes) c.allCreatureTypes = true;
      if (m.removeSupertypes) c.supertypes = c.supertypes.filter((t) => !m.removeSupertypes!.includes(t));
      if (m.removeTypes) c.types = c.types.filter((t) => !m.removeTypes!.includes(t));
      // no longer a creature: its creature types go too (Song of the Dryads makes a Forest land, not a Bear Forest)
      if (m.removeTypes && !c.types.includes('creature')) c.subtypes = c.subtypes.filter((t) => !isCreatureSubtype(t, c));
      if (m.removeSubtypes) c.subtypes = c.subtypes.filter((t) => !m.removeSubtypes!.includes(t));
      if (m.addTypes) for (const t of m.addTypes) if (!c.types.includes(t)) c.types.push(t);
      if (m.addSubtypes) for (const t of m.addSubtypes) if (!c.subtypes.includes(t)) c.subtypes.push(t);
      if (m.landTypeSet && c.types.includes('land')) {
        c.keywords = []; c.abilities = []; c.triggers = []; c.statics = []; c.replacements = []; c.abilitiesLost = true; c.text = '';
      }
      break;
    case 'color':
      if (m.setColors) c.colors = [...m.setColors];
      if (m.addColors) for (const col of m.addColors) if (!c.colors.includes(col)) c.colors.push(col);
      break;
    case 'ability':
      if (m.removeAllAbilities) {
        c.keywords = []; c.abilities = []; c.triggers = []; c.statics = []; c.replacements = []; c.abilitiesLost = true; c.text = '';
      }
      // "All lands lose all abilities except mana abilities." (Blood Sun)
      if (m.removeNonMana) { c.keywords = []; c.abilities = c.abilities.filter((a) => a.api === 'Mana' || a.api === 'ManaReflected'); c.triggers = []; c.statics = []; c.replacements = []; }
      if (m.removeAbilityRaw) c.abilities = c.abilities.filter((a) => !m.removeAbilityRaw!.includes(a.raw));
      if (m.removeKeywords) {
        c.keywords = c.keywords.filter((k) => !m.removeKeywords!.some((r) => r === 'All' || r.toLowerCase() === k.toLowerCase() || r.toLowerCase() === keywordName(k).toLowerCase()));
      }
      const sp = e.st?.params;
      const addKw = m.addKeywords && sp?.SharedKeywordsZone ? sharedKeywords(g, e.controller, e.source, e.svars, m.addKeywords, sp.SharedKeywordsZone, sp.SharedRestrictions ?? 'Card') : m.addKeywords;
      // "protection from the last chosen color" (Sanctuary Blade): the color chosen by the card granting it, not the one receiving it
      const picked = addKw?.some((k) => k.includes('ChosenColor')) && e.source?.chosen.color;
      const kwList = addKw && picked ? addKw.map((k) => k.replaceAll('Card.ChosenColor', `Card.${COLOR_WORD[picked]}`)) : addKw;
      if (kwList) for (const k of kwList) if (k === 'Cascade' || !c.keywords.some((x) => x.toLowerCase() === k.toLowerCase())) c.keywords.push(k);
      if (m.gainedAbilities) {
        for (const ab of m.gainedAbilities.abilities) if (!c.abilities.some((a) => a.raw === ab.raw)) c.abilities.push(grant(c, ab, m.gainedAbilities.svars, e.source?.id));
      }
      if (m.addScripts) {
        for (const scr of m.addScripts) {
          const sc = { ...scr, ab: grant(c, scr.ab, scr.svars, e.source?.id) };
          if (sc.kind === 'SP' || sc.kind === 'AB') c.abilities.push(withHost(sc.ab, e.source?.id, sc.svars));
          else if (sc.kind === 'T') c.triggers.push(withHost(sc.ab, e.source?.id, sc.svars));
          else if (sc.kind === 'S') c.statics.push(sc.ab);
          else if (sc.kind === 'R') c.replacements.push(sc.ab);
        }
      }
      if (e.st) {
        // AddTrigger$/AddAbility$/AddStaticAbility$ from static lines: names of SVars holding the script
        const p = e.st.params;
        const gain = (key: string, kind: 'T' | 'AB' | 'S' | 'R') => {
          if (!p[key]) return;
          for (const nm of p[key].split(/\s*&\s*/)) {
            const line = e.svars?.[nm.trim()] ?? (e.source ? g.face(e.source).svars[nm.trim()] : undefined);
            if (!line) continue;
            const parsed = parseInlineScript(line, kind);
            if (parsed) {
              const ab = grant(c, parsed, e.svars, e.source?.id);
              if (kind === 'T') c.triggers.push(withHost(ab, e.source?.id, e.svars));
              else if (kind === 'S') c.statics.push(ab);
              else if (kind === 'R') c.replacements.push(ab);
              else c.abilities.push(withHost(ab, e.source?.id, e.svars));
            }
          }
        };
        if (p.AddSVar) for (const nm of p.AddSVar.split(/\s*&\s*/)) {
          const v = e.svars?.[nm.trim()] ?? (e.source ? g.face(e.source).svars[nm.trim()] : undefined);
          if (v !== undefined && !(nm.trim() in c.svars)) c.svars[nm.trim()] = v;
        }
        gain('AddTrigger', 'T'); gain('AddAbility', 'AB'); gain('AddStaticAbility', 'S'); gain('AddReplacementEffects', 'R'); gain('AddReplacementEffect', 'R');
        // GainsAbilitiesOf$ / GainsAbilitiesOfDefined$ (Myr Welder, Quicksilver Elemental, Mairsil): all activated (and with
        // GainsTriggerAbsOf$, triggered) abilities of other cards, read from their printed faces
        if (p.GainsAbilitiesOf || p.GainsAbilitiesOfDefined || p.GainsTriggerAbsOf) gainAbilitiesOf(g, e, o, c, p);
        if (p.AddHiddenKeyword) for (const k of p.AddHiddenKeyword.split(/\s*&\s*/)) if (!c.keywords.includes(k)) c.keywords.push(k);
      }
      break;
    case 'cda':
      if (e.cda) {
        if (m.setPowerExpr !== undefined) c.power = ev(m.setPowerExpr);
        if (m.setToughnessExpr !== undefined) c.toughness = ev(m.setToughnessExpr);
      }
      break;
    case 'setpt':
      if (!e.cda) {
        if (m.setPowerExpr !== undefined) c.power = ev(m.setPowerExpr);
        if (m.setToughnessExpr !== undefined) c.toughness = ev(m.setToughnessExpr);
      }
      if (m.setPower !== undefined) c.power = m.setPower;
      if (m.setToughness !== undefined) c.toughness = m.setToughness;
      break;
    case 'modpt':
      if (m.addPower !== undefined && c.power !== null) c.power += m.addPower;
      if (m.addToughness !== undefined && c.toughness !== null) c.toughness += m.addToughness;
      if (m.addPowerExpr !== undefined && c.power !== null) c.power += ev(m.addPowerExpr);
      if (m.addToughnessExpr !== undefined && c.toughness !== null) c.toughness += ev(m.addToughnessExpr);
      break;
    case 'switch':
      if (m.switchPT && c.power !== null && c.toughness !== null) [c.power, c.toughness] = [c.toughness, c.power];
      break;
  }
}

/** Parse "Mode$ X | k$ v" / "DB$ ..." inline script text into a ScriptAbility. */
export function parseInlineScript(line: string, kind: 'T' | 'AB' | 'S' | 'R' | 'DB' | 'SP'): ScriptAbility | null {
  // a script line may miss the blank after a bar ("DigUntil |Valid$ Card": Exploratory Mission)
  const parts = splitTop(line.replace(/ \|(?=[A-Za-z]+\$)/g, ' | '), ' | ').map((x) => x.trim());
  const params: Record<string, string> = {};
  let api = '';
  let k: ScriptAbility['kind'] = kind;
  for (const part of parts) {
    const i = part.indexOf('$');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    const val = part.slice(i + 1).trim();
    if (key === 'AB' || key === 'SP' || key === 'DB') {
      k = key as ScriptAbility['kind'];
      api = val;
    } else if (key === 'Mode' && (kind === 'T' || kind === 'S')) api = val;
    else if (key === 'Event' && kind === 'R') api = val;
    else params[key] = val;
  }
  if (!api) return null;
  return addImplicitTargets({ kind: k, api, params, raw: line });
}

export function isCreatureSubtype(t: string, _c: Chars): boolean {
  return !NOT_CREATURE_TYPES.has(t.toLowerCase());
}

const LAYERS = ['copy', 'type', 'color', 'ability', 'cda', 'setpt', 'modpt', 'switch'] as const;

export function chars(g: G, o: GameObject): Chars {
  const partial = g.computing.get(o.id);
  if (partial) return partial;
  if (g.cacheVer !== g.s.ver) {
    g.charCache.clear();
    g.effectCache = null;
    g.cacheVer = g.s.ver;
  }
  const hit = g.charCache.get(o.id);
  if (hit) return hit;
  if (g.computing.size > 0) { const nested = g.nestedChars.get(o.id); if (nested) return nested; }
  const c = baseChars(g, o);
  g.computing.set(o.id, c);
  try {
    const effs = gatherEffects(g).slice();
    // a card's own characteristic-defining statics apply in every zone (604.3), not only from the battlefield
    if (o.zone !== 'battlefield' && o.zone !== 'command' && !o.faceDown) {
      const face = g.face(o);
      for (const st of face.statics) if (st.api === 'Continuous' && st.params.CharacteristicDefining === 'True' && (st.params.Affected ?? 'Card.Self') === 'Card.Self') effs.push(instFromStatic(g, o, st, face.svars));
    }
    effs.sort((a, b) => a.ts - b.ts);
    // Which effects apply: determined per layer against partially computed characteristics (rule 613.6-ish)
    // Changeling is a characteristic-defining ability (604.3): it holds before other effects look at the object's types
    if (c.keywords.includes('Changeling')) c.allCreatureTypes = true;
    const cantHave: string[] = [];
    for (const layer of LAYERS) {
      for (const e of effs) {
        if (!layerRelevant(e, layer)) continue;
        if (affects(g, e, o)) { applyInstLayerPart(g, e, o, c, layer); if (layer === 'ability' && e.mods?.cantHaveKeywords) cantHave.push(...e.mods.cantHaveKeywords); }
      }
      if (layer === 'ability') {
        // the Ring-bearer (701.54c): legendary, plus the Ring's abilities for its controller's temptation level
        const pl = o.zone === 'battlefield' ? g.s.players.find((p) => p.id === c.controller) : undefined;
        if (pl?.ringBearer === o.id && (pl.ringTempted ?? 0) > 0 && c.types.includes('creature')) {
          if (!c.supertypes.includes('Legendary')) c.supertypes.push('Legendary');
          c.keywords.push(`Ring-bearer:${Math.min(4, pl.ringTempted ?? 1)}`);
        }
        // suspected (701.60): menace and "this creature can't block"
        if (o.special?.suspected && o.zone === 'battlefield' && c.types.includes('creature')) {
          if (!c.keywords.includes('Menace')) c.keywords.push('Menace');
          c.keywords.push("CARDNAME can't block.");
        }
        // keyword counters (122.1b): a flying / deathtouch / hexproof … counter gives the permanent that keyword
        for (const [k, n] of Object.entries(o.counters)) {
          const kw = n > 0 ? KEYWORD_COUNTERS[k] : undefined;
          if (kw && !c.keywords.includes(kw)) c.keywords.push(kw);
        }
        synthesizeKeywordScripts(g, o, c); addIntrinsicLandAbilities(c);
        if (cantHave.length) c.keywords = c.keywords.filter((k) => !cantHave.some((r) => r.toLowerCase() === keywordName(k).toLowerCase()));
      }
      if (layer === 'modpt') {
        // counters (7c): +1/+1, -1/-1 and every other power/toughness counter ("P1P0" is +1/+0, "M0M2" is -0/-2)
        for (const [k, n] of Object.entries(o.counters)) {
          const m = /^([PM])(\d)([PM])(\d)$/.exec(k);
          if (!m) continue;
          if (c.power !== null) c.power += (m[1] === 'P' ? 1 : -1) * Number(m[2]) * n;
          if (c.toughness !== null) c.toughness += (m[3] === 'P' ? 1 : -1) * Number(m[4]) * n;
        }
      }
    }
    if (c.types.includes('planeswalker') && o.zone === 'battlefield') c.loyalty = o.counters['LOYALTY'] ?? 0;
    if (c.types.includes('battle') && o.zone === 'battlefield') c.defense = o.counters['DEFENSE'] ?? 0;
  } finally {
    g.computing.delete(o.id);
  }
  if (g.computing.size === 0) {
    g.nestedChars.clear();
    if (g.cacheVer === g.s.ver) g.charCache.set(o.id, c);
  } else g.nestedChars.set(o.id, c);
  return c;
}

const KEYWORD_COUNTERS: Record<string, string> = {
  FLYING: 'Flying', FIRSTSTRIKE: 'First Strike', DOUBLESTRIKE: 'Double Strike', DEATHTOUCH: 'Deathtouch', DECAYED: 'Decayed', EXALTED: 'Exalted',
  HASTE: 'Haste', HEXPROOF: 'Hexproof', INDESTRUCTIBLE: 'Indestructible', LIFELINK: 'Lifelink', MENACE: 'Menace', REACH: 'Reach', SHADOW: 'Shadow',
  TRAMPLE: 'Trample', VIGILANCE: 'Vigilance',
};

function layerRelevant(e: EffInst, layer: string): boolean {
  const m = e.mods as Mods & { setPowerExpr?: string; setToughnessExpr?: string };
  switch (layer) {
    case 'copy': return !!m.copyFace;
    case 'type': return !!(m.setName || m.allCreatureTypes || m.addTypes || m.removeTypes || m.removeSupertypes || m.addSubtypes || m.removeSubtypes || m.removeCreatureTypes);
    case 'color': return !!(m.setColors || m.addColors);
    case 'ability': return !!(m.gainedAbilities || m.addKeywords || m.removeAbilityRaw || m.removeKeywords || m.cantHaveKeywords || m.removeAllAbilities || m.removeNonMana || m.addScripts || e.st?.params.AddTrigger || e.st?.params.AddAbility || e.st?.params.AddStaticAbility || e.st?.params.AddReplacementEffects || e.st?.params.AddReplacementEffect || e.st?.params.AddHiddenKeyword || e.st?.params.AddSVar || e.st?.params.GainsAbilitiesOf || e.st?.params.GainsAbilitiesOfDefined || e.st?.params.GainsTriggerAbsOf);
    case 'cda': return !!e.cda && (m.setPowerExpr !== undefined || m.setToughnessExpr !== undefined);
    case 'setpt': return !e.cda && (m.setPower !== undefined || m.setToughness !== undefined || m.setPowerExpr !== undefined || m.setToughnessExpr !== undefined);
    case 'modpt': return m.addPower !== undefined || m.addToughness !== undefined || m.addPowerExpr !== undefined || m.addToughnessExpr !== undefined;
    case 'switch': return !!m.switchPT;
  }
  return false;
}

const BASIC_LAND_MANA: Record<string, string> = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };
/** CR 305.6: a land with a basic land type has the intrinsic "{T}: Add {X}" ability (unless an effect already gave it). */
function addIntrinsicLandAbilities(c: Chars): void {
  if (!c.types.includes('land')) return;
  for (const st of c.subtypes) {
    const col = BASIC_LAND_MANA[st];
    if (!col) continue;
    if (c.abilities.some((a) => a.params.Intrinsic === col)) continue;
    const ab = parseInlineScript(`AB$ Mana | Cost$ T | Produced$ ${col} | Intrinsic$ ${col} | SpellDescription$ Add {${col}}.`, 'AB');
    if (ab) c.abilities.push(ab);
  }
}

/** Keywords may grant synthetic activated abilities / triggers / statics (Equip, Cycling, Prowess...). */
function synthesizeKeywordScripts(g: G, o: GameObject, c: Chars): void {
  if (c.faceDown && c.keywords.length === 0) return;
  if (o.zone === 'battlefield' && o.cast?.alt === 'impending' && (o.counters.TIME ?? 0) > 0) c.types = c.types.filter((t) => t !== 'creature');
  // a granted offspring/squad cost that was paid (Zinnia): the permanent still has the linked enters ability (702.175b)
  if (o.zone === 'battlefield' && o.cast && !c.abilitiesLost) {
    const paid = [['Offspring', !!o.cast.paid?.offspring], ['Squad', !!o.cast.paid?.squad], ['Evoke', o.cast.alt === 'evoke'], ['Dash', o.cast.alt === 'dash'], ['Blitz', o.cast.alt === 'blitz'], ['Warp', o.cast.alt === 'warp'], ['Impending', o.cast.alt === 'impending']] as const;
    for (const [kw, used] of paid) if (used && !c.keywords.some((k) => keywordName(k) === kw)) c.keywords.push(kw);
    if ((o.cast.alt === 'blitz' || o.cast.alt === 'dash') && !c.keywords.includes('Haste')) c.keywords.push('Haste'); // their haste is a static gathered from printed keywords only
  }
  for (const k of c.keywords) {
    const impl = getKeyword(keywordName(k));
    if (!impl) continue;
    // "Encore:CardManaCost" / "Scavenge:CardManaCost" (Wire Surgeons, Young Deathclaws): the card's own mana cost
    const arg = keywordArg(k).replace(/\bCardManaCost\b/, (c.manaCost ?? '').replace(/\{([^}]+)\}/g, ' $1').trim() || '0');
    if (impl.abilities) for (const a of impl.abilities(g, o, arg, c)) c.abilities.push(a);
    if (impl.triggers) for (const t of impl.triggers(g, o, arg)) { c.triggers.push(grant(c, t.trigger, t.svars, 'kw')); }
    if (impl.statics) for (const t of impl.statics(g, o, arg)) { c.statics.push(grant(c, t.st, t.svars, 'kw')); }
    if (impl.replacements) for (const t of impl.replacements(g, o, arg)) { c.replacements.push(t.repl); Object.assign(c.svars, t.svars); }
  }
}

// ------------------------------------------------------------------------------------- convenience predicates
export function hasKeyword(c: Chars, name: string): boolean {
  const n = name.toLowerCase();
  return c.keywords.some((k) => keywordName(k).toLowerCase() === n || k.toLowerCase() === n);
}
export function keywordArgs(c: Chars, name: string): string[] {
  const n = name.toLowerCase();
  return c.keywords.filter((k) => keywordName(k).toLowerCase() === n).map((k) => keywordArg(k));
}
export const isCreature = (c: Chars) => c.types.includes('creature');
export const isLand = (c: Chars) => c.types.includes('land');
export const isPermanentType = (c: Chars) => c.types.some((t) => ['creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'battle'].includes(t));
export const isLegendary = (c: Chars) => c.supertypes.some((t) => t === 'Legendary');

export function cardChars(g: G, id: string): Chars | undefined {
  const o = g.s.objects[id];
  return o ? chars(g, o) : undefined;
}

/** A granted ability that names its grantor ("OriginalHost") carries that card's id. */
/** An ability another card gives this one, with that card's SVars. Names both use (TrigToken, X...) are renamed on the granted side,
 *  so each ability keeps running its own script. */
function grant(c: { svars: Record<string, string> }, ab: ScriptAbility, svars: Record<string, string> | undefined, source: string | undefined): ScriptAbility {
  if (!svars) return ab;
  const f = renameClashes({ abilities: [ab], triggers: [], statics: [], replacements: [], svars } as unknown as CardFace, c.svars, `g${source ?? ''}`);
  for (const [k, v] of Object.entries(f.svars)) if (!(k in c.svars)) c.svars[k] = v;
  return f.abilities[0];
}

function withHost<T extends { raw: string; params: Record<string, string> }>(ab: T, host: string | undefined, svars: Record<string, string> | undefined): T {
  const named = (t: string) => t.includes('OriginalHost');
  return host && (named(ab.raw) || Object.values(svars ?? {}).some(named)) ? { ...ab, params: { ...ab.params, OriginalHostId: host } } : ab;
}
