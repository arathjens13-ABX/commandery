import { queryStatic } from '../statics.js';
import { activeStatics } from '../statics.js';
import { conditionOk, compareStr } from '../values.js';
import { auraLegal } from '../sba.js';
import { addEffect } from '../effectsUtil.js';
import { enterAttacking } from '../combat.js';
import { atNextEndStep } from './combatMisc.js';
import { mostPicks, type TargetRef } from '@commandery/shared';
import { chooseCardsPrompt, describeFilter } from '../text.js';
// ChangeZone / ChangeZoneAll: bounce, exile, reanimate, tutors (hidden-origin search), flicker, etc.
import type { PlayerId, ZoneName } from '@commandery/shared';
import { registerEffect, getEffect } from '../registry.js';
import type { Ctx } from '../registry.js';
import { moveObject, shuffleLibrary, simultaneous, attachTo, hasProtectionFrom, type MoveOpts } from '../ops.js';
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

/** Mods of a `StaticEffect$` SVar (`Mode$ Continuous | Affected$ Card.IsRemembered | AddType$ Zombie | AddColor$ Black`). */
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
  // granted lines ("it has '{G}{W}: Enchanted creature gains indestructible'"): AddAbility$ / AddStaticAbility$ name SVars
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
/** Origin$ list; "All" / "Any" means from wherever it is (Conjurer's Closet: "then return it to the battlefield" after exiling it). */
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
  // the next step attaches it, so its controller isn't asked what it enchants as it enters
  if (p.AttachAfter || chainOf(ctx.svars, ab).slice(1).some((a) => a.ab.api === 'Attach')) o.attachLater = true;
  void chooser;
  return o;
}

/** "Return it to the battlefield transformed" (Fable of the Mirror-Breaker, Ixalan flip sagas): only true transforming DFCs flip. */
function transformedOpt(ctx: Ctx, ab: ScriptAbility, o: GameObject, dest: ZoneName, opts: MoveOpts): void {
  if (ab.params.Transformed !== 'True' || dest !== 'battlefield') return;
  const d = ctx.g.def(o);
  if (d?.layout === 'transform' && d.faces.length > 1) opts.faceIndex = 1;
}

