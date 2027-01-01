// CR 608.2g
import { registerFilterProp } from '../registry.js';
import { parseManaCost } from '../mana.js';
import { extraLandPlays } from '../statics/continuous.js';
import type { PlayerId } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import type { Ctx } from '../registry.js';
import type { ScriptAbility } from '@commandery/shared';
import type { GameObject } from '../state.js';
import { resolveDefined } from '../defined.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import { castSpell, castOptionsFor, forcedPlay, playLand } from '../cast.js';
import { moveObject, newObject, removeCounters } from '../ops.js';
import { staticAmount, queryStatic } from '../statics.js';
import { EngineUnsupported } from '../resolve.js';
import { chars } from '../characteristics.js';
import { evalNum } from '../values.js';
import { chooseCards, yesNo, num, totalRule } from './util.js';
import type { Gen } from '../util.js';

function saOk(ctx: Ctx, spec: string | undefined, o: GameObject): boolean {
  if (!spec) return true;
  const fc = filterCtxOf(ctx);
  const card = spec.split(',').map((x) => x.trim().replace(/^SpellAbility\.Land$/, 'Land').replace(/^Spell\b/, 'Card').replace(/^Card\.(Instant|Sorcery|Artifact|Creature|Enchantment|Planeswalker|Battle)\b/, '$1')).join(',');
  try { return matchesFilter(fc, card, o); } catch { return true; }
}

