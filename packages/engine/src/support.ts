import type { CardDef, CardFace, ScriptAbility } from '@commandery/shared';
import type { SupportReport } from './api.js';
import './index-registrations.js';
import { COMMON_PARAMS, getEffect, getKeyword, getReplacement, getStatic, getTrigger, keywordName } from './registry.js';

const isCommonParam = (k: string): boolean => COMMON_PARAMS.has(k) || /^AI[A-Z]/.test(k);
import { FLASH_IF, FLASH_IF_READ } from './statics/misc.js';
import { unknownFilterParts } from './filters.js';
import { unsupportedValueKey } from './values.js';
import { parseCosts } from './costs.js';
import { parseInlineScript } from './characteristics.js';
import { damageAmountReplacer, redirectReplacer } from './replacements/damageDone.js';
import { EFFECT_STATIC_PARAMS, GAIN_PARAMS, EFFECT_PLAY_PARAMS, LIVE_LOOK_PLAY, EFFECT_ABILITY_APIS } from './effects/effect.js';
import { STATIC_EFFECT_PARAMS } from './effects/changeZone.js';
import { REPLACE_TOKEN_TYPES } from './replacements/counters.js';
import { lifeGainReplacer, millReplacer, replaceChain } from './replacements/lifeGain.js';
import { SUPPORTED_ATTRIBUTES } from './effects/attributes.js';

const CONDITIONS = new Set(['MaxSpeed', 'PlayerTurn', 'NotPlayerTurn', 'Threshold', 'Hellbent', 'Metalcraft', 'Delirium', 'Kicked', 'Kicked 1', 'Kicked 2', 'OptionalCost', 'Bargain', 'True', 'Monarch', 'Blessing', 'Night', 'Day', 'EnduringStory', 'FatefulHour', 'Evolve', 'Foretold', 'Revolt', 'Surge', 'Ferocious', 'ExtraTurn']);
const LINE_PARAMS = new Set([
  'Condition', 'CheckSVar', 'SVarCompare', 'CheckSecondSVar', 'SecondSVarCompare', 'IsPresent', 'PresentZone', 'PresentCompare', 'PresentPlayer', 'TriggerZones', 'Execute', 'TriggerDescription',
  'Description', 'Secondary', 'Static', 'NoResolvingCheck', 'ActivationLimit', 'ResolvingCheck', 'OncePerEffect', 'Optional', 'OptionalDecider', 'PlayerTurn', 'OpponentTurn',
  'ReplaceWith', 'ActiveZones', 'EffectZone', 'Layer', 'CharacteristicDefining', 'Mode', 'Event', 'AILogic', 'ValidStackSa', 'ExtraDesc', 'Origin', 'Destination', 'Duration',
  'Revolt', 'Delirium', 'Metalcraft', 'Threshold', 'Hellbent', 'TriggerController', 'LifeTotal', 'LifeAmount', 'IsPresent2', 'PresentCompare2', 'PresentZone2', 'PresentPlayer2', 'FirstTime', 'Valiant', 'ResolvedLimit', 'PresentDefined', 'Blessing',
  'IgnoreEffectCost', 'DefendingPlayerPoisoned', 'APlayerHasMostCardsInHand', 'AttackDifferentPlayers', 'NoColoredMana', 'ShuffleFromEffect', 'ShuffleBySelfControlled', 'TargetRelativeToSource', 'TargetRelativeToCause', 'TargetsValid', 'FirstTimeCrewed', 'NotThisAbility', 'CheckThirdSVar', 'ThirdSVarCompare',
]);
/** targeting.ts keeperOk */
const KEEPER_SPEC = /^Ability\.IsTargeting Player\.(hasMoreLife|withMoreCreaturesThanYou|HasCardsInGraveyard_Creature_LEY|HasCardsInHand_Card_GEY)$/;
const NOT_A_VALUE = new Set(['sVars', 'Abilities', 
  'Cost', 'SubAbility', 'Execute', 'ReplaceWith', 'Choices', 'Defined', 'ValidTgts', 'SpellDescription', 'StackDescription', 'TriggerDescription', 'Description', 'TgtPrompt', 'Mode',
  'Event', 'Origin', 'Destination', 'ChangeType', 'Type', 'KW', 'Keywords', 'Name', 'Image', 'Colors', 'Color', 'CounterType', 'Zone', 'Duration', 'SorcerySpeed',
]);
const FILTER_KEYS = /^(Valid(?![A-Za-z]*Description$)[A-Za-z]*|ChangeType|SacValid|DiscardValid|ChoiceZone|DefinedPlayer|TargetRestriction|Affected|AffectedZone|IsPresent2?|RepeatCards)$/;

