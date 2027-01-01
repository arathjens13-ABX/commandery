import { searchFate } from '../pickFate.js';
import { RestartSignal } from '../util.js';
import { queryStatic } from '../statics.js';
import { activeStatics } from '../statics.js';
import { conditionOk, compareStr } from '../values.js';
import { auraLegal } from '../sba.js';
import { addEffect } from '../effectsUtil.js';
import { enterAttacking } from '../combat.js';
import { atNextEndStep } from './combatMisc.js';
import { mostPicks, type TargetRef } from '@commandery/shared';
import { chooseCardsPrompt, describeFilter } from '../text.js';
// ChangeZone / ChangeZoneAll
import type { PlayerId, ZoneName } from '@commandery/shared';
import { registerEffect, getEffect } from '../registry.js';
import type { Ctx } from '../registry.js';
import { arriving, moveObject, releaseHeld, shuffleLibrary, simultaneous, attachTo, hasProtectionFrom, faceDownShape, type MoveOpts } from '../ops.js';
import type { GameObject, Mods } from '../state.js';
import type { G } from '../core.js';
import type { Color } from '@commandery/shared';
import { chars, parseInlineScript, CARD_TYPES, COLOR_NAME } from '../characteristics.js';
import { topSlice, type Gen } from '../util.js';
import { chainOf, svarAbility } from '../abilities.js';
import { subjects, num, chooseCards, distinctRule, slotsRule, totalRule } from './util.js';
import { matchesFilter, filterCtxFor } from '../filters.js';
import { maySearch } from '../statics/searchLock.js';
import { resolveDefined } from '../defined.js';
import { counterKey, evalNum } from '../values.js';
import type { ScriptAbility } from '@commandery/shared';
import { emit } from '../events.js';

export function staticEffectMods(ctx: Ctx, name: string): Mods | null {
  const line = ctx.svars[name];
  const st = line ? parseInlineScript(line, 'S') : null;
  if (!st || st.api !== 'Continuous') return null;
  const sp = st.params;
  const m: Mods = {};
  for (const k of Object.keys(sp)) if (!STATIC_EFFECT_PARAMS.includes(k)) return null;
  if (sp.AddType) {
    const items = sp.AddType.split(/\s*&\s*/).map((x) => x.trim());
    m.addTypes = items.filter((t) => CARD_TYPES.has(t.toLowerCase())).map((t) => t.toLowerCase());
    m.addSubtypes = items.filter((t) => !CARD_TYPES.has(t.toLowerCase()));
  }
  if (sp.RemoveCardTypes === 'True') m.removeTypes = [...CARD_TYPES].filter((t) => !(m.addTypes ?? []).includes(t));
  if (sp.SetName) m.setName = sp.SetName; // "She's a land named Moon" (Princess Yue)
  if (sp.RemoveCreatureTypes === 'True' || sp.RemoveSubTypes === 'True') m.removeCreatureTypes = true;
  const cols = (v: string) => v.split(/\s*[,&]\s*/).map((x) => COLOR_NAME[x.trim().toLowerCase()]).filter((x): x is Color => !!x);
  if (sp.AddColor) m.addColors = cols(sp.AddColor);
  if (sp.SetColor) m.setColors = cols(sp.SetColor);
  if (sp.SetPower !== undefined) m.setPower = num(ctx, st, 'SetPower', 0);
  if (sp.SetToughness !== undefined) m.setToughness = num(ctx, st, 'SetToughness', 0);
  if (sp.AddKeyword) m.addKeywords = sp.AddKeyword.split(/\s*&\s*/).map((x) => x.trim());
  if (sp.RemoveAllAbilities === 'True') m.removeAllAbilities = true;
  for (const [key, kind] of [['AddAbility', 'AB'], ['AddStaticAbility', 'S']] as const) {
    for (const nm of (sp[key] ?? '').split('&').map((x) => x.trim()).filter(Boolean)) {
      const parsed = ctx.svars[nm] ? parseInlineScript(ctx.svars[nm], kind) : null;
      if (!parsed) return null;
      (m.addScripts ??= []).push({ kind, ab: parsed, svars: ctx.svars });
    }
  }
  return m;
}
export const STATIC_EFFECT_PARAMS = ['SetName', 'RemoveSubTypes', 'Mode', 'Affected', 'AddType', 'RemoveCardTypes', 'RemoveCreatureTypes', 'AddColor', 'SetColor', 'SetPower', 'SetToughness', 'AddKeyword', 'RemoveAllAbilities', 'AddAbility', 'AddStaticAbility', 'Description', 'EffectZone'];

const ZONES: Record<string, ZoneName> = { battlefield: 'battlefield', hand: 'hand', graveyard: 'graveyard', library: 'library', exile: 'exile', stack: 'stack', command: 'command' };
const zoneOf = (s: string | undefined, d: ZoneName): ZoneName => ZONES[(s ?? '').trim().toLowerCase()] ?? d;
/** Conjurer's Closet */
const originsOf = (s: string | undefined): ZoneName[] => {
  const parts = (s ?? 'Battlefield').split(',').map((x) => x.trim());
  if (parts.some((x) => /^(all|any)$/i.test(x))) return Object.values(ZONES);
  return parts.map((x) => zoneOf(x, 'battlefield'));
};

function moveOptsFor(ctx: Ctx, ab: ScriptAbility, chooser: PlayerId): MoveOpts {
  const p = ab.params;
  const o: MoveOpts = {};
  if (p.Tapped === 'True') o.tapped = true;
  if (p.GainControl === 'True') o.controller = ctx.controller;
  else o.controller = undefined;
  if (p.LibraryPosition !== undefined) o.position = parseInt(p.LibraryPosition, 10) < 0 ? 'bottom' : 'top';
  if (p.FaceDown === 'True' || (p.ExileFaceDown === 'True' && (p.Destination ?? '').toLowerCase() === 'exile')) o.faceDown = true;
  if (p.WithCountersType) { const n = p.WithCountersAmount ? evalNum(ctx, p.WithCountersAmount) : 1; if (n > 0) o.counters = { [counterKey(p.WithCountersType)]: n }; }
  if (p.AttachAfter || chainOf(ctx.svars, ab).slice(1).some((a) => a.ab.api === 'Attach')) o.attachLater = true;
  void chooser;
  return o;
}

/** Fable of the Mirror-Breaker */
function transformedOpt(ctx: Ctx, ab: ScriptAbility, o: GameObject, dest: ZoneName, opts: MoveOpts): void {
  if (ab.params.Transformed !== 'True' || dest !== 'battlefield') return;
  const d = ctx.g.def(o);
  if (d?.layout === 'transform' && d.faces.length > 1) opts.faceIndex = 1;
}