registerEffect('Play', {
  handledParams: ['Defined', 'Valid', 'ValidSA', 'ValidZone', 'WithoutManaCost', 'Amount', 'Controller', 'Optional', 'ReplaceGraveyard', 'ReplaceGraveyardValid', 'ForgetPlayed', 'RememberPlayed', 'ValidTgts', 'TgtZone', 'TgtPrompt', 'DefinedDesc', 'AILogic', 'StackDescription', 'CopyCard', 'CopyFromChosenName', 'PlayCost', 'ShowCardToActivator', 'WithTotalCMC', 'PlayRaiseCost', 'PlayReduceCost', 'AllowRepeats', 'ShowCards', 'ManaConversion', 'ForgetRemembered', 'ImprintPlayed', 'CastFaceDown', 'ReplaceIlluMask'],
  aiKind: 'draw',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const who: PlayerId = p.Controller ? resolveDefined(ctx, p.Controller).players[0] ?? ctx.controller : ctx.controller;
    let cands: GameObject[];
    // Garth One-Eye
    let named: GameObject | undefined;
    if (p.CopyFromChosenName === 'True') {
      const def = g.db.byName.get((ctx.source?.chosen.name ?? '').toLowerCase());
      if (!def) return;
      named = newObject(g, { owner: who, controller: who, zone: 'exile', cardId: def.id, faceIndex: 0 });
      g.s.lists[who].exile.push(named.id);
      cands = [named];
    } else if (p.ValidTgts !== undefined) cands = ctx.targets.filter((t) => t.kind === 'object').map((t) => g.obj(t.id)).filter((o): o is GameObject => !!o);
    else if (p.Defined) cands = resolveDefined(ctx, p.Defined).objects.map((o) => g.obj(o.id)).filter((o): o is GameObject => !!o);
    else {
      const zones = (p.ValidZone ?? 'Hand').toLowerCase().split(',').map((z) => z.trim());
      if (p.CastFaceDown === 'True') g.s.maskMana = ctx.item?.manaSpent ?? { total: 0 };
      const fc = filterCtxOf(ctx);
      fc.controller = who;
      cands = zones.flatMap((z) => g.inZone(z as 'hand')).filter((o) => matchesFilter(fc, p.Valid ?? 'Card.YouOwn', o));
    }
    const isLand = (o: GameObject) => (g.def(o)?.faces[0]?.types.cardTypes.map((x) => x.toLowerCase()) ?? chars(g, o).types).includes('land');
    // CR 305.1
    const landOk = ab.api === 'Play' && (!p.ValidSA || /\bSpellAbility\.Land\b/.test(p.ValidSA)) && g.s.activePlayer === who && landDropLeft(g, who);
    cands = cands.filter((o) => o.zone !== 'battlefield' && o.zone !== 'stack' && (!isLand(o) || (landOk && landDropLeft(g, who, o))) && saOk(ctx, p.ValidSA, o));
    cands = cands.filter((o) => isLand(o) || !queryStatic(g, 'CantBeCast', o, { player: who }));
    const drop = (o: GameObject) => {
      if (g.s.objects[o.id]?.zone !== 'exile') return;
      g.s.lists[who].exile = g.s.lists[who].exile.filter((x) => x !== o.id);
      delete g.s.objects[o.id];
      g.touch();
    };
    if (!cands.length) { if (named) drop(named); return; }
    const amount = p.Amount === 'All' ? cands.length : p.Amount !== undefined ? Math.max(0, evalNum(ctx, p.Amount)) : 1;
    const optional = p.Optional === 'True';
    const free = p.WithoutManaCost === 'True';
    // CR 107.3b
    const noX = (list: GameObject[]) => {
      const names = free ? [...new Set(list.filter((o) => /\{X\}/.test(g.face(o).manaCost ?? '')).map((o) => g.nameOf(o)))] : [];
      return names.length ? ` (X is 0 for ${names.join(', ')})` : '';
    };
    let played = 0;
    // Primeval Spawn, Rod of Absorption
    let budget = p.WithTotalCMC !== undefined ? Math.max(0, evalNum(ctx, p.WithTotalCMC)) : Infinity;
    const mv = (o: GameObject) => chars(g, o).cmc;
    let queue: GameObject[] = [];
    let batch = false;
    let missed = false;
    while (played < amount && cands.length) {
      cands = cands.filter((o) => mv(o) <= budget);
      if (!cands.length) break;
      let pick: GameObject | undefined;
      const left = Math.min(amount - played, cands.length);
      if (batch && !queue.length) {
        if (!missed) break;
        batch = false;
      }
      if (!batch && optional && left > 1 && p.AllowRepeats !== 'True') {
        const how = `${ctx.sourceName}: choose cards to cast${free ? ' without paying their mana costs' : ''}, in the order you want to cast them${noX(cands)}`;
        queue = yield* chooseCards(ctx, who, cands, 0, left, how, 'other', budget === Infinity ? undefined : totalRule(g, cands, 'mana value', budget), false, { does: 'cast' });
        if (!queue.length) break;
        batch = true;
        missed = false;
      }
      if (batch) {
        const next = queue.shift()!;
        pick = cands.find((o) => o.id === next.id && g.obj(o.id)?.zone === next.zone);
        if (!pick) { missed = true; continue; }
      } else
      if (cands.length === 1 && (amount >= 1)) {
        pick = cands[0];
        if (optional && !(yield* yesNo(ctx, who, `${ctx.sourceName}: cast ${g.nameOf(pick)}${free ? ' without paying its mana cost' : ''}${noX([pick])}?`))) break;
      } else {
        const ch = yield* chooseCards(ctx, who, cands, optional ? 0 : 1, 1, `${ctx.sourceName}: choose a card to cast${free ? ' without paying its mana cost' : ''}${noX(cands)}`, 'other', undefined, false, { does: free ? 'cast without paying its mana cost' : 'cast' });
        pick = ch[0];
      }
      if (!pick) break;
      // Chandra, Pyromaster
      if (p.AllowRepeats !== 'True') cands = cands.filter((o) => o.id !== pick!.id);
      if (isLand(pick)) {
        if (!landDropLeft(g, who)) { missed = true; continue; }
        if (pick.faceDown) { pick.faceDown = false; g.touch(); }
        yield* playLand(g, who, pick.id, 0);
        played++;
        continue;
      }
      if (pick.faceDown && pick.zone === 'exile') { pick.faceDown = false; g.touch(); }
      if (p.CopyCard === 'True' || named) {
        // CR 707.12: Isochron Scepter, Mizzix's Mastery
        const copy = named ?? newObject(g, { owner: who, controller: who, zone: 'exile', cardId: pick.cardId, faceIndex: pick.faceIndex, copyFace: pick.copyFace });
        if (!named) g.s.lists[who].exile.push(copy.id);
        const before = g.s.stack.length;
        const ok = yield* castNow(ctx, ab, who, copy, free, true);
        const item = g.s.stack.length > before ? g.s.stack[g.s.stack.length - 1] : undefined;
        // CR 707.10, 111.12
        if (ok && item) { item.isCopy = true; const so = g.obj(item.id); if (so) so.isToken = true; played++; }
        else if (g.s.objects[copy.id]?.zone === 'exile') {
          drop(copy);
          missed = true;
        }
        continue;
      }
      const cost = mv(pick);
      const ok = yield* castNow(ctx, ab, who, pick, free);
      if (ok) { played++; budget -= cost; } else missed = true;
    }
    if (named) drop(named);
  },
});