export function* moveAll(ctx: Ctx, ab: ScriptAbility, objs: GameObject[], dest: ZoneName, chooser: PlayerId): Gen<GameObject[]> {
  const moved = yield* moveAllBatched(ctx, ab, objs, dest, chooser);
  // which new permanent each card became, for later steps that say Defined$ Targeted
  if (dest === 'battlefield' && moved.length) {
    const became = (ctx.scratch.became ??= {}) as Record<string, string>;
    for (const e of ctx.g.s.turnInfo.entered) if (moved.some((m) => m.id === e.id) && e.oldId) became[e.oldId] = e.id;
  }
  for (const m of moved) {
    // "If it would leave the battlefield, exile it instead" (From the Catacombs); "you may look at it" (Scroll Rack)
    if (ab.params.LeaveBattlefield === 'Exile' && m.zone === 'battlefield') (m.special ??= {}).exileOnLeave = 1;
    if (ab.params.WithMayLook === 'True' && m.faceDown) (m.special ??= {}).lookBy = ctx.controller;
  }
  return moved;
}
function* moveAllBatched(ctx: Ctx, ab: ScriptAbility, objs: GameObject[], dest: ZoneName, chooser: PlayerId): Gen<GameObject[]> {
  return yield* simultaneous(ctx.g, () => moveAllInner(ctx, ab, objs, dest, chooser));
}
function* moveAllInner(ctx: Ctx, ab: ScriptAbility, objs: GameObject[], dest: ZoneName, chooser: PlayerId): Gen<GameObject[]> {
  const g = ctx.g;
  const out: GameObject[] = [];
  for (const o of objs) {
    const cur = g.obj(o.id);
    if (!cur) continue;
    // Inside an "as it enters" replacement (Pendant of Prosperity: "enters under the control of an opponent of your choice"), moving
    // the entering card itself to the battlefield changes how it enters instead of moving it again (which would re-apply the
    // replacement forever, 614.5)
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
    let to = dest;
    // "Its owner puts it on the top or bottom of their library" (DestinationAlternative$ + AlternativeDecider$)
    // DestAltSVar$: the alternative is only available when the value is nonzero ("if it's a Plains, you may put it onto the
    // battlefield instead", Emeria Shepherd); MANDATORY makes it the destination outright (kicked Gaea's Blessing-likes)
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
      if (ab.params.LibraryPositionAlternative !== undefined) opts.position = parseInt(ab.params.LibraryPositionAlternative, 10) < 0 ? 'bottom' : 'top';
    } else if (ab.params.DestinationAlternative && altGate) {
      const dec = ab.params.AlternativeDecider === 'TargetedOwner' || ab.params.AlternativeDecider === 'ThisTargetedOwner' || ab.params.AlternativeDecider === 'Owner' ? cur.owner : ab.params.AlternativeDecider === 'TargetedController' ? cur.controller : (resolveDefined(ctx, ab.params.AlternativeDecider ?? 'You').players[0] ?? ctx.controller);
      const altZone = zoneOf(ab.params.DestinationAlternative, dest);
      const altPos = ab.params.LibraryPositionAlternative !== undefined ? (parseInt(ab.params.LibraryPositionAlternative, 10) < 0 ? 'bottom' : 'top') : undefined;
      const describe = (z: ZoneName, pos?: string) => (z === 'library' ? `${pos ?? 'top'} of library` : z);
      const primary = describe(dest, opts.position);
      const second = describe(altZone, altPos);
      if (primary !== second) {
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: dec, prompt: `${ctx.sourceName}: put ${g.nameOf(cur)} on the ${primary} or the ${second}?`, sourceId: cur.id, options: [{ id: 'a', label: `The ${primary}` }, { id: 'b', label: `The ${second}` }], min: 1, max: 1, cancellable: false };
        if (resp.kind === 'options' && resp.ids[0] === 'b') { to = altZone; opts.position = altPos as typeof opts.position; }
      }
    }
    // "AttachedTo$ <Defined>": it enters attached to that permanent (Auras returned from the graveyard)
    if (to === 'battlefield' && ab.params.AttachedTo) {
      const hosts = resolveDefined(ctx, ab.params.AttachedTo).objects.map((x) => g.obj(x.id)).filter((x): x is GameObject => !!x && x.zone === 'battlefield');
      let host: GameObject | undefined = hosts[0];
      // "attached to a creature that shares a type with it" (Reins of the Vinesteed): a description, so the player picks
      if (hosts.length > 1 && /^(Creature|Permanent|Artifact|Enchantment|Land|Planeswalker)(\.|$)/.test(ab.params.AttachedTo)) {
        const resp = yield { kind: 'chooseCards', purpose: 'other', player: chooser, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: attach ${g.nameOf(cur)} to which permanent?`, from: hosts.map((h) => h.id), min: 1, max: 1, cancellable: false };
        if (resp.kind === 'cards' && resp.cards[0]) host = g.obj(resp.cards[0]) ?? host;
      }
      if (host) opts.attachTo = host.id;
    }
    // "return it to the battlefield attached to target player" (curses)
    if (to === 'battlefield' && ab.params.AttachedToPlayer) { const who = resolveDefined(ctx, ab.params.AttachedToPlayer).players[0]; if (who) opts.attachTo = who; }
    if (to === 'battlefield' && opts.controller === undefined && ab.params.Hidden === 'True') opts.controller = chooser;
    transformedOpt(ctx, ab, cur, to, opts);
    // "until CARDNAME leaves the battlefield": nothing happens if the host already left; otherwise the host remembers what it holds
    const holdHost = ab.params.Duration === 'UntilHostLeavesPlay' && to === 'exile' && ctx.source ? g.s.objects[ctx.source.id] : undefined;
    if (ab.params.Duration === 'UntilHostLeavesPlay' && to === 'exile' && (!holdHost || holdHost.zone !== 'battlefield')) continue;
    const fromZone = cur.zone;
    const moved = yield* moveObject(g, cur.id, to, opts);
    // a card exiled by an ability of a permanent is "exiled with" it (Parallax Wave, Fiend Hunter-style returns)
    if (moved && to === 'exile' && moved.zone === 'exile' && ctx.source && ctx.source.zone === 'battlefield') { const L = (ctx.source.linked ??= []); if (!L.includes(moved.id)) { L.push(moved.id); g.touch(); } }
    if (moved && holdHost && moved.zone === 'exile') { const sp = (holdHost.special ??= {}); sp.holds = (sp.holds ? `${sp.holds},` : '') + `${moved.id}:${fromZone}`; g.touch(); }
    // "RememberLKI$ True": remember the object as it last existed (Curse of the Swine: "its controller creates a Boar")
    if (ab.params.RememberLKI === 'True' && cur.zone !== to && g.s.lki[cur.id]) ctx.remembered.push(cur.id);
    if (moved) {
      out.push(moved);
      // "put it onto the battlefield face down as a Forest land" / "as a 2/2 Cyberman artifact creature" (Missy, Yedora)
      if (moved.faceDown && (ab.params.FaceDownSetType || ab.params.FaceDownPower || ab.params.FaceDownToughness)) {
        const sp = (moved.special ??= {});
        if (ab.params.FaceDownSetType) sp.fdTypes = ab.params.FaceDownSetType;
        if (ab.params.FaceDownPower) sp.fdPower = parseInt(ab.params.FaceDownPower, 10) || 0;
        if (ab.params.FaceDownToughness) sp.fdToughness = parseInt(ab.params.FaceDownToughness, 10) || 0;
        g.touch();
      }
      // "Exile it. It becomes foretold" (The Foretold Soldier, Ethereal Valkyrie): castable for its foretell cost on a later turn
      if (to === 'exile' && ab.params.Foretold === 'True') { moved.foretoldTurn = g.s.turn; if (ab.params.ForetoldCost === 'True') (moved.special ??= {}).foretoldReduce = 2; g.touch(); }
      if (to === 'battlefield' && ab.params.Unearth === 'True') {
        // 702.84: it gains haste; exile it at the beginning of the next end step (and if it would leave, ops.moveObject exiles it)
        moved.unearthed = true;
        addEffect(g, { controller: ctx.controller, source: moved.id, duration: 'forever', objs: [moved.id], mods: { addKeywords: ['Haste'] } });
        g.s.delayed.push({
          id: ++g.s.nextMisc, controller: ctx.controller, source: moved.id, sourceName: g.nameOf(moved), mode: 'Phase', params: { Phase: 'End of Turn', TriggerDescription: 'Unearth: exile it at the beginning of the next end step.' },
          execute: { kind: 'DB', api: 'ChangeZone', params: { Defined: 'DelayTriggerRememberedLKI', Origin: 'Battlefield', Destination: 'Exile' }, raw: '' },
          svars: {}, remembered: [moved.id], oneShot: true, turn: g.s.turn,
        });
      }
      if (to === 'battlefield' && ab.params.Attacking && g.s.combat) {
        let prefer = ctx.scratch.returnedAttack as TargetRef | undefined;
        if (ab.params.Attacking !== 'True') {
          const r = resolveDefined(ctx, ab.params.Attacking);
          if (r.players[0]) prefer = { kind: 'player', id: r.players[0] };
          else if (r.objects[0]) prefer = { kind: 'object', id: r.objects[0].id };
        }
        yield* enterAttacking(g, moved, { prefer, like: ctx.source?.id !== cur.id ? ctx.source?.id : undefined });
      }
      // "Return that creature to your hand at the beginning of the next end step" (Ilharg)
      if (to === 'battlefield' && ab.params.AtEOT && moved.zone === 'battlefield') atNextEndStep(ctx, [moved.id], ab.params.AtEOT);
      if (ab.params.RememberChanged === 'True') ctx.remembered.push(moved.id);
      if (ab.params.ForgetChanged === 'True') { const at = ctx.remembered.indexOf(o.id); if (at >= 0) ctx.remembered.splice(at, 1); }
      imprintMoved(ctx, ab, moved);
      // "exile it instead": exiled with the card that made the effect (Rod of Absorption, River Song's Diary), for its "exiled with" ability
      if (ab.params.ExiledWithEffectSource === 'True' && moved.zone === 'exile' && ctx.source) { const L = (ctx.source.linked ??= []); if (!L.includes(moved.id)) L.push(moved.id); g.touch(); }
      // "StaticEffect$ Animate": the returned permanent is a black Zombie / an Enchantment ... for as long as it stays there
      // StaticEffectCheckSVar$ (Dance of the Manse): "if X is 6 or more, those are also 4/4 creatures"
      if (ab.params.StaticEffect && to === 'battlefield' && (!ab.params.StaticEffectCheckSVar || conditionOk(ctx, { CheckSVar: ab.params.StaticEffectCheckSVar, ...(ab.params.StaticEffectSVarCompare ? { SVarCompare: ab.params.StaticEffectSVarCompare } : {}) }))) {
        const mods = staticEffectMods(ctx, ab.params.StaticEffect);
        if (mods) addEffect(g, { controller: ctx.controller, source: mods.addScripts ? moved.id : ctx.source?.id, duration: 'forever', objs: [moved.id], mods });
        // "return it ... It's an Aura with enchant Forest you control": it needs something legal to sit on, or it goes to the graveyard
        if (mods?.addSubtypes?.includes('Aura') && !moved.attachedTo) {
          // the whole Enchant line ("Forest you control"), not just the card type that auraLegal checks
          const spec = chars(g, moved).keywords.find((k) => k.startsWith('Enchant:'))?.split(':')[1] ?? 'Permanent';
          const fc = filterCtxFor(g, moved.controller, moved);
          const hosts = g.inZone('battlefield').filter((o) => o.id !== moved.id && matchesFilter(fc, spec, o) && auraLegal(g, moved, o));
          let host = hosts[0];
          if (hosts.length > 1) {
            const resp = yield { kind: 'chooseCards', purpose: 'other', player: moved.controller, sourceId: moved.id, prompt: `Choose what ${g.nameOf(moved)} enchants`, from: hosts.map((o) => o.id), min: 1, max: 1, cancellable: false };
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
  'Origin', 'Destination', 'Defined', 'ValidTgts', 'ThisDefinedAndTgts', 'DifferentNames', 'ChangeType', 'ChangeTypeDesc', 'ChangeNum', 'AnyNumber', 'WithTotalCMC', 'WithTotalPower', 'Exactly', 'SameNameAsEach', 'RememberChanged', 'Reveal', 'Shuffle', 'ShuffleNonMandatory', 'Tapped', 'Attacking', 'Unearth', 'Transformed',
  'Mandatory', 'Optional', 'GainControl', 'LibraryPosition', 'Hidden', 'NoLooking', 'SelectPrompt', 'DefinedPlayer', 'Chooser', 'NoReveal', 'FaceDown', 'WithCountersType', 'LeaveBattlefield', 'NumCards', 'WithMayLook',
  'WithCountersAmount', 'Imprint', 'Unimprint', 'ImprintLast', 'ForgetChanged', 'ForgetOtherRemembered', 'TgtZone', 'AtEOT', 'Reorder', 'RememberLKI', 'Fizzle', 'Optional', 'Exiler', 'ExileFaceDown', 'AlreadyRevealed', 'ShareLandType', 'AttachAfter', 'ShuffleChangedPile', 'NoShuffle', 'AtRandom', 'OriginAlternative', 'AlternativeDecider', 'AlternativeMessage', 'StaticEffect', 'DestinationAlternative', 'LibraryPositionAlternative', 'DestAltSVar', 'DestAltSVarCompare', 'WithTotalCardTypes', 'AttachedTo', 'AttachedToPlayer', 'Amount', 'FaceDownSetType', 'FaceDownPower', 'FaceDownToughness', 'Foretold', 'ForetoldCost', 'ExiledWithEffectSource', 'Duration', 'RememberSearcher', 'StaticEffectCheckSVar', 'StaticEffectSVarCompare',
  'DifferentPower', 'DifferentCMC',
];

const holdsShuffle = (q: Record<string, string | undefined>) => q.NoShuffle === 'True' || q.Shuffle === 'False';

/** "a land card of each basic land type" written as one search after another (Gaea's Balance, Firemind's Foresight): the kinds
 *  of the whole run, to be found in one go. The later searches then have nothing left to do (scratch.foundKinds). */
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
    // "search your library and/or graveyard" (OriginAlternative$ Graveyard): look through both
    if (p.OriginAlternative) for (const z of p.OriginAlternative.split(',').map((x) => x.trim()).filter((x) => x !== 'Sideboard')) { const zz = zoneOf(z, 'graveyard'); if (!origins.includes(zz)) origins.push(zz); }
    // "Defined$ Valid Card.Self & ValidGraveyard Card.YouOwn" with no Origin$ (Elixir of Immortality): the named zones count too
    if (p.Origin === undefined) for (const m of (p.Defined ?? '').matchAll(/Valid(Graveyard|Hand|Exile) /g)) origins.push(m[1].toLowerCase() as ZoneName);
    // "return that card to the battlefield" (Kaya's Ghostform): no Origin$, the card is wherever the trigger saw it go
    if (p.Origin === undefined && /^Triggered(New)?Card/.test(p.Defined ?? '')) origins.push('graveyard', 'exile');
    // "Exile CARDNAME" on a resolving spell: `ChangeZone | Origin$ Stack | Destination$ Exile` with no Defined$ means the spell itself
    if (p.ValidTgts === undefined && p.Defined === undefined && origins.length === 1 && origins[0] === 'stack' && ctx.source) ab = { ...ab, params: { ...p, Defined: 'Self' } };
    // likewise "Return CARDNAME to its owner's hand" (Blinking Spirit): no target, Defined$ or ChangeType$ and not a hidden-zone search means the card itself
    else if (p.ValidTgts === undefined && p.Defined === undefined && p.ChangeType === undefined && p.DefinedPlayer === undefined && p.Hidden !== 'True' && !origins.includes('library') && !origins.includes('hand') && (ctx.source || ctx.sourceLki)) ab = { ...ab, params: { ...p, Defined: 'Self' } };
    // "Search target opponent's library for a creature" (Bribery): the target is a player and ChangeType$ says which of their cards
    const targetsPlayers = /^(Player|Opponent)\b/.test(p.ValidTgts ?? '') && p.ChangeType !== undefined && p.Defined === undefined;
    const searching = targetsPlayers || (ab.params.ValidTgts === undefined && ab.params.Defined === undefined);
    if (!searching) {
      const subj = subjects(ctx, ab, 'Self');
      // "When this is put into a graveyard from anywhere, shuffle it" (Serra Avatar, Planar Void): the trigger's card is the old object, followed below
      if (!subj.objects.length && ab.params.ValidTgts === undefined && /^(Triggered(New)?Card(LKI(Copy)?)?|Self(\.\w+)?)$/.test(ab.params.Defined ?? '')) subj.objects.push(...resolveDefined(ctx, ab.params.Defined!).objects);
      if (!subj.objects.length && ab.params.Defined === 'Self' && ctx.sourceLki) subj.objects.push(ctx.sourceLki.obj);
      const objs = subj.objects.map((o) => g.obj(o.id) ?? followMoved(ctx, o)).filter((o): o is GameObject => !!o).filter((o) => origins.includes(o.zone) || origins.includes('stack' as ZoneName) && o.zone === 'stack');
      // "put them on the bottom in a random order" (Hurkyl, Green Sun's Twilight)
      if (ab.params.RandomOrder === 'True') for (let i = objs.length - 1; i > 0; i--) { const j = g.int(i + 1); [objs[i], objs[j]] = [objs[j], objs[i]]; }
      const moved = yield* moveAll(ctx, ab, objs, dest, ctx.controller);
      // hidden -> hidden moves (e.g. Brainstorm's hand -> library) must never publish the card's identity
      const hiddenMove = (dest === 'hand' || dest === 'library') && origins.some((z) => z === 'hand' || z === 'library');
      for (const m of moved) g.log(hiddenMove ? `A card moves to the ${dest}.` : `${g.r(m)} moves to the ${dest}.`);
      // "the owner of target permanent shuffles it into their library" (Chaos Warp): the place it was put must not stay known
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
    // "Target player returns a card from their graveyard": that player picks; "look at target player's hand and choose": you do
    const theyPick = targetsPlayers && !p.DefinedPlayer && /^target (player|opponent) (returns|searches|puts|exiles|shuffles|discards)/i.test(p.SpellDescription ?? '');
    const chooser: PlayerId = p.Chooser ? resolveDefined(ctx, p.Chooser).players[0] ?? ctx.controller : owners[0] === undefined ? ctx.controller : (p.DefinedPlayer || theyPick ? owners[0] : ctx.controller);
    if (targetsPlayers && !owners.length) return;
    // the wording for prompts: "creature with mana value 3", with X worked out and without "you control" for cards in hidden zones
    const kindText = (spec: string | undefined) => describeFilter(spec?.replace(/\b((?:cmc|power|toughness)(?:LE|LT|GE|GT|EQ))X\b/g, (_m, k: string) => k + evalNum(ctx, 'X')), 'card', origins.includes('battlefield'));
    for (const owner of owners.length ? owners : [ctx.controller]) {
      const searcher = !p.Chooser && (p.DefinedPlayer || theyPick) ? owner : chooser;
      const fc = filterCtxFor(g, p.DefinedPlayer || theyPick ? owner : chooser, ctx.source, ctx.svars);
      fc.x = ctx.x; fc.scratch = ctx.scratch; fc.event = ctx.event;
      if (!fc.targets) fc.targets = ctx.targets;
      fc.imprinted ??= ctx.imprinted;
      if (!fc.remembered) fc.remembered = ctx.remembered;
      fc.remembered = ctx.remembered;
      // "another permanent you control that shares a permanent type with it" (Cloudstone Curio): ChangeType$ Triggered.<words> compares with the trigger's card
      const anchored = p.ChangeType?.startsWith('Triggered.') ? resolveDefined(ctx, 'TriggeredCard').objects[0] ?? (ctx.event?.card ? g.s.lki[ctx.event.card]?.obj : undefined) : undefined;
      if (anchored) { fc.source = anchored; ab = { ...ab, params: { ...p, ChangeType: 'Card.' + p.ChangeType!.slice('Triggered.'.length) } }; p = ab.params; }
      // "an instant card and/or a sorcery card" (ChangeType$ EACH Instant & Sorcery): up to one of each kind
      const kinds = p.ChangeType?.startsWith('EACH ') ? p.ChangeType.slice(5).split(' & ') : searchChain(ctx, ab);
      const cands: GameObject[] = [];
      const locked = origins.includes('library') && !/IsRemembered|IsImprinted/.test(p.ChangeType ?? '') && p.NoLooking !== 'True' && !(yield* maySearch(g, searcher));
      for (const z of locked ? origins.filter((x) => x !== 'library') : origins) {
        // a named player's own search of the battlefield covers what that player controls (Cloudstone Curio)
        const list = z === 'battlefield' ? g.inZone('battlefield').filter((o) => !p.DefinedPlayer || o.controller === owner) : g.inZone(z, owner);
        for (const o of list) if (kinds.length ? kinds.some((k) => matchesFilter(fc, k, o)) : matchesFilter(fc, p.ChangeType ?? 'Card', o)) cands.push(o);
      }
      // "any number of artifact creature cards with total mana value 6 or less" (Technomancer, Moorland Rescuer)
      const maxN = kinds.length ? kinds.length : p.AnyNumber === 'True' ? cands.length : p.ChangeNum !== undefined ? num(ctx, ab, 'ChangeNum', 1) : p.ChooseFromDefined?.startsWith('AttachedTo ') ? cands.length : 1;
      // "choose one of those cards" (ChooseFromDefined$): only these are on offer, and unless it is part of a library that isn't a search
      const among = p.ChooseFromDefined ? cardsAmong(ctx, fc, p.ChooseFromDefined) : undefined;
      if (among) for (let i = cands.length - 1; i >= 0; i--) if (!among.has(cands[i].id)) cands.splice(i, 1);
      const fromLibrary = origins.includes('library') && (!among || p.ChooseFromDefined === 'TopThirdOfLibrary');
      // "You control your opponents while they're searching their libraries" (Opposition Agent): the finding is mine
      const agent = fromLibrary ? activeStatics(g, 'Continuous').find((sc) => sc.st.params.ControlOpponentsSearchingLibrary && g.opponents(sc.source.controller).includes(searcher)) : undefined;
      const picker = agent ? agent.source.controller : searcher;
      // a hidden-zone search may "fail to find" (701.19b), but picking among cards already revealed / remembered
      // (Cultivate's "put one onto the battlefield and the other into your hand") is not a search
      const knownCards = /IsRemembered|IsImprinted/.test(p.ChangeType ?? '') || p.NoLooking === 'True' || (!!among && !fromLibrary);
      // "search your library for a card" names no quality to fail on, so one must be taken (701.19d; Demonic Tutor)
      const anyCard = fromLibrary && (p.ChangeType ?? 'Card') === 'Card' && (p.ChangeNum ?? '1') === '1' && p.Optional !== 'True' && p.AnyNumber !== 'True';
      const mandatory = anyCard || (p.Mandatory === 'True' && (!fromLibrary || knownCards));
      // "search for exactly two cards": both or nothing (Burning-Rune Demon)
      const exact = p.Exactly === 'True';
      // "with different names / powers / mana values"
      const differ = p.DifferentNames === 'True' ? 'name' : p.DifferentPower === 'True' ? 'power' : p.DifferentCMC === 'True' ? 'mana value' : undefined;
      if (exact && (differ ? mostPicks(distinctRule(g, cands, differ), cands.map((o) => o.id)) : cands.length) < maxN) cands.length = 0;
      const min = exact ? (cands.length >= maxN ? maxN : 0) : mandatory ? Math.min(maxN, cands.length) : 0;
      if (cands.length === 0 && !fromLibrary) continue;
      if (p.Optional === 'True' && cands.length > 0 && !fromLibrary) { /* optional handled by min=0 */ }
      // say where it goes when that is a loss ("return a land you control to its owner's hand": Boros Garrison)
      const where = origins.length === 1 && origins[0] === 'battlefield' && dest === 'hand' ? ' to return to its owner\'s hand' : '';
      let chosen: GameObject[];
      if (kinds.length) {
        const rule = slotsRule(cands, kinds.map((k) => kindText(k)), (o, i) => matchesFilter(fc, kinds[i], o));
        chosen = yield* chooseCards(ctx, picker, cands, mandatory ? maxN : 0, maxN, chooseCardsPrompt(maxN, kinds.map((k) => kindText(k)).join(' and/or ')) + where, 'other', rule);
      } else if (p.ShareLandType === 'True' && maxN > 1) {
        // Myriad Landscape: "up to two basic land cards that share a land type"
        const keys = Object.fromEntries(cands.map((o) => [o.id, chars(g, o).subtypes.filter((t) => LAND_TYPES.has(t))]));
        chosen = yield* chooseCards(ctx, picker, cands, min, maxN, chooseCardsPrompt(maxN, p.ChangeTypeDesc ?? kindText(p.ChangeType)), 'other', { text: 'They must share a land type', share: { what: 'land type', keys } });
      } else if (differ && maxN > 1) {
        // "up to three Aura cards with different names"
        chosen = yield* chooseCards(ctx, picker, cands, min, maxN, chooseCardsPrompt(maxN, p.ChangeTypeDesc ?? kindText(p.ChangeType)), 'other', distinctRule(g, cands, differ));
      } else if (p.SameNameAsEach !== undefined) {
        // "for each creature you control, you may search for a creature card with that name" (Doubling Chant)
        const spec = p.SameNameAsEach;
        const names = (spec === 'ChosenCard' ? resolveDefined(ctx, 'ChosenCard').objects : g.inZone('battlefield').filter((o) => matchesFilter(fc, spec.replace(/^Valid /, ''), o))).map((m) => g.nameOf(m));
        const pool = cands.filter((o) => names.includes(g.nameOf(o)));
        const rule = slotsRule(pool, names, (o, i) => g.nameOf(o) === names[i], `One for each: ${names.join(', ')}`);
        chosen = yield* chooseCards(ctx, picker, pool, 0, names.length, `${ctx.sourceName}: you may choose a card with the same name for each`, 'other', rule);
      } else if (p.AtRandom === 'True') {
        // "return a creature card at random from your graveyard"
        const pool = [...cands]; chosen = [];
        while (pool.length && chosen.length < maxN) chosen.push(pool.splice(g.int(pool.length), 1)[0]);
      } else if (p.WithTotalCMC || p.WithTotalPower) {
        const what = p.WithTotalCMC ? 'mana value' : 'power';
        const rule = totalRule(g, cands, what, num(ctx, ab, p.WithTotalCMC ? 'WithTotalCMC' : 'WithTotalPower', 0));
        chosen = yield* chooseCards(ctx, picker, cands, 0, maxN, p.SelectPrompt ?? chooseCardsPrompt(maxN, p.ChangeTypeDesc ?? kindText(p.ChangeType)) + where, 'other', rule);
      } else {
        // one card to get back, fetch or put into play: it comes already picked (not when it would leave the battlefield)
        const take = picker === searcher && (dest === 'hand' || dest === 'battlefield') && !origins.includes('battlefield');
        chosen = yield* chooseCards(ctx, picker, cands, min, maxN, p.SelectPrompt ?? chooseCardsPrompt(maxN, p.ChangeTypeDesc ?? kindText(p.ChangeType)) + where, 'other', undefined, take);
      }
      // "any number of cards with four or more card types among them" (Winter): fewer types means nothing is exiled
      if (p.WithTotalCardTypes && new Set(chosen.flatMap((o) => chars(g, o).types)).size < num(ctx, ab, 'WithTotalCardTypes', 0)) chosen = [];
      // "Whenever an opponent searches their library" (Archivist of Oghma, Ob Nixilis)
      if (fromLibrary) { (g.s.turnInfo.tally ??= {})[`searched:${searcher}`] = 1; emit(g, { type: 'SearchedLibrary', player: searcher, extra: { owner } }); }
      // "for each opponent who searches their library this way" (Tempt with Discovery, Prishe's Wanderings)
      if (fromLibrary && p.RememberSearcher === 'True' && !ctx.remembered.includes('p:' + searcher)) ctx.remembered.push('p:' + searcher);
      if (fromLibrary && !knownCards) g.log(`${g.pn(searcher)} searches ${searcher === owner ? 'their' : g.pn(owner) + "'s"} library.`);
      // a found card that had to be of some kind is shown, to prove it (701.19d); a search for just "a card" stays secret
      const proves = fromLibrary && !knownCards && (dest === 'hand' || dest === 'library') && p.NoReveal !== 'True' && !/^(Card)?$/.test(p.ChangeType ?? '');
      if (chosen.length && (p.Reveal === 'True' || proves)) {
        g.s.revealed.push({ id: ++g.s.nextReveal, cards: chosen.map((o) => o.id), by: searcher, to: 'all', reason: ctx.sourceName });
        g.log(`${g.pn(searcher)} reveals ${chosen.map((o) => g.r(o)).join(', ')}.`);
      }
      let placed: string[] = [];
      if (origins.length === 1 && origins[0] === dest && dest === 'library') {
        placed = chosen.map((o) => o.id);
        // found but staying in the library (Vampiric Tutor): Opposition Agent still takes it
        if (agent) for (const o of chosen) if (o.owner === searcher) yield* moveObject(g, o.id, 'library', { foundSearching: true });
        // "search, reveal, then ..." only remembers the cards
        if (p.RememberChanged === 'True') ctx.remembered.push(...chosen.map((o) => o.id));
      } else {
        const opts: GameObject[] = chosen;
        const moved: GameObject[] = [];
        // "until CARDNAME leaves the battlefield" (Deputy of Detention): nothing is exiled if the host already left
        const holdHost = p.Duration === 'UntilHostLeavesPlay' && dest === 'exile' && ctx.source ? g.s.objects[ctx.source.id] : undefined;
        const gone = p.Duration === 'UntilHostLeavesPlay' && dest === 'exile' && (!holdHost || holdHost.zone !== 'battlefield');
        for (const o of gone ? [] : opts) {
          if (dest === 'exile' && o.zone === 'battlefield' && queryStatic(g, 'CantExile', o, { causeController: ctx.controller, triggered: !!ctx.trigger })) continue;
          const mo = moveOptsFor(ctx, ab, searcher);
          if (dest === 'battlefield' && mo.controller === undefined) mo.controller = p.Chooser && p.DefinedPlayer ? owner : searcher;
          transformedOpt(ctx, ab, o, dest, mo);
          if (fromLibrary && o.zone === 'library' && o.owner === searcher) mo.foundSearching = true;
          if (dest === 'battlefield' && p.AttachedToPlayer) { const who = resolveDefined(ctx, p.AttachedToPlayer).players[0]; if (who) mo.attachTo = who; }
          // "put it onto the battlefield attached to that creature" (Sovereigns of Lost Alara)
          if (dest === 'battlefield' && p.AttachedTo && mo.attachTo === undefined) { const host = resolveDefined(ctx, p.AttachedTo).objects.map((x) => g.obj(x.id)).find((x) => x?.zone === 'battlefield'); if (host) mo.attachTo = host.id; }
          const fromZone = o.zone;
          const m = yield* moveObject(g, o.id, dest, mo);
          if (m && dest === 'exile' && m.zone === 'exile' && ctx.source && ctx.source.zone === 'battlefield') { const L = (ctx.source.linked ??= []); if (!L.includes(m.id)) L.push(m.id); }
          if (m && dest === 'battlefield' && m.zone === 'battlefield') {
            // "put a creature card from your hand onto the battlefield tapped and attacking" (Kaalia, Preeminent Captain)
            if (p.Attacking && g.s.combat) {
              let prefer: TargetRef | undefined;
              if (p.Attacking !== 'True') {
                const r = resolveDefined(ctx, p.Attacking);
                if (r.players[0]) prefer = { kind: 'player', id: r.players[0] };
                else if (r.objects[0]) prefer = { kind: 'object', id: r.objects[0].id };
              }
              yield* enterAttacking(g, m, { prefer, like: ctx.source?.id });
            }
            if (p.AtEOT) atNextEndStep(ctx, [m.id], p.AtEOT);
            // "put it onto the battlefield, then attach it to a creature you control" (Stonehewer Giant)
            if (p.AttachAfter) {
              const hosts = g.inZone('battlefield').filter((o) => o.id !== m.id && !o.phasedOut && matchesFilter(fc, p.AttachAfter, o) && !hasProtectionFrom(g, o, m));
              if (hosts.length) { const [host] = yield* chooseCards(ctx, searcher, hosts, 1, 1, `Attach ${g.r(m)} to which creature?`); if (host) attachTo(g, m, host); }
            }
          }
          if (m) { moved.push(m); if (p.RememberChanged === 'True') ctx.remembered.push(m.id); if (p.ForgetChanged === 'True') { const at = ctx.remembered.indexOf(o.id); if (at >= 0) ctx.remembered.splice(at, 1); } imprintMoved(ctx, ab, m); if (holdHost && m.zone === 'exile') { const sp = (holdHost.special ??= {}); sp.holds = (sp.holds ? `${sp.holds},` : '') + `${m.id}:${fromZone}`; g.touch(); } }
        }
        if (dest === 'library') placed = moved.map((o) => o.id);
        if (moved.length) g.log(`${g.pn(searcher)} puts ${moved.map((o) => ((dest === 'hand' || dest === 'library' || (dest === 'exile' && p.ExileFaceDown === 'True')) && (origins.includes('library') || origins.includes('hand')) ? 'a card' : g.r(o))).join(', ')} ${dest === 'battlefield' ? 'onto' : 'into'} the ${dest}.`);
      }
      // "shuffle that pile" (Mangara's Tome): the order the face-down cards are later taken in is random
      if (p.ShuffleChangedPile === 'True') for (let i = ctx.remembered.length - 1; i > 0; i--) { const j = g.int(i + 1); [ctx.remembered[i], ctx.remembered[j]] = [ctx.remembered[j], ctx.remembered[i]]; }
      if ((fromLibrary && p.Shuffle !== 'False' && p.NoShuffle !== 'True') || (among && origins.includes('library') && p.Shuffle === 'True')) {
        shuffleLibrary(g, owner);
      }
      // "then shuffle and put that card on top" (Vampiric Tutor, Mystical Tutor): the card goes to its place after the shuffle
      // no position given means on top (Sterling Grove), unless something further down the card moves the cards again (Cultivate)
      const onTop = p.LibraryPosition === undefined && fromLibrary && dest === 'library' && p.SubAbility === undefined && p.RememberChanged === undefined && p.Imprint === undefined;
      if ((p.LibraryPosition !== undefined || onTop) && placed.length) placeInLibrary(g, owner, placed, parseInt(p.LibraryPosition ?? '0', 10) || 0);
    }
  },
});

/** Move cards already in `owner`'s library to `position` counted from the top (0 = on top, negative = bottom). The top is the end of the list. */
function placeInLibrary(g: G, owner: PlayerId, ids: string[], position: number): void {
  const lib = g.s.lists[owner].library;
  const moving = lib.filter((id) => ids.includes(id));
  if (!moving.length) return;
  const rest = lib.filter((id) => !ids.includes(id));
  rest.splice(position < 0 ? 0 : Math.max(0, rest.length - position), 0, ...moving);
  lib.splice(0, lib.length, ...rest);
  g.touch();
}

/** Imprint$ True (Isochron Scepter, Chrome Mox): the card is imprinted on — and, in exile, "exiled with" — the source. */
export function imprintMoved(ctx: Ctx, ab: { params: Record<string, string | undefined> }, m: GameObject): void {
  if (ab.params.Imprint !== 'True' || !ctx.source) return;
  // Unimprint$ (Duplicant): the previously imprinted card is forgotten before the new one is imprinted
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

/** An object that changed zones since the ability was created: follow it via the event that moved it (400.7). */
/** The ids ChooseFromDefined$ offers: a Defined word, maybe narrowed ("Remembered.White", "AttachedTo TriggeredCardLKICopy.Aura"). */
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
    // Auras that were on a creature as it died are in the graveyard by now: their last form remembers the host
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
  // the ability's own source moved this turn (Journey to Eternity: the Aura went to the graveyard as its creature died,
  // then "return CARDNAME to the battlefield transformed" finds it there)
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
  handledParams: ['ShowCurrentCard', 'ETB', 'ChangeType', 'Origin', 'Destination', 'Defined', 'DefinedPlayer', 'Tapped', 'RememberChanged', 'LibraryPosition', 'GainControl', 'Shuffle', 'ChangeTypeDesc', 'Chooser', 'UnlessCost', 'Imprint', 'Optional', 'FaceDown', 'ExileFaceDown', 'RandomOrder', 'UseAllOriginZones', 'StaticEffect', 'AlreadyRevealed', 'Duration', 'ChangeNum', 'WithCountersType', 'AtEOT', 'ChooseFromDefined', 'TypeLimit'],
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
    // "target player's graveyard" / "Defined$ You": only those players' zones (battlefield: what they control)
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
    // "put them on the bottom of their owners' libraries in a random order"
    if (p.RandomOrder === 'True') for (let i = cands.length - 1; i > 0; i--) { const j = g.int(i + 1); [cands[i], cands[j]] = [cands[j], cands[i]]; }
    // "exile that many cards from the top of your library instead" (Ashiok, Wicked Manipulator)
    if (p.TypeLimit !== undefined) cands.splice(0, Math.max(0, cands.length - num(ctx, ab, 'TypeLimit', 0)));
    if (p.ChangeNum !== undefined && p.ChangeNum !== 'All') cands.splice(Math.max(0, num(ctx, ab, 'ChangeNum', 1)));
    const moved = yield* moveAll(ctx, ab, cands, dest, ctx.controller);
    // "...sacrifice them at the beginning of the next end step" (Push the Limit, Rally the Ancestors)
    if (p.AtEOT && dest === 'battlefield' && moved.length) atNextEndStep(ctx, moved.map((o) => o.id), p.AtEOT);
    if (origins.includes('library') || (dest === 'library' && (p.LibraryPosition === undefined || p.Shuffle === 'True'))) for (const pl of g.alivePlayers()) if (p.Shuffle !== 'False') shuffleLibrary(g, pl.id);
    if (moved.length) g.log(`${ctx.sourceName} moves ${moved.length} card${moved.length > 1 ? 's' : ''} to the ${dest}.`);
  },
});

// Blocking$ (Aetherplasm): the creature put onto the battlefield is blocking. ReturnAbility$ (Lagrella): cards exiled until the
// source leaves come back under your control with counters.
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

// ForgetOtherRemembered$ True (The Mimeoplasm): after the move, only the cards this effect moved stay remembered
for (const api of ['ChangeZone', 'ChangeZoneAll']) {
  const eff = getEffect(api)!;
  const inner = eff.resolve.bind(eff);
  eff.resolve = function* (ctx, ab) {
    const before = ab.params.ForgetOtherRemembered === 'True' ? new Set(ctx.remembered) : undefined;
    yield* inner(ctx, ab);
    if (before) { const keep = ctx.remembered.filter((id) => !before.has(id)); ctx.remembered.length = 0; ctx.remembered.push(...keep); }
  };
}