export function* moveAll(ctx: Ctx, ab: ScriptAbility, objs: GameObject[], dest: ZoneName, chooser: PlayerId): Gen<GameObject[]> {
  const moved = yield* moveAllBatched(ctx, ab, objs, dest, chooser);
  if (dest === 'battlefield' && moved.length) {
    const became = (ctx.scratch.became ??= {}) as Record<string, string>;
    for (const e of ctx.g.s.turnInfo.entered) if (moved.some((m) => m.id === e.id) && e.oldId) became[e.oldId] = e.id;
  }
  for (const m of moved) {
    // From the Catacombs, Scroll Rack
    if (ab.params.LeaveBattlefield === 'Exile' && m.zone === 'battlefield') (m.special ??= {}).exileOnLeave = 1;
    if (ab.params.WithMayLook === 'True' && m.faceDown) (m.special ??= {}).lookBy = ctx.controller;
  }
  return moved;
}
function* moveAllBatched(ctx: Ctx, ab: ScriptAbility, objs: GameObject[], dest: ZoneName, chooser: PlayerId): Gen<GameObject[]> {
  return yield* simultaneous(ctx.g, () => moveAllInner(ctx, ab, objs, dest, chooser));
}
// CR 614.12a: Echoing Deeps, Body Double
const entersAsCopy = (g: G, o: GameObject): boolean => !o.faceDown && g.copiableFace(o).keywords.some((k) => k.startsWith('ETBReplacement:Copy'));