function* castNow(ctx: Ctx, ab: ScriptAbility, who: PlayerId, card: GameObject, free: boolean, copy = false): Gen<boolean> {
  const g = ctx.g;
  const name = g.nameOf(card);
  // PlayCost$: Amped Raptor, Mind's Dilation, The Face of Boe
  const asked = !free && ab.params.PlayCost ? ab.params.PlayCost.trim() : undefined;
  const cost = asked === 'SuspendCost' ? chars(g, card).keywords.find((k) => k.startsWith('Suspend:'))?.split(':')[2] : asked;
  if (asked && !cost) return false;
  const set = () => { forcedPlay.objId = card.id; forcedPlay.free = free; forcedPlay.copy = copy; forcedPlay.more = ab.params.PlayRaiseCost?.trim(); forcedPlay.less = ab.params.PlayReduceCost ? evalNum(ctx, ab.params.PlayReduceCost) : undefined; forcedPlay.cost = cost; forcedPlay.alt = ab.params.CastFaceDown === 'True' ? 'facedown' : cost ? 'altcost' : undefined; forcedPlay.anyMana = /AnyType->AnyType/.test(ab.params.ManaConversion ?? '') ? 'type' : /AnyType->AnyColor/.test(ab.params.ManaConversion ?? '') ? 'color' : undefined; };
  const clear = () => { forcedPlay.objId = null; forcedPlay.copy = undefined; forcedPlay.more = undefined; forcedPlay.less = undefined; forcedPlay.cost = undefined; forcedPlay.alt = undefined; forcedPlay.anyMana = undefined; };
  set();
  let opts;
  try { opts = castOptionsFor(g, who, card); } finally { clear(); }
  if (!opts.length) return false;
  const before = g.s.stack.length;
  set();
  let ok = false;
  try {
    ok = yield* castSpell(g, who, card.id, 0);
  } finally { clear(); }
  if (!ok) { g.log(`${g.pn(who)} doesn't cast ${name}.`); return false; }
  const item = g.s.stack[g.s.stack.length - 1];
  if (item && g.s.stack.length > before && ab.params.ReplaceGraveyard === 'Exile') {
    const valid = ab.params.ReplaceGraveyardValid;
    const types = valid ? valid.split(',').map((x) => x.trim().toLowerCase()) : null;
    const it = g.obj(item.id);
    if (!types || (it && chars(g, it).types.some((t) => types.includes(t)))) item.exileAfter = true;
  }
  if (ab.params.ReplaceIlluMask === 'True' && item) { const it = g.obj(item.id); if (it) (it.special ??= {}).illusion = true; }
  if (ab.params.RememberPlayed === 'True' && item) ctx.remembered.push(item.id);
  if (ab.params.ForgetPlayed === 'True') { const i = ctx.remembered.indexOf(card.id); if (i >= 0) ctx.remembered.splice(i, 1); }
  // Yennett, Cryptic Sovereign
  if (ab.params.ForgetRemembered === 'True') ctx.remembered.length = 0;
  if (ab.params.ImprintPlayed === 'True') ctx.imprinted.push(item?.id ?? card.id);
  return true;
}

function landDropLeft(g: Ctx['g'], who: PlayerId, card?: GameObject): boolean {
  const p = g.player(who);
  if (queryStatic(g, 'CantPlayLand', who, { card })) return false;
  return p.landsPlayed < 1 + p.landsPlayableExtra + staticAmount(g, 'AdditionalLandDrop', who) + extraLandPlays(g, who);
}

/** CR 608.2g */
export function* castSpecial(g: Ctx['g'], who: PlayerId, card: GameObject, o: { free?: boolean; cost?: string; alt: string }): Gen<boolean> {
  const set = () => { forcedPlay.objId = card.id; forcedPlay.free = !!o.free; forcedPlay.cost = o.cost; forcedPlay.alt = o.alt; };
  const clear = () => { forcedPlay.objId = null; forcedPlay.more = undefined; forcedPlay.less = undefined; forcedPlay.cost = undefined; forcedPlay.alt = undefined; };
  set();
  let opts;
  try { opts = castOptionsFor(g, who, card); } finally { clear(); }
  if (!opts.length) return false;
  set();
  try { return yield* castSpell(g, who, card.id, 0); } finally { clear(); }
}

// CR 702.62b
const isSuspended = (g: Ctx['g'], o: GameObject) => o.zone === 'exile' && (o.counters.TIME ?? 0) > 0 && (!!o.suspended || chars(g, o).keywords.some((k) => /^Suspend\b/.test(k)));

// CR 702.62
registerEffect('SuspendTick', {
  handledParams: [],
  *resolve(ctx) {
    const g = ctx.g;
    const card = ctx.source ? g.obj(ctx.source.id) : undefined;
    if (!card || !isSuspended(g, card)) return;
    const n = card.counters.TIME ?? 0;
    if (n <= 0) return;
    removeCounters(g, { kind: 'object', id: card.id }, 'TIME', 1);
    g.log(`${g.r(card)} has ${n - 1} time counter${n - 1 === 1 ? '' : 's'} left.`);
    if (n - 1 > 0) return;
    const ok = yield* castSpecial(g, card.owner, card, { free: true, alt: 'suspend' });
    if (!ok) g.log(`${g.pn(card.owner)} can't cast ${g.nameOf(card)}; it stays exiled.`);
  },
});