function visitChain(svars: Record<string, string>, ab: ScriptAbility, out: Set<string>, seen: Set<string>, where: string): void {
  const mode = ab.kind === 'T' || ab.kind === 'S' || ab.kind === 'R';
  if (!mode) {
    const h = getEffect(ab.api);
    if (!h) out.add(`api:${ab.api}`);
    else {
      const handled = new Set(h.handledParams);
      for (const k of Object.keys(ab.params)) if (!handled.has(k) && !isCommonParam(k) && !LINE_PARAMS.has(k) && !FILTER_KEYS.test(k) && !/^(Condition|Unless|Remember|Imprint|Forget|Sub|Else|Repeat|Choose|Tgt|Target|Defined)/.test(k)) out.add(`param:${ab.api}.${k}`);
    }
    if (ab.params.Cost && !/^Mana<.+\\NumTimes>$/.test(ab.params.Cost)) for (const u of parseCosts(ab.params.Cost).unsupported) out.add(u);
    if (ab.api === 'Effect' && ab.params.Abilities && !ab.params.Abilities.split(',').every((nm) => {
      const a = svars[nm.trim()] ? parseInlineScript(svars[nm.trim()].replace(/^ST\$/, 'AB$'), 'AB') : null;
      return !!a && EFFECT_ABILITY_APIS.includes(a.api) && !parseCosts(a.params.Cost).unsupported.length;
    })) out.add('effect-abilities');
    if (ab.api === 'Effect' && ab.params.ReplacementEffects) {
      for (const nm of ab.params.ReplacementEffects.split(',').map((x) => x.trim())) {
        const line = svars[nm];
        const r = line ? parseInlineScript(line, 'R') : null;
        if (!r || !getReplacement(r.api)) { out.add(`effect-replacement:${nm}`); continue; }
        visitChain(svars, r, out, seen, where);
      }
    }
    if (ab.api === 'Effect' && ab.params.StaticAbilities) {
      for (const nm of ab.params.StaticAbilities.split(',').map((x) => x.trim())) {
        const line = svars[nm];
        const st = line ? parseInlineScript(line, 'S') : null;
        if (!st) { out.add(`effect-static:${nm}`); continue; }
        if (st.api !== 'Continuous') { if (!st.api.split(',').every((m) => getStatic(m.trim()))) out.add(`effect-static-mode:${st.api}`); continue; }
        const liveLook = (st.params.MayLookAt || (st.params.MayPlay === 'True' && /RememberedPlayer/.test(st.params.Affected ?? ''))) && /^(Hand|Library)$/.test(st.params.AffectedZone ?? '');
        const faceDownLook = st.params.MayLookAt === 'You' && st.params.Affected === 'Creature.faceDown+YouDontCtrl';
        const allowed = liveLook ? LIVE_LOOK_PLAY : faceDownLook ? ['Mode', 'Affected', 'AffectedZone', 'MayLookAt', 'Description', 'EffectZone'] : st.params.MayPlay === 'True' ? EFFECT_PLAY_PARAMS : st.params.MayLookAt === 'You' && (st.params.AffectedZone ?? 'Exile') === 'Exile' ? ['Mode', 'Affected', 'AffectedZone', 'MayLookAt', 'Description', 'EffectZone'] : (st.params.DeclaresBlockers === 'You' || st.params.DeclaresAttackers === 'You') ? ['Mode', 'Affected', 'DeclaresBlockers', 'DeclaresAttackers', 'Description', 'EffectZone'] : EFFECT_STATIC_PARAMS;
        // Quicksilver Elemental, Grell Philosopher
        const gains = st.params.GainsAbilitiesOfDefined === 'RememberedLKI' && /^(AnyType->AnyColor|Blue->AnyColor)$/.test(st.params.ManaConversion ?? 'AnyType->AnyColor');
        // Garland, Royal Kidnapper
        const crown = st.params.GainControl === 'You' && st.params.SVarCompare === 'EQ1' && /HasPropertyisMonarch$/.test(svars[st.params.CheckSVar ?? ''] ?? '') ? ['CheckSVar', 'SVarCompare'] : [];
        for (const k of Object.keys(st.params)) if (!(gains ? GAIN_PARAMS : allowed).includes(k) && !crown.includes(k)) out.add(`param:Effect.static.${k}`);
        if (st.params.MayPlay === 'True' && st.params.AddKeyword && !/^(Undaunted|Affinity:)/.test(st.params.AddKeyword)) out.add('param:Effect.static.AddKeyword');
      }
    }
  }
  if (ab.api === 'AlterAttribute') for (const at of (ab.params.Attributes ?? '').split(',').map((x) => x.trim())) if (!SUPPORTED_ATTRIBUTES.includes(at) && at !== 'Plotted') out.add(`param:AlterAttribute.${at}`);
  if (ab.api === 'ReplaceToken' && !REPLACE_TOKEN_TYPES.includes(ab.params.Type ?? 'Amount')) out.add(`param:ReplaceToken.Type.${ab.params.Type}`);
  if (ab.api === 'ChangeZone' && ab.params.StaticEffect) {
    const line = svars[ab.params.StaticEffect];
    const st = line ? parseInlineScript(line, 'S') : null;
    if (!st || st.api !== 'Continuous') out.add('param:ChangeZone.StaticEffect');
    else for (const k of Object.keys(st.params)) if (!STATIC_EFFECT_PARAMS.includes(k)) out.add(`param:ChangeZone.StaticEffect.${k}`);
    seen.add(ab.params.StaticEffect);
  }
  // Torbran, Thane of Red Fell, Furnace of Rath
  if (ab.kind === 'R' && ab.api === 'DamageDone' && ab.params.ReplaceWith) {
    if (redirectReplacer(svars, ab.params.ReplaceWith)) seen.add(ab.params.ReplaceWith);
    const sub = damageAmountReplacer(svars, ab.params.ReplaceWith);
    if (sub) {
      seen.add(ab.params.ReplaceWith);
      const r = unsupportedValueKey(sub.params.VarValue ?? 'X', svars);
      if (r) out.add(r);
    }
  }
  if (ab.kind === 'R' && (ab.api === 'GainLife' || ab.api === 'Mill' || ab.api === 'LifeReduced') && ab.params.ReplaceWith) {
    const sub = ab.api === 'Mill' ? millReplacer(svars, ab.params.ReplaceWith) : lifeGainReplacer(svars, ab.params.ReplaceWith, ab.api === 'LifeReduced' ? 'Amount' : undefined);
    if (sub) {
      seen.add(ab.params.ReplaceWith);
      const r = unsupportedValueKey(sub.params.VarValue ?? 'X', svars);
      if (r) out.add(r);
    }
  }
  for (const [k, v] of Object.entries(ab.params)) {
    if (FILTER_KEYS.test(k) && v) {
      for (const part of v.split(',').length > 1 && k === 'ValidTgts' ? [v] : [v]) for (const kind of part.startsWith('EACH ') ? part.slice(5).split(' & ') : [part]) for (const u of /^Defined\.(ValidGraveyard |(ExiledWith|Sacrificed|Untapped)$)/.test(kind) || (k === 'ValidAfterStack' && KEEPER_SPEC.test(kind)) ? [] : unknownFilterParts(kind.replace(/\bSpellAbility\.Land\b/, 'Land'))) out.add(`filter:${u}`);
    }
    if (k === 'Condition' && v && !CONDITIONS.has(v)) out.add(`condition:${v}`);
    // referenced SVar abilities
    for (const name of v.split(',')) {
      const t = name.trim();
      const sv = svars[t];
      if (sv && /^(DB|AB|SP)\$/.test(sv) && !seen.has(t) && (k === 'SubAbility' || k === 'Execute' || k === 'ReplaceWith' || k === 'Choices' || /SubAbility|Execute|Ability$|^Else|^Repeat|Fallback/.test(k))) {
        seen.add(t);
        const sub = parseInlineScript(sv, 'DB');
        if (sub) visitChain(svars, sub, out, seen, where);
        else out.add(`script:${t}`);
      }
    }
    // value expressions
    if (!NOT_A_VALUE.has(k) && !FILTER_KEYS.test(k) && v && !(k === 'CounterNum' && v === 'All' && ab.api === 'RemoveCounter') && /^[A-Za-z0-9_$+\-. /]+$/.test(v) && (v.includes('$') || svars[v.trim()] !== undefined) && !/^(DB|AB|SP|Mode|Event)\$|^ThisTurn\$ True \||^SVar:/.test(svars[v.trim()] ?? '')) {
      if (/^[A-Z][A-Za-z]+\$/.test(v) || svars[v.trim()] !== undefined) {
        const r = unsupportedValueKey(k.endsWith('Compare') ? v.replace(/^(GE|LE|EQ|NE|GT|LT)/, '') : v, svars);
        if (r) out.add(r);
      }
    }
  }
  const sc = ab.params.CheckSVar;
  if (sc) { const r = unsupportedValueKey(sc, svars); if (r) out.add(r); }
}