function* moveAllInner(ctx: Ctx, ab: ScriptAbility, objs: GameObject[], dest: ZoneName, chooser: PlayerId): Gen<GameObject[]> {
  const g = ctx.g;
  const out: GameObject[] = [];
  if (dest === 'battlefield' && objs.length > 1) objs = [...objs.filter((o) => entersAsCopy(g, o)), ...objs.filter((o) => !entersAsCopy(g, o))];
  for (const o of objs) {
    const cur = g.obj(o.id);
    if (!cur) continue;
    // CR 614.5: Pendant of Prosperity
    const rx = ctx.scratch.replacedEvent as Record<string, unknown> | undefined;
    if (rx && dest === 'battlefield' && (ctx.scratch.replacedCard as GameObject | undefined)?.id === cur.id) {
      const o2 = (rx.opts ??= {}) as MoveOpts;
      const gc = ab.params.GainControl;
      if (gc === 'True') o2.controller = ctx.controller;
      else if (gc) { const pl = resolveDefined(ctx, gc).players[0]; if (pl) o2.controller = pl; }
      if (ab.params.Tapped === 'True') rx.tapped = true;
      continue;
    }
    const opts = moveOptsFor(ctx, ab, chooser);
    opts.shape = faceDownShape(ab.params);
    // Teferi, Hero of Dominaria: third from the top
    const depth = (at: string | undefined) => (at === undefined ? 0 : evalNum(ctx, at));
    let deep = opts.position === 'bottom' ? -1 : depth(ab.params.LibraryPosition);
    let to = dest;
    // Emeria Shepherd
    let altGate = true;
    let altForced = false;
    if (ab.params.DestinationAlternative && ab.params.DestAltSVar) {
      const raw = ab.params.DestAltSVar.trim();
      altForced = raw.startsWith('MANDATORY ');
      const expr = altForced ? raw.slice('MANDATORY '.length).trim() : raw;
      let v = 0;
      try { v = evalNum(ctx, expr); } catch { v = 0; }
      altGate = ab.params.DestAltSVarCompare ? compareStr(ctx, v, ab.params.DestAltSVarCompare) : v > 0;
    }
    if (ab.params.DestinationAlternative && altGate && altForced) {
      to = zoneOf(ab.params.DestinationAlternative, dest);
      if (ab.params.LibraryPositionAlternative !== undefined) { opts.position = parseInt(ab.params.LibraryPositionAlternative, 10) < 0 ? 'bottom' : 'top'; deep = depth(ab.params.LibraryPositionAlternative); }
    } else if (ab.params.DestinationAlternative && altGate) {
      const dec = ab.params.AlternativeDecider === 'TargetedOwner' || ab.params.AlternativeDecider === 'ThisTargetedOwner' || ab.params.AlternativeDecider === 'Owner' ? cur.owner : ab.params.AlternativeDecider === 'TargetedController' ? cur.controller : (resolveDefined(ctx, ab.params.AlternativeDecider ?? 'You').players[0] ?? ctx.controller);
      const altZone = zoneOf(ab.params.DestinationAlternative, dest);
      const altPos = ab.params.LibraryPositionAlternative !== undefined ? (parseInt(ab.params.LibraryPositionAlternative, 10) < 0 ? 'bottom' : 'top') : undefined;
      const describe = (z: ZoneName, pos?: string) => (z === 'library' ? (pos !== 'bottom' && z === dest && deep > 0 ? `${['', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh'][deep] ?? `${deep + 1}th`} from the top` : `${pos ?? 'top'} of library`) : z);
      const primary = describe(dest, opts.position);
      const second = describe(altZone, altPos);
      if (primary !== second) {
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: dec, prompt: `${ctx.sourceName}: put ${g.nameOf(cur)} on the ${primary} or the ${second}?`, sourceId: cur.id, options: [{ id: 'a', label: `The ${primary}` }, { id: 'b', label: `The ${second}` }], min: 1, max: 1, cancellable: false };
        if (resp.kind === 'options' && resp.ids[0] === 'b') { to = altZone; opts.position = altPos as typeof opts.position; deep = depth(ab.params.LibraryPositionAlternative); }
      }
    }
    if (to === 'battlefield' && ab.params.AttachedTo) {
      const hosts = resolveDefined(ctx, ab.params.AttachedTo).objects.map((x) => g.obj(x.id)).filter((x): x is GameObject => !!x && x.zone === 'battlefield');
      let host: GameObject | undefined = hosts[0];
      // Reins of the Vinesteed
      if (hosts.length > 1 && /^(Creature|Permanent|Artifact|Enchantment|Land|Planeswalker)(\.|$)/.test(ab.params.AttachedTo)) {
        const resp = yield { kind: 'chooseCards', purpose: 'other', player: chooser, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: attach ${g.nameOf(cur)} to which permanent?`, pick: { does: `attach ${g.nameOf(cur)} to` }, from: hosts.map((h) => h.id), min: 1, max: 1, cancellable: false };
        if (resp.kind === 'cards' && resp.cards[0]) host = g.obj(resp.cards[0]) ?? host;
      }
      if (host) opts.attachTo = host.id;
    }
    if (to === 'battlefield' && ab.params.AttachedToPlayer) { const who = resolveDefined(ctx, ab.params.AttachedToPlayer).players[0]; if (who) opts.attachTo = who; }
    if (to === 'battlefield' && opts.controller === undefined && ab.params.Hidden === 'True') opts.controller = chooser;
    transformedOpt(ctx, ab, cur, to, opts);
    const holdHost = ab.params.Duration === 'UntilHostLeavesPlay' && to === 'exile' && ctx.source ? g.s.objects[ctx.source.id] : undefined;
    if (ab.params.Duration === 'UntilHostLeavesPlay' && to === 'exile' && (!holdHost || holdHost.zone !== 'battlefield')) continue;
    const fromZone = cur.zone;
    // Ertai's Meddling
    const spell = fromZone === 'stack' && ab.params.Imprint === 'True' && ab.params.WithCountersType ? structuredClone(g.s.stack.find((i) => i.id === cur.id && i.kind === 'spell')) : undefined;
    const striking = to === 'battlefield' && !!ab.params.Attacking && !!g.s.combat;
    const moved = yield* arriving(g, striking, () => moveObject(g, cur.id, to, opts), function* (m) {
      let prefer = ctx.scratch.returnedAttack as TargetRef | undefined;
      if (ab.params.Attacking !== 'True') {
        const r = resolveDefined(ctx, ab.params.Attacking);
        if (r.players[0]) prefer = { kind: 'player', id: r.players[0] };
        else if (r.objects[0]) prefer = { kind: 'object', id: r.objects[0].id };
      }
      yield* enterAttacking(g, m, { prefer, like: ctx.source?.id !== cur.id ? ctx.source?.id : undefined });
    });
    if (moved && to === 'library' && (ab.params.LibraryPosition !== undefined || opts.position)) placeInLibrary(g, moved.owner, [moved.id], deep);
    if (moved && spell) moved.heldSpell = spell;
    // Jadeheart Attendant: CR 702.167c
    if (moved && ab.params.Craft === 'True') { moved.linked = ((ctx.scratch.exiled ?? []) as GameObject[]).map((x) => g.s.turnInfo.entered.find((e) => e.oldId === x.id)?.id).filter((id): id is string => !!id && id !== cur.id && g.obj(id)?.zone === 'exile'); g.touch(); }
    // Parallax Wave
    if (moved && to === 'exile' && moved.zone === 'exile' && ctx.source && ctx.source.zone === 'battlefield') { const L = (ctx.source.linked ??= []); if (!L.includes(moved.id)) { L.push(moved.id); g.touch(); } }
    if (moved && holdHost && moved.zone === 'exile') { if (g.obj(holdHost.id)?.zone !== 'battlefield') yield* releaseHeld(g, `${moved.id}:${fromZone}`, '', holdHost.controller); else { const sp = (holdHost.special ??= {}); sp.holds = (sp.holds ? `${sp.holds},` : '') + `${moved.id}:${fromZone}`; g.touch(); } }
    // Curse of the Swine
    if (ab.params.RememberLKI === 'True' && cur.zone !== to && g.s.lki[cur.id]) ctx.remembered.push(cur.id);
    if (moved) {
      out.push(moved);
      // The Foretold Soldier, Ethereal Valkyrie
      if (to === 'exile' && ab.params.Foretold === 'True') { moved.foretoldTurn = g.s.turn; if (ab.params.ForetoldCost === 'True') (moved.special ??= {}).foretoldReduce = 2; g.touch(); }
      if (to === 'battlefield' && ab.params.Unearth === 'True') {
        // CR 702.84
        moved.unearthed = true;
        addEffect(g, { controller: ctx.controller, source: moved.id, duration: 'forever', objs: [moved.id], mods: { addKeywords: ['Haste'] } });
        g.s.delayed.push({
          id: ++g.s.nextMisc, controller: ctx.controller, source: moved.id, sourceName: g.nameOf(moved), mode: 'Phase', params: { Phase: 'End of Turn', TriggerDescription: 'Unearth: exile it at the beginning of the next end step.' },
          execute: { kind: 'DB', api: 'ChangeZone', params: { Defined: 'DelayTriggerRememberedLKI', Origin: 'Battlefield', Destination: 'Exile' }, raw: '' },
          svars: {}, remembered: [moved.id], oneShot: true, turn: g.s.turn,
        });
      }
      // Ilharg, the Raze-Boar
      if (to === 'battlefield' && ab.params.AtEOT && moved.zone === 'battlefield') atNextEndStep(ctx, [moved.id], ab.params.AtEOT);
      if (ab.params.RememberChanged === 'True') ctx.remembered.push(moved.id);
      if (ab.params.ForgetChanged === 'True') { const at = ctx.remembered.indexOf(o.id); if (at >= 0) ctx.remembered.splice(at, 1); }
      imprintMoved(ctx, ab, moved);
      // Rod of Absorption, River Song's Diary
      if (ab.params.ExiledWithEffectSource === 'True' && moved.zone === 'exile' && ctx.source) { const L = (ctx.source.linked ??= []); if (!L.includes(moved.id)) L.push(moved.id); g.touch(); }
      // Dance of the Manse
      if (ab.params.StaticEffect && to === 'battlefield' && (!ab.params.StaticEffectCheckSVar || conditionOk(ctx, { CheckSVar: ab.params.StaticEffectCheckSVar, ...(ab.params.StaticEffectSVarCompare ? { SVarCompare: ab.params.StaticEffectSVarCompare } : {}) }))) {
        const mods = staticEffectMods(ctx, ab.params.StaticEffect);
        if (mods) addEffect(g, { controller: ctx.controller, source: mods.addScripts ? moved.id : ctx.source?.id, duration: 'forever', objs: [moved.id], mods });
        if (mods?.addSubtypes?.includes('Aura') && !moved.attachedTo) {
          const spec = chars(g, moved).keywords.find((k) => k.startsWith('Enchant:'))?.split(':')[1] ?? 'Permanent';
          const fc = filterCtxFor(g, moved.controller, moved);
          const hosts = g.inZone('battlefield').filter((o) => o.id !== moved.id && matchesFilter(fc, spec, o) && auraLegal(g, moved, o));
          let host = hosts[0];
          if (hosts.length > 1) {
            const resp = yield { kind: 'chooseCards', purpose: 'other', player: moved.controller, sourceId: moved.id, prompt: `Choose what ${g.nameOf(moved)} enchants`, pick: { does: `enchant with ${g.nameOf(moved)}` }, from: hosts.map((o) => o.id), min: 1, max: 1, cancellable: false };
            host = (resp.kind === 'cards' ? hosts.find((o) => o.id === resp.cards[0]) : undefined) ?? host;
          }
          if (host) attachTo(g, moved, host);
        }
      }
    }
  }
  return out;
}

const LAND_TYPES = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Desert', 'Gate', 'Lair', 'Locus', 'Cave', 'Sphere', 'Town', 'Urza\'s', 'Mine', 'Power-Plant', 'Tower', 'Planet']);

const PARAMS = ['RandomOrder', 
  'Origin', 'Destination', 'Defined', 'ValidTgts', 'ThisDefinedAndTgts', 'DifferentNames', 'ChangeType', 'ChangeTypeDesc', 'ChangeNum', 'AnyNumber', 'WithTotalCMC', 'WithTotalPower', 'Exactly', 'SameNameAsEach', 'RememberChanged', 'Reveal', 'Shuffle', 'ShuffleNonMandatory', 'Tapped', 'Attacking', 'Unearth', 'Transformed', 'Craft',
  'Mandatory', 'Optional', 'GainControl', 'LibraryPosition', 'Hidden', 'NoLooking', 'SelectPrompt', 'DefinedPlayer', 'Chooser', 'NoReveal', 'FaceDown', 'WithCountersType', 'LeaveBattlefield', 'NumCards', 'WithMayLook',
  'WithCountersAmount', 'Imprint', 'Unimprint', 'ImprintLast', 'ForgetChanged', 'ForgetOtherRemembered', 'TgtZone', 'AtEOT', 'Reorder', 'RememberLKI', 'Fizzle', 'Optional', 'Exiler', 'ExileFaceDown', 'AlreadyRevealed', 'ShareLandType', 'AttachAfter', 'ShuffleChangedPile', 'NoShuffle', 'AtRandom', 'OriginAlternative', 'AlternativeDecider', 'AlternativeMessage', 'StaticEffect', 'DestinationAlternative', 'LibraryPositionAlternative', 'DestAltSVar', 'DestAltSVarCompare', 'WithTotalCardTypes', 'AttachedTo', 'AttachedToPlayer', 'Amount', 'FaceDownSetType', 'FaceDownPower', 'FaceDownToughness', 'Foretold', 'ForetoldCost', 'ExiledWithEffectSource', 'Duration', 'RememberSearcher', 'StaticEffectCheckSVar', 'StaticEffectSVarCompare',
  'DifferentPower', 'DifferentCMC',
];

const holdsShuffle = (q: Record<string, string | undefined>) => q.NoShuffle === 'True' || q.Shuffle === 'False';

/** Gaea's Balance, Firemind's Foresight */
function searchChain(ctx: Ctx, ab: ScriptAbility): string[] {
  const same = (q: Record<string, string | undefined>) => JSON.stringify([q.Origin, q.Destination, q.Tapped, q.Reveal, q.RememberChanged, q.Mandatory, q.Hidden, q.DefinedPlayer]);
  const quiet = (q: Record<string, string | undefined>) => q.Origin === 'Library' && !!q.ChangeType && (q.ChangeNum ?? '1') === '1' && !q.Mandatory && !q.Hidden && !q.RememberChanged && !Object.keys(q).some((k) => k.startsWith('Condition')) && !/Remembered|Imprinted|Chosen/.test(q.ChangeType);
  if (!quiet(ab.params) || !holdsShuffle(ab.params)) return [];
  const run = [ab.params.ChangeType!];
  for (const e of chainOf(ctx.svars, ab).slice(1)) {
    if (e.ab.api !== 'ChangeZone' || !quiet(e.ab.params) || same(e.ab.params) !== same(ab.params)) break;
    run.push(e.ab.params.ChangeType!);
    if (!holdsShuffle(e.ab.params)) break;
  }
  if (run.length < 2) return [];
  ctx.scratch.foundKinds = run.slice(1);
  return run;
}

registerEffect('ChangeZone', {
  handledParams: PARAMS,
  aiKind: 'removal',
  *resolve(ctx, ab) {
    const g = ctx.g;
    let p = ab.params;
    const done = ctx.scratch.foundKinds as string[] | undefined;
    if (done?.length && p.Origin === 'Library' && p.ChangeType === done[0]) {
      ctx.scratch.foundKinds = done.slice(1);
      if (!holdsShuffle(p)) shuffleLibrary(g, ctx.controller);
      return;
    }
    const dest = zoneOf(p.Destination, 'battlefield');
    const origins = originsOf(p.Origin);
    if (p.OriginAlternative) for (const z of p.OriginAlternative.split(',').map((x) => x.trim()).filter((x) => x !== 'Sideboard')) { const zz = zoneOf(z, 'graveyard'); if (!origins.includes(zz)) origins.push(zz); }
    // Elixir of Immortality
    if (p.Origin === undefined) for (const m of (p.Defined ?? '').matchAll(/Valid(Graveyard|Hand|Exile) /g)) origins.push(m[1].toLowerCase() as ZoneName);
    // Kaya's Ghostform
    if (p.Origin === undefined && /^Triggered(New)?Card/.test(p.Defined ?? '')) origins.push('graveyard', 'exile');
    if (p.ValidTgts === undefined && p.Defined === undefined && origins.length === 1 && origins[0] === 'stack' && ctx.source) ab = { ...ab, params: { ...p, Defined: 'Self' } };
    // Blinking Spirit
    else if (p.ValidTgts === undefined && p.Defined === undefined && p.ChangeType === undefined && p.DefinedPlayer === undefined && p.Hidden !== 'True' && !origins.includes('library') && !origins.includes('hand') && (ctx.source || ctx.sourceLki)) ab = { ...ab, params: { ...p, Defined: 'Self' } };
    // Bribery
    const targetsPlayers = /^(Player|Opponent)\b/.test(p.ValidTgts ?? '') && p.ChangeType !== undefined && p.Defined === undefined;
    const searching = targetsPlayers || (ab.params.ValidTgts === undefined && ab.params.Defined === undefined);
    if (!searching) {
      const subj = subjects(ctx, ab, 'Self');
      // Serra Avatar, Planar Void
      if (!subj.objects.length && ab.params.ValidTgts === undefined && /^(Triggered(New)?Card(LKI(Copy)?)?|Self(\.\w+)?)$/.test(ab.params.Defined ?? '')) subj.objects.push(...resolveDefined(ctx, ab.params.Defined!).objects);
      if (!subj.objects.length && ab.params.Defined === 'Self' && ctx.sourceLki) subj.objects.push(ctx.sourceLki.obj);
      const objs = subj.objects.map((o) => g.obj(o.id) ?? followMoved(ctx, o)).filter((o): o is GameObject => !!o).filter((o) => origins.includes(o.zone) || origins.includes('stack' as ZoneName) && o.zone === 'stack');
      // Hurkyl, Master Wizard, Green Sun's Twilight
      if (ab.params.RandomOrder === 'True') for (let i = objs.length - 1; i > 0; i--) { const j = g.int(i + 1); [objs[i], objs[j]] = [objs[j], objs[i]]; }
      const moved = yield* moveAll(ctx, ab, objs, dest, ctx.controller);
      // Brainstorm
      const hiddenMove = (dest === 'hand' || dest === 'library') && origins.some((z) => z === 'hand' || z === 'library');
      for (const m of moved) { const at = ab.params.DestinationAlternative ? m.zone : dest; g.log(hiddenMove ? `A card moves to the ${at}.` : `${g.r(m)} moves to the ${at}.`); }
      // Chaos Warp
      if (p.Shuffle === 'True' && (dest === 'library' || origins.includes('library'))) {
        const libs = new Set(objs.map((o) => o.owner));
        if (origins.includes('library') && !libs.size) libs.add(ctx.controller);
        for (const pl of libs) if (g.player(pl).status === 'playing') shuffleLibrary(g, pl);
      }
      return;
    }
    // search / choose mode
    const targeted = targetsPlayers ? ctx.targets.flatMap((t) => (t.kind === 'player' ? [t.id] : [])) : [];
    const owners: PlayerId[] = p.DefinedPlayer ? [...new Set(resolveDefined(ctx, p.DefinedPlayer).players)] : targetsPlayers ? targeted : [ctx.controller];
    const theyPick = targetsPlayers && !p.DefinedPlayer && /^target (player|opponent) (returns|searches|puts|exiles|shuffles|discards)/i.test(p.SpellDescription ?? '');
    const chooser: PlayerId = p.Chooser ? resolveDefined(ctx, p.Chooser).players[0] ?? ctx.controller : owners[0] === undefined ? ctx.controller : (p.DefinedPlayer || theyPick ? owners[0] : ctx.controller);
    if (targetsPlayers && !owners.length) return;
    const kindText = (spec: string | undefined) => describeFilter(spec?.replace(/\b((?:cmc|power|toughness)(?:LE|LT|GE|GT|EQ))X\b/g, (_m, k: string) => k + evalNum(ctx, 'X')), 'card', origins.includes('battlefield'));
    for (const owner of owners.length ? owners : [ctx.controller]) {
      const searcher = !p.Chooser && (p.DefinedPlayer || theyPick) ? owner : chooser;
      const fc = filterCtxFor(g, p.DefinedPlayer || theyPick ? owner : chooser, ctx.source ?? ctx.sourceLki?.obj, ctx.svars);
      fc.x = ctx.x; fc.scratch = ctx.scratch; fc.event = ctx.event;
      if (!fc.targets) fc.targets = ctx.targets;
      fc.imprinted ??= ctx.imprinted;
      if (!fc.remembered) fc.remembered = ctx.remembered;
      fc.remembered = ctx.remembered;
      // Cloudstone Curio
      const anchored = p.ChangeType?.startsWith('Triggered.') ? resolveDefined(ctx, 'TriggeredCard').objects[0] ?? (ctx.event?.card ? g.s.lki[ctx.event.card]?.obj : undefined) : undefined;
      if (anchored) { fc.source = anchored; ab = { ...ab, params: { ...p, ChangeType: 'Card.' + p.ChangeType!.slice('Triggered.'.length) } }; p = ab.params; }
      const kinds = p.ChangeType?.startsWith('EACH ') ? p.ChangeType.slice(5).split(' & ') : searchChain(ctx, ab);
      const cands: GameObject[] = [];
      const locked = origins.includes('library') && !/IsRemembered|IsImprinted/.test(p.ChangeType ?? '') && p.NoLooking !== 'True' && !(yield* maySearch(g, searcher));
      for (const z of locked ? origins.filter((x) => x !== 'library') : origins) {
        // Cloudstone Curio
        // Sisters of Stone Death
        const anyOwner = z === 'exile' && !p.DefinedPlayer && /ExiledWithSource/.test(p.ChangeType ?? '');
        const list = z === 'battlefield' ? g.inZone('battlefield').filter((o) => !p.DefinedPlayer || o.controller === owner) : anyOwner ? g.inZone(z) : g.inZone(z, owner);
        for (const o of list) if (kinds.length ? kinds.some((k) => matchesFilter(fc, k, o)) : matchesFilter(fc, p.ChangeType ?? 'Card', o)) cands.push(o);
      }
      // Technomancer, Moorland Rescuer
      const maxN = kinds.length ? kinds.length : p.AnyNumber === 'True' ? cands.length : p.ChangeNum !== undefined ? num(ctx, ab, 'ChangeNum', 1) : p.ChooseFromDefined?.startsWith('AttachedTo ') ? cands.length : 1;
      const among = p.ChooseFromDefined ? cardsAmong(ctx, fc, p.ChooseFromDefined) : undefined;
      if (among) for (let i = cands.length - 1; i >= 0; i--) if (!among.has(cands[i].id)) cands.splice(i, 1);
      const fromLibrary = origins.includes('library') && (!among || p.ChooseFromDefined === 'TopThirdOfLibrary');
      // Opposition Agent
      const agent = fromLibrary ? activeStatics(g, 'Continuous').find((sc) => sc.st.params.ControlOpponentsSearchingLibrary && g.opponents(sc.source.controller).includes(searcher)) : undefined;
      const picker = agent ? agent.source.controller : searcher;
      // CR 701.19b
      const knownCards = /IsRemembered|IsImprinted/.test(p.ChangeType ?? '') || p.NoLooking === 'True' || (!!among && !fromLibrary);
      // CR 701.19d: Demonic Tutor
      const anyCard = fromLibrary && (p.ChangeType ?? 'Card') === 'Card' && (p.ChangeNum ?? '1') === '1' && p.Optional !== 'True' && p.AnyNumber !== 'True';
      const mandatory = anyCard || (p.Mandatory === 'True' && (!fromLibrary || knownCards));
      // Burning-Rune Demon
      const exact = p.Exactly === 'True';
      const differ = p.DifferentNames === 'True' ? 'name' : p.DifferentPower === 'True' ? 'power' : p.DifferentCMC === 'True' ? 'mana value' : undefined;
      if (exact && (differ ? mostPicks(distinctRule(g, cands, differ), cands.map((o) => o.id)) : cands.length) < maxN) cands.length = 0;
      const min = exact ? (cands.length >= maxN ? maxN : 0) : mandatory ? Math.min(maxN, cands.length) : 0;
      if (cands.length === 0 && !fromLibrary) continue;
      if (p.Optional === 'True' && cands.length > 0 && !fromLibrary) { /* optional handled by min=0 */ }
      // Boros Garrison
      const where = origins.length === 1 && origins[0] === 'battlefield' && dest === 'hand' ? ' to return to its owner\'s hand' : '';
      const fate = searchFate(ctx, ab, picker, owner, maxN > 1);
      let chosen: GameObject[];
      if (kinds.length) {
        const rule = slotsRule(cands, kinds.map((k) => kindText(k)), (o, i) => matchesFilter(fc, kinds[i], o));
        chosen = yield* chooseCards(ctx, picker, cands, mandatory ? maxN : 0, maxN, chooseCardsPrompt(maxN, kinds.map((k) => kindText(k)).join(' and/or '), mandatory) + where, 'other', rule, false, fate);
      } else if (p.ShareLandType === 'True' && maxN > 1) {
        // Myriad Landscape
        const keys = Object.fromEntries(cands.map((o) => [o.id, chars(g, o).subtypes.filter((t) => LAND_TYPES.has(t))]));
        chosen = yield* chooseCards(ctx, picker, cands, min, maxN, chooseCardsPrompt(maxN, p.ChangeTypeDesc ?? kindText(p.ChangeType), min === maxN), 'other', { text: 'They must share a land type', share: { what: 'land type', keys } }, false, fate);
      } else if (differ && maxN > 1) {
        chosen = yield* chooseCards(ctx, picker, cands, min, maxN, chooseCardsPrompt(maxN, p.ChangeTypeDesc ?? kindText(p.ChangeType), min === maxN), 'other', distinctRule(g, cands, differ), false, fate);
      } else if (p.SameNameAsEach !== undefined) {
        // Doubling Chant
        const spec = p.SameNameAsEach;
        const names = (spec === 'ChosenCard' ? resolveDefined(ctx, 'ChosenCard').objects : g.inZone('battlefield').filter((o) => matchesFilter(fc, spec.replace(/^Valid /, ''), o))).map((m) => g.nameOf(m));
        const pool = cands.filter((o) => names.includes(g.nameOf(o)));
        const rule = slotsRule(pool, names, (o, i) => g.nameOf(o) === names[i], `One for each: ${names.join(', ')}`);
        chosen = yield* chooseCards(ctx, picker, pool, 0, names.length, `${ctx.sourceName}: you may choose a card with the same name for each`, 'other', rule, false, fate);
      } else if (p.AtRandom === 'True') {
        const pool = [...cands]; chosen = [];
        while (pool.length && chosen.length < maxN) chosen.push(pool.splice(g.int(pool.length), 1)[0]);
      } else if (p.WithTotalCMC || p.WithTotalPower) {
        const what = p.WithTotalCMC ? 'mana value' : 'power';
        const rule = totalRule(g, cands, what, num(ctx, ab, p.WithTotalCMC ? 'WithTotalCMC' : 'WithTotalPower', 0));
        chosen = yield* chooseCards(ctx, picker, cands, 0, maxN, p.SelectPrompt ?? chooseCardsPrompt(maxN, p.ChangeTypeDesc ?? kindText(p.ChangeType)) + where, 'other', rule, false, fate);
      } else {
        const take = picker === searcher && (dest === 'hand' || dest === 'battlefield') && !origins.includes('battlefield');
        chosen = yield* chooseCards(ctx, picker, cands, min, maxN, p.SelectPrompt ?? chooseCardsPrompt(maxN, p.ChangeTypeDesc ?? kindText(p.ChangeType), min === maxN) + where, 'other', undefined, take, fate);
      }
      if (p.WithTotalCardTypes && new Set(chosen.flatMap((o) => chars(g, o).types)).size < num(ctx, ab, 'WithTotalCardTypes', 0)) chosen = [];
      // Archivist of Oghma
      if (fromLibrary) { (g.s.turnInfo.tally ??= {})[`searched:${searcher}`] = 1; emit(g, { type: 'SearchedLibrary', player: searcher, extra: { owner } }); }
      // Tempt with Discovery, Prishe's Wanderings
      if (fromLibrary && p.RememberSearcher === 'True' && !ctx.remembered.includes('p:' + searcher)) ctx.remembered.push('p:' + searcher);
      if (fromLibrary && !knownCards) g.log(`${g.pn(searcher)} searches ${searcher === owner ? 'their' : g.pn(owner) + "'s"} library.`);
      // CR 701.19d
      const proves = fromLibrary && !knownCards && (dest === 'hand' || dest === 'library') && p.NoReveal !== 'True' && !/^(Card)?$/.test(p.ChangeType ?? '');
      if (chosen.length && (p.Reveal === 'True' || proves)) {
        g.s.revealed.push({ id: ++g.s.nextReveal, cards: chosen.map((o) => o.id), by: searcher, to: 'all', reason: ctx.sourceName });
        g.log(`${g.pn(searcher)} reveals ${chosen.map((o) => g.r(o)).join(', ')}.`);
      }
      let placed: string[] = [];
      if (origins.length === 1 && origins[0] === dest && dest === 'library') {
        placed = chosen.map((o) => o.id);
        // Vampiric Tutor, Opposition Agent
        if (agent) for (const o of chosen) if (o.owner === searcher) yield* moveObject(g, o.id, 'library', { foundSearching: true });
        if (p.RememberChanged === 'True') ctx.remembered.push(...chosen.map((o) => o.id));
      } else {
        const opts: GameObject[] = chosen;
        const moved: GameObject[] = [];
        // Deputy of Detention
        const holdHost = p.Duration === 'UntilHostLeavesPlay' && dest === 'exile' && ctx.source ? g.s.objects[ctx.source.id] : undefined;
        const gone = p.Duration === 'UntilHostLeavesPlay' && dest === 'exile' && (!holdHost || holdHost.zone !== 'battlefield');
        for (const o of gone ? [] : opts) {
          if (dest === 'exile' && o.zone === 'battlefield' && queryStatic(g, 'CantExile', o, { causeController: ctx.controller, triggered: !!ctx.trigger })) continue;
          const mo = moveOptsFor(ctx, ab, searcher);
          if (dest === 'battlefield' && mo.controller === undefined) mo.controller = p.Chooser && p.DefinedPlayer ? owner : searcher;
          transformedOpt(ctx, ab, o, dest, mo);
          if (fromLibrary && o.zone === 'library' && o.owner === searcher) mo.foundSearching = true;
          if (dest === 'battlefield' && p.AttachedToPlayer) { const who = resolveDefined(ctx, p.AttachedToPlayer).players[0]; if (who) mo.attachTo = who; }
          // Sovereigns of Lost Alara
          if (dest === 'battlefield' && p.AttachedTo && mo.attachTo === undefined) { const host = resolveDefined(ctx, p.AttachedTo).objects.map((x) => g.obj(x.id)).find((x) => x?.zone === 'battlefield'); if (host) mo.attachTo = host.id; }
          const fromZone = o.zone;
          const m = yield* arriving(g, dest === 'battlefield' && !!p.Attacking && !!g.s.combat, () => moveObject(g, o.id, dest, mo), function* (x) {
            let prefer: TargetRef | undefined;
            if (p.Attacking !== 'True') {
              const r = resolveDefined(ctx, p.Attacking);
              if (r.players[0]) prefer = { kind: 'player', id: r.players[0] };
              else if (r.objects[0]) prefer = { kind: 'object', id: r.objects[0].id };
            }
            yield* enterAttacking(g, x, { prefer, like: ctx.source?.id });
          });
          // Abdel Adrian
          if (p.RememberLKI === 'True' && fromZone === 'battlefield' && g.obj(o.id)?.zone !== fromZone && g.s.lki[o.id]) ctx.remembered.push(o.id);
          if (m && dest === 'exile' && m.zone === 'exile' && ctx.source && ctx.source.zone === 'battlefield') { const L = (ctx.source.linked ??= []); if (!L.includes(m.id)) L.push(m.id); }
          if (m && dest === 'battlefield' && m.zone === 'battlefield') {
            if (p.AtEOT) atNextEndStep(ctx, [m.id], p.AtEOT);
            // Stonehewer Giant
            if (p.AttachAfter) {
              const hosts = g.inZone('battlefield').filter((o) => o.id !== m.id && !o.phasedOut && matchesFilter(fc, p.AttachAfter, o) && !hasProtectionFrom(g, o, m));
              if (hosts.length) { const [host] = yield* chooseCards(ctx, searcher, hosts, 1, 1, `Attach ${g.r(m)} to which creature?`, 'other', undefined, false, { does: `attach ${g.nameOf(m)} to` }); if (host) attachTo(g, m, host); }
            }
          }
          if (m) { moved.push(m); if (p.RememberChanged === 'True') ctx.remembered.push(m.id); if (p.ForgetChanged === 'True') { const at = ctx.remembered.indexOf(o.id); if (at >= 0) ctx.remembered.splice(at, 1); } imprintMoved(ctx, ab, m); if (holdHost && m.zone === 'exile') { if (g.obj(holdHost.id)?.zone !== 'battlefield') yield* releaseHeld(g, `${m.id}:${fromZone}`, '', holdHost.controller); else { const sp = (holdHost.special ??= {}); sp.holds = (sp.holds ? `${sp.holds},` : '') + `${m.id}:${fromZone}`; g.touch(); } } }
        }
        if (dest === 'library') placed = moved.map((o) => o.id);
        if (moved.length) { const what = moved.map((o) => ((dest === 'hand' || dest === 'library' || (dest === 'exile' && p.ExileFaceDown === 'True')) && (origins.includes('library') || origins.includes('hand')) ? 'a card' : g.r(o))).join(', '); g.log(dest === 'exile' ? `${g.pn(searcher)} exiles ${what}${p.AtRandom === 'True' ? ' at random' : ''}.` : `${g.pn(searcher)} puts ${what} ${dest === 'battlefield' ? 'onto' : 'into'} the ${dest}.`); }
      }
      // Mangara's Tome
      if (p.ShuffleChangedPile === 'True') for (let i = ctx.remembered.length - 1; i > 0; i--) { const j = g.int(i + 1); [ctx.remembered[i], ctx.remembered[j]] = [ctx.remembered[j], ctx.remembered[i]]; }
      if ((fromLibrary && p.Shuffle !== 'False' && p.NoShuffle !== 'True') || (among && origins.includes('library') && p.Shuffle === 'True')) {
        shuffleLibrary(g, owner);
      }
      // Vampiric Tutor, Mystical Tutor, Sterling Grove
      const onTop = p.LibraryPosition === undefined && fromLibrary && dest === 'library' && p.SubAbility === undefined && p.RememberChanged === undefined && p.Imprint === undefined;
      if ((p.LibraryPosition !== undefined || onTop) && placed.length) placeInLibrary(g, owner, placed, p.LibraryPosition === undefined ? 0 : evalNum(ctx, p.LibraryPosition));
    }
  },
});

function placeInLibrary(g: G, owner: PlayerId, ids: string[], position: number): void {
  const lib = g.s.lists[owner].library;
  const moving = lib.filter((id) => ids.includes(id));
  if (!moving.length) return;
  const rest = lib.filter((id) => !ids.includes(id));
  rest.splice(position < 0 ? 0 : Math.max(0, rest.length - position), 0, ...moving);
  lib.splice(0, lib.length, ...rest);
  g.touch();
}

/** Isochron Scepter, Chrome Mox */
export function imprintMoved(ctx: Ctx, ab: { params: Record<string, string | undefined> }, m: GameObject): void {
  if (ab.params.Imprint !== 'True' || !ctx.source) return;
  // Duplicant
  if (ab.params.Unimprint === 'True' && !(ctx.scratch as Record<string, unknown>).__unimprinted) {
    (ctx.scratch as Record<string, unknown>).__unimprinted = true;
    ctx.source.imprinted.splice(0);
    if (ctx.imprinted !== ctx.source.imprinted) ctx.imprinted.splice(0);
  }
  if (!ctx.source.imprinted.includes(m.id)) ctx.source.imprinted.push(m.id);
  if (ctx.imprinted !== ctx.source.imprinted && !ctx.imprinted.includes(m.id)) ctx.imprinted.push(m.id);
  if (m.zone === 'exile') (ctx.source.linked ??= []).includes(m.id) || ctx.source.linked!.push(m.id);
  ctx.g.touch();
}

/** CR 400.7 */
/** The ids ChooseFromDefined$ offers */
function cardsAmong(ctx: Ctx, fc: ReturnType<typeof filterCtxFor>, spec: string): Set<string> {
  const g = ctx.g;
  if (spec === 'TopThirdOfLibrary') {
    const lib = g.s.lists[ctx.controller].library;
    return new Set(topSlice(lib, Math.ceil(lib.length / 3)));
  }
  const now = (id: string): GameObject | undefined => {
    let cur: string | undefined = id;
    for (let hop = 0; hop < 4 && cur; hop++) { const o = g.obj(cur); if (o) return o; cur = g.s.turnInfo.entered.find((x) => x.oldId === cur)?.id; }
    return undefined;
  };
  const at = /^AttachedTo (\w+)\.(\w+)$/.exec(spec);
  if (at) {
    const hosts = new Set(resolveDefined(ctx, at[1]).objects.map((o) => o.id));
    if (ctx.event?.oldId && /^Triggered/.test(at[1])) hosts.add(ctx.event.oldId);
    const ids = g.s.turnInfo.entered.filter((e) => { const was = e.oldId ? g.s.lki[e.oldId]?.obj : undefined; return !!was && hosts.has(was.attachedTo ?? was.lastAttachedTo ?? ''); }).map((e) => e.id);
    return new Set(ids.filter((id) => { const o = g.obj(id); return !!o && chars(g, o).subtypes.includes(at[2]); }));
  }
  const dot = spec.indexOf('.');
  const found = resolveDefined(ctx, dot < 0 ? spec : spec.slice(0, dot)).objects.map((o) => now(o.id)).filter((o): o is GameObject => !!o);
  return new Set(found.filter((o) => dot < 0 || matchesFilter(fc, `Card.${spec.slice(dot + 1)}`, o)).map((o) => o.id));
}

function followMoved(ctx: Ctx, o: GameObject): GameObject | undefined {
  const ev = ctx.event;
  if (ev && ev.oldId === o.id && ev.card) return ctx.g.obj(ev.card);
  // Journey to Eternity
  if (o.id === (ctx.source?.id ?? ctx.sourceLki?.obj.id)) {
    let id: string | undefined = o.id;
    for (let hop = 0; hop < 4 && id; hop++) {
      const e = ctx.g.s.turnInfo.entered.find((x) => x.oldId === id);
      if (!e) break;
      id = e.id;
      const now = ctx.g.obj(id);
      if (now) return now;
    }
  }
  return undefined;
}

registerEffect('ChangeZoneAll', {
  handledParams: ['AbilityCount', 'ShowCurrentCard', 'ETB', 'ChangeType', 'Origin', 'Destination', 'Defined', 'DefinedPlayer', 'Tapped', 'RememberChanged', 'LibraryPosition', 'GainControl', 'Shuffle', 'ChangeTypeDesc', 'Chooser', 'UnlessCost', 'Imprint', 'Optional', 'FaceDown', 'ExileFaceDown', 'RandomOrder', 'UseAllOriginZones', 'StaticEffect', 'AlreadyRevealed', 'Duration', 'ChangeNum', 'WithCountersType', 'AtEOT', 'ChooseFromDefined', 'TypeLimit'],
  aiKind: 'wrath',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const dest = zoneOf(p.Destination, 'graveyard');
    const origins = originsOf(p.Origin);
    const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
    fc.x = ctx.x; fc.scratch = ctx.scratch; fc.event = ctx.event;
    if (!fc.targets) fc.targets = ctx.targets;
    fc.imprinted ??= ctx.imprinted;
    if (!fc.remembered) fc.remembered = ctx.remembered;
    fc.remembered = ctx.remembered;
    let only: Set<string> | undefined;
    if (p.UseAllOriginZones !== 'True') {
      const tp = p.ValidTgts !== undefined ? ctx.targets.filter((t) => t.kind === 'player').map((t) => t.id) : [];
      if (tp.length) only = new Set(tp);
      else if (p.Defined) { const { players: dp, objects } = resolveDefined(ctx, p.Defined); if (dp.length || !objects.length) only = new Set(dp); }
    }
    const cands: GameObject[] = [];
    for (const z of origins) {
      const list = z === 'battlefield' ? g.inZone('battlefield') : g.inZone(z);
      for (const o of list) {
        if (only && !only.has(z === 'battlefield' ? o.controller : o.owner)) continue;
        if (matchesFilter(fc, p.ChangeType ?? 'Card', o)) cands.push(o);
      }
    }
    if (p.RandomOrder === 'True') for (let i = cands.length - 1; i > 0; i--) { const j = g.int(i + 1); [cands[i], cands[j]] = [cands[j], cands[i]]; }
    // Ashiok, Wicked Manipulator
    if (p.TypeLimit !== undefined) cands.splice(0, Math.max(0, cands.length - num(ctx, ab, 'TypeLimit', 0)));
    if (p.ChangeNum !== undefined && p.ChangeNum !== 'All') cands.splice(Math.max(0, num(ctx, ab, 'ChangeNum', 1)));
    const moved = yield* moveAll(ctx, ab, cands, dest, ctx.controller);
    // Push the Limit, Rally the Ancestors
    if (p.AtEOT && dest === 'battlefield' && moved.length) atNextEndStep(ctx, moved.map((o) => o.id), p.AtEOT);
    if (origins.includes('library') || (dest === 'library' && (p.LibraryPosition === undefined || p.Shuffle === 'True'))) for (const pl of g.alivePlayers()) if (p.Shuffle !== 'False') shuffleLibrary(g, pl.id);
    if (moved.length) g.log(`${ctx.sourceName} moves ${moved.length} card${moved.length > 1 ? 's' : ''} to the ${dest}.`);
  },
});

// Aetherplasm, Lagrella, the Magpie
{
  const eff = getEffect('ChangeZone')!;
  eff.handledParams.push('ETB', 'Blocking', 'ReturnAbility', 'ReturnValid');
  const inner = eff.resolve.bind(eff);
  eff.resolve = function* (ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const attackers = p.Blocking ? resolveDefined(ctx, p.Blocking).objects.map((o) => o.id) : [];
    const before = p.Blocking ? new Set(g.inZone('battlefield').map((o) => o.id)) : undefined;
    yield* inner(ctx, ab);
    const combat = g.s.combat;
    if (before && combat) for (const o of g.inZone('battlefield')) {
      if (before.has(o.id) || !chars(g, o).types.includes('creature')) continue;
      for (const att of combat.attackers) {
        if (!attackers.includes(att.id)) continue;
        att.blockedBy.push(o.id); att.blocked = true;
        (combat.blocks[o.id] ??= []).push(att.id);
        g.log(`${g.r(o)} is blocking ${g.r(att.id)}.`);
      }
    }
    const back = p.ReturnAbility ? svarAbility(ctx.svars, p.ReturnAbility) : undefined;
    const host = back?.api === 'PutCounter' && ctx.source ? g.s.objects[ctx.source.id] : undefined;
    if (host?.special?.holds) { host.special.returnCounters = `${counterKey(back!.params.CounterType ?? 'P1P1')}:${evalNum(ctx, back!.params.CounterNum ?? '1')}`; g.touch(); }
  };
}

// The Mimeoplasm
for (const api of ['ChangeZone', 'ChangeZoneAll']) {
  const eff = getEffect(api)!;
  const inner = eff.resolve.bind(eff);
  eff.resolve = function* (ctx, ab) {
    const before = ab.params.ForgetOtherRemembered === 'True' ? new Set(ctx.remembered) : undefined;
    yield* inner(ctx, ab);
    if (before) { const keep = ctx.remembered.filter((id) => !before.has(id)); ctx.remembered.length = 0; ctx.remembered.push(...keep); }
  };
}

// Karn Liberated
registerEffect('RestartGame', {
  handledParams: ['RestrictFromZone', 'RestrictFromValid', 'Ultimate', 'Planeswalker'],
  *resolve(ctx) {
    const g = ctx.g;
    const source = ctx.source ?? ctx.sourceLki?.obj;
    const cards = (source?.linked ?? []).flatMap((id) => {
      const o = g.obj(id);
      if (!o || o.zone !== 'exile' || !o.cardId) return [];
      const c = chars(g, o);
      if (c.subtypes.includes('Aura') || c.types.every((t) => t === 'instant' || t === 'sorcery')) return [];
      return [{ cardId: o.cardId, owner: o.owner }];
    });
    g.s.restart = { by: ctx.controller, cards };
    throw new RestartSignal();
  },
});