// CR 702.94
registerEffect('MiracleCast', {
  handledParams: ['MiracleCost'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const card = ctx.source ? g.obj(ctx.source.id) : undefined;
    if (!card || card.zone !== 'hand') return;
    const cost = (ab.params.MiracleCost ?? '0').trim();
    g.log(`${g.pn(card.owner)} reveals ${g.r(card)} (miracle).`);
    const ok = yield* castSpecial(g, card.owner, card, { cost, alt: 'miracle' });
    if (!ok) g.log(`${g.pn(card.owner)} doesn't cast ${g.nameOf(card)} for its miracle cost.`);
  },
});

// CR 702.35
registerEffect('MadnessCast', {
  handledParams: ['MadnessCost'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const card = ctx.source ? g.obj(ctx.source.id) : undefined;
    if (!card || card.zone !== 'exile' || !card.madness) return;
    const cost = (ab.params.MadnessCost ?? '0').trim();
    let cast = false;
    if (yield* yesNo(ctx, card.owner, `Cast ${g.nameOf(card)} for its madness cost (${cost})?`)) cast = yield* castSpecial(g, card.owner, card, { cost, alt: 'madness' });
    if (!cast) {
      const still = g.obj(card.id);
      if (still && still.zone === 'exile') yield* moveObject(g, still.id, 'graveyard', {});
    }
  },
});

// CR 701.55
registerEffect('TimeTravel', {
  handledParams: ['Amount'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const me = ctx.controller;
    const times = Math.max(1, num(ctx, ab, 'Amount', 1));
    for (let k = 0; k < times; k++) {
      const cands = [
        ...g.inZone('exile', me).filter((o) => o.owner === me && isSuspended(g, o)),
        ...g.battlefieldOf(me).filter((o) => (o.counters.TIME ?? 0) > 0),
      ];
      for (const o of cands) {
        const cur = g.obj(o.id);
        if (!cur) continue;
        const n = cur.counters.TIME ?? 0, waits = isSuspended(g, cur);
        const resp = yield {
          kind: 'chooseOption', purpose: 'other', player: me, sourceId: cur.id, prompt: `Time travel: ${g.nameOf(cur)} has ${n} time counter${n === 1 ? '' : 's'}`,
          options: [{ id: 'remove', label: 'Remove one' }, { id: 'add', label: 'Add one' }, { id: 'leave', label: 'Leave it' }], min: 1, max: 1, cancellable: false,
        };
        const pick = resp.kind === 'options' ? resp.ids[0] : 'leave';
        if (pick === 'add') { cur.counters.TIME = n + 1; g.touch(); g.log(`${g.pn(me)} adds a time counter to ${g.r(cur)}.`); }
        else if (pick === 'remove') {
          removeCounters(g, { kind: 'object', id: cur.id }, 'TIME', 1);
          g.log(`${g.pn(me)} removes a time counter from ${g.r(cur)}.`);
          if (waits && n - 1 === 0) {
            const ok = yield* castSpecial(g, cur.owner, cur, { free: true, alt: 'suspend' });
            if (!ok) g.log(`${g.pn(cur.owner)} can't cast ${g.nameOf(cur)}; it stays exiled.`);
          }
        }
      }
    }
  },
});

/** Illusionary Mask: the mana cost could be paid with some of the mana spent on X. */
registerFilterProp('CanPayManaCost', (fc, c) => {
  const o = typeof c === 'string' ? undefined : fc.g.obj((c as GameObject).id);
  const spent = fc.g.s.maskMana;
  if (!o || !spent) return false;
  const pool: Record<string, number> = { ...(spent.byColor as Record<string, number> | undefined) };
  pool.C = spent.total - Object.values(pool).reduce((a, n) => a + n, 0);
  const take = (opts: string[]) => { const k = opts.find((x) => (pool[x] ?? 0) > 0); if (k) pool[k]--; return !!k; };
  const slots = parseManaCost(fc.g.def(o)?.faces[0]?.manaCost).slots;
  let generic = 0;
  // one-colour pips first, then the ones with a choice
  for (const s of [...slots].sort((a, b) => Number(a.t === 'hybrid') - Number(b.t === 'hybrid'))) {
    if (s.t === 'color' && !take([s.c])) return false;
    else if (s.t === 'colorless' && !take(['C'])) return false;
    else if (s.t === 'phyrexian' || s.t === 'hybrid') { if (!take(s.opts)) return false; }
    else if (s.t === 'twobrid' && !take([s.c])) generic += 2;
    else if (s.t === 'generic') generic += s.n;
    else if (s.t === 'snow') generic += 1;
  }
  return generic <= Object.values(pool).reduce((a, n) => a + n, 0);
});