const wordsOf = (t: string): string[] => t.toLowerCase().match(/[a-z0-9+/-]+/g) ?? [];

/** The printed line an ability comes from */
function printedLine(f: CardFace, text: string): string {
  const own = text.replace(/CARDNAME|NICKNAME/g, f.name).trim();
  const want = new Set(wordsOf(own));
  if (!want.size) return '';
  let best = '';
  let share = 0.6;
  for (const line of f.oracle.split('\n')) {
    const has = new Set(wordsOf(line));
    const n = [...want].filter((w) => has.has(w)).length / want.size;
    if (n > share) { best = line.trim(); share = n; }
  }
  return best || (own.includes(' ') ? own : '');
}

function faceSupport(f: CardFace, out: Set<string>, stats: { ok: number; bad: number }, byHand: Set<string>): void {
  const bad = (text: string | undefined) => {
    stats.bad++;
    const line = printedLine(f, text ?? '');
    if (line) byHand.add(line);
  };
  const check = (ab: ScriptAbility, fn: (o: Set<string>) => void) => {
    const o = new Set<string>();
    fn(o);
    if (!o.size) { stats.ok++; return; }
    for (const x of o) out.add(x);
    const p = ab.params;
    bad(p.SpellDescription ?? p.TriggerDescription ?? p.Description ?? (p.Cost ? 'As an additional cost to cast this spell' : ''));
  };
  for (const k of f.keywords) {
    const n = keywordName(k);
    if (!getKeyword(n)) { out.add(`keyword:${n}`); bad(k); continue; }
    const arg = k.slice(n.length + 1);
    if (n === 'Suspend' && !/^(\d+|X):/.test(arg)) { out.add('keyword:Suspend X'); bad(n); continue; }
    if (['Buyback', 'Foretell', 'Disturb', 'Madness'].includes(n) && parseCosts(arg.split(':')[0]).unsupported.length) { out.add(`keyword:${n} cost`); bad(n); continue; }
    stats.ok++;
  }
  for (const a of f.abilities) check(a, (o) => visitChain(f.svars, a, o, new Set(), 'ability'));
  for (const t of f.triggers) {
    check(t, (o) => {
      const h = getTrigger(t.api);
      if (!h) o.add(`trigger:${t.api}`);
      else {
        const handled = new Set(h.handledParams);
        for (const k of Object.keys(t.params)) if (!handled.has(k) && !isCommonParam(k) && !LINE_PARAMS.has(k) && !FILTER_KEYS.test(k) && !/^(Condition|Unless)/.test(k)) o.add(`param:T.${t.api}.${k}`);
        for (const [k, v] of Object.entries(t.params)) if (FILTER_KEYS.test(k) && v) for (const u of unknownFilterParts(t.api === 'BecomesTarget' && k === 'ValidSource' ? v.replace(/\b(Ability|Activated|Triggered)\.(?!Backup|numTargets)/g, 'Card.') : v)) o.add(`filter:${u}`);
        if (t.params.Condition && !CONDITIONS.has(t.params.Condition)) o.add(`condition:${t.params.Condition}`);
      }
      const ex = t.params.Execute;
      const sv = ex ? f.svars[ex] : undefined;
      if (ex && sv && /^(DB|AB|SP)\$/.test(sv)) {
        const sub = parseInlineScript(sv, 'DB');
        if (sub) visitChain(f.svars, sub, o, new Set([ex]), 'trigger');
      } else if (ex) o.add(`svar:${ex}`);
      for (const c of ['CheckSVar']) if (t.params[c]) { const r = unsupportedValueKey(t.params[c], f.svars); if (r) o.add(r); }
    });
  }
  for (const s of f.statics) {
    check(s, (o) => {
      const modes = s.api.split(',').map((x) => x.trim());
      for (const m of modes) {
        const h = getStatic(m);
        if (!h) { o.add(`static:${m}`); continue; }
        const handled = new Set(h.handledParams);
        for (const k of Object.keys(s.params)) if (!handled.has(k) && !(k === 'AffectedDefined' && s.params.IgnoreEffectCost) && !isCommonParam(k) && !LINE_PARAMS.has(k) && !FILTER_KEYS.test(k) && !/^(Condition|Unless)/.test(k)) o.add(`param:S.${m}.${k}`);
      }
      for (const [k, v] of Object.entries(s.params)) {
        // Brokkos, Detective's Phoenix
        if (k === 'ValidSA' && s.params.MayPlay === 'True' && /^Spell\.(Mutate|Bestow)$/.test(v ?? '')) continue;
        if (FILTER_KEYS.test(k) && v && !(s.api === 'CantBeBeamedUp' && k === 'ValidSA') && !(s.api === 'CastWithFlash' && k === 'ValidSA' && FLASH_IF_READ.includes(v.trim()))) for (const u of unknownFilterParts(v)) o.add(`filter:${u}`);
        if (/^(AddPower|AddToughness|SetPower|SetToughness|Amount|Cost|Num)/.test(k) && v && /[$]|^[A-Za-z]+$/.test(v) && !(k === 'Cost' && /^[WUBRGCXSPQT]+$/.test(v))) { const r = unsupportedValueKey(v, f.svars); if (r) o.add(r); }
        const sv = f.svars[v];
        if (sv && /^(DB|AB|SP)\$/.test(sv) && /^Add(Trigger|Ability|Replace)|Execute/.test(k)) { const sub = parseInlineScript(sv, 'DB'); if (sub) visitChain(f.svars, sub, o, new Set([v]), 'static'); }
      }
      if (s.api === 'CastWithFlash' && FLASH_IF.test(s.params.ValidSA ?? '') && !FLASH_IF_READ.includes(s.params.ValidSA!.trim())) o.add('param:S.CastWithFlash.ValidSA');
      if (s.params.Condition && !CONDITIONS.has(s.params.Condition)) o.add(`condition:${s.params.Condition}`);
      if (s.params.MayPlay === 'True' && s.params.ValidSA && !/^Spell\.(Blitz|Bestow|Warp|Mutate)$/.test(s.params.ValidSA)) o.add('param:S.Continuous.ValidSA');
      if (s.api.includes('Continuous') && s.params.ManaConversion && !(s.params.ManaConversion === 'AnyType->AnyColor' && (s.params.GainsAbilitiesOf || s.params.GainsAbilitiesOfDefined))) o.add('param:S.Continuous.ManaConversion');
    });
  }
  for (const r of f.replacements) {
    check(r, (o) => {
      const h = getReplacement(r.api);
      if (!h) o.add(`replacement:${r.api}`);
      else {
        const handled = new Set(h.handledParams);
        for (const k of Object.keys(r.params)) if (!handled.has(k) && !isCommonParam(k) && !LINE_PARAMS.has(k) && !FILTER_KEYS.test(k) && !/^(Condition|Unless)/.test(k)) o.add(`param:R.${r.api}.${k}`);
        for (const [k, v] of Object.entries(r.params)) if (FILTER_KEYS.test(k) && v) for (const u of unknownFilterParts(v)) o.add(`filter:${u}`);
      }
      const rw = r.params.ReplaceWith;
      const sv = rw ? f.svars[rw] : undefined;
      // Torbran, Thane of Red Fell, Furnace of Rath, Boon Reflection
      const amountSub = r.api === 'DamageDone' ? damageAmountReplacer(f.svars, rw) : r.api === 'GainLife' ? lifeGainReplacer(f.svars, rw) : r.api === 'LifeReduced' ? lifeGainReplacer(f.svars, rw, 'Amount') : r.api === 'Mill' ? millReplacer(f.svars, rw) : undefined;
      const varChain = /^(RollDice|RollPlanarDice|Proliferate|Scry|CopySpell)$/.test(r.api) ? replaceChain(f.svars, rw) : undefined;
      if (varChain) { for (const st of varChain) { const u = unsupportedValueKey(st.params.VarValue ?? 'X', f.svars); if (u) o.add(u); } }
      else if (amountSub) { const u = unsupportedValueKey(amountSub.params.VarValue ?? 'X', f.svars); if (u) o.add(u); }
      else if (r.api === 'DamageDone' && redirectReplacer(f.svars, rw)) {
        // Pariah, Palisade Giant
        const next = redirectReplacer(f.svars, rw)!.params.SubAbility;
        const nsv = next ? f.svars[next] : undefined;
        if (next && nsv) { const sub = parseInlineScript(nsv, 'DB'); if (sub) visitChain(f.svars, sub, o, new Set([rw!, next]), 'replacement'); }
      }
      else if (rw && sv && /^(DB|AB|SP)\$/.test(sv)) { const sub = parseInlineScript(sv, 'DB'); if (sub) visitChain(f.svars, sub, o, new Set([rw]), 'replacement'); }
    });
  }
}

const cache = new WeakMap<CardDef, SupportReport>();

export function cardSupport(card: CardDef): SupportReport {
  const hit = cache.get(card);
  if (hit) return hit;
  const out = new Set<string>();
  const byHand = new Set<string>();
  const stats = { ok: 0, bad: 0 };
  for (const f of card.faces) {
    try { faceSupport(f, out, stats, byHand); } catch (e) { out.add('analysis:' + (e instanceof Error ? e.message.slice(0, 40) : 'error')); stats.bad++; }
  }
  const unsupported = [...out].sort();
  let level: SupportReport['level'] = 'full';
  if (unsupported.length) level = stats.ok === 0 ? 'manual' : 'partial';
  const r: SupportReport = { level, unsupported, ...(byHand.size ? { byHand: [...byHand] } : {}) };
  cache.set(card, r);
  return r;
}
