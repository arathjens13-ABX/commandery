import { blockerLimits } from './statics/misc.js';
// Combat (CR 506-511). No damage assignment order (Foundations rules): attackers with several blockers use a
// `distribute` decision. Commander damage is tracked in ops.dealDamage.
import { extraBlocks } from './statics/continuous.js';
import { formBands, spreadBlocks, defenderAssigns } from './banding.js';
import type { CombatCost, PlayerId, ObjectId, TargetRef } from '@commandery/shared';
import { FORMATS } from '@commandery/shared';
import { restoreSnapshot, type G } from './core.js';
import type { GameObject, CombatAttacker } from './state.js';
import type { Gen } from './util.js';
import type { Ctx } from './registry.js';
import { chars, hasKeyword, keywordArgs, type Chars } from './characteristics.js';
import { isSummoningSick, parseCosts, canPayParts, payParts } from './costs.js';
import { svarAbility } from './abilities.js';
import { queryStatic, staticAmount, activeStatics } from './statics.js';
import { getStatic } from './registry.js';
import { ctxForSource, evalNum } from './values.js';
import { offerUnlessCost } from './resolve.js';
import { canAffordSlots, payManaCostFor } from './cast.js';
import { tapObject, dealDamage, hasProtectionFrom } from './ops.js';
import { addEffect } from './effectsUtil.js';
import { emit } from './events.js';
import { matchesFilter, filterCtxFor } from './filters.js';

// ------------------------------------------------------------------------------------------------ attack
export function canAttackAtAll(g: G, o: GameObject): boolean {
  if (o.phasedOut || o.zone !== 'battlefield' || o.tapped) return false;
  const c = chars(g, o);
  if (!c.types.includes('creature')) return false;
  if (hasKeyword(c, 'Defender') && !queryStatic(g, 'CanAttackDefender', o)) return false;
  if (isSummoningSick(g, o) && !queryStatic(g, 'CanAttackIfHaste', o)) return false;
  if (queryStatic(g, 'CantAttack', o)) return false;
  if (c.keywords.some((k) => /^CARDNAME can't attack( or block)?\.?$/.test(k))) return false;
  return true;
}

/** Players who goaded `o` (effects still running). */
export function goaders(g: G, o: GameObject): PlayerId[] {
  const out: PlayerId[] = [];
  for (const e of g.s.effects) if (e.mods.goadedBy && e.objs?.includes(o.id) && !out.includes(e.mods.goadedBy)) out.push(e.mods.goadedBy);
  // "Enchanted creature ... is goaded" (Impetus cycle, Bloodthirsty Blade): a Continuous static with Goad$ True
  if (o.zone === 'battlefield') for (const sc of activeStatics(g, 'Continuous')) {
    const p = sc.st.params;
    if (p.Goad !== 'True' || out.includes(sc.controller)) continue;
    const d = p.AffectedDefined;
    let ok: boolean;
    if (d === 'Enchanted' || d === 'Equipped' || d === 'AttachedBy Self') ok = sc.source.attachedTo === o.id && (!p.Affected || matchesFilter(filterCtxFor(g, sc.controller, sc.source, sc.svars), p.Affected, o));
    else if (d) ok = false;
    else ok = matchesFilter(filterCtxFor(g, sc.controller, sc.source, sc.svars), p.Affected ?? 'Card.Self', o);
    if (ok) out.push(sc.controller);
  }
  return out;
}

export function attackTargetsFor(g: G, o: GameObject): TargetRef[] {
  const all = attackTargetsRaw(g, o);
  // an encore token copy attacks the opponent it was made for, if able (702.141)
  const encore = o.special?.['encoreFor'] as string | undefined;
  if (encore) { const only = all.filter((t) => t.kind === 'player' && t.id === encore); if (only.length) return only; }
  // a goaded creature attacks a player other than the goading players if able (701.15b)
  const gs = goaders(g, o);
  if (!gs.length) return all;
  const owner = (t: TargetRef) => (t.kind === 'player' ? t.id : g.obj(t.id)?.controller ?? '');
  const others = all.filter((t) => !gs.includes(owner(t)));
  return others.length ? others : all;
}

function attackTargetsRaw(g: G, o: GameObject): TargetRef[] {
  const out: TargetRef[] = [];
  const me = o.controller;
  for (const p of g.alivePlayers()) {
    if (p.id === me) continue;
    if (queryStatic(g, 'CantAttack', o, { defender: p.id })) continue;
    // a defender that may attack only some players
    if (hasKeyword(chars(g, o), 'Defender') && !queryStatic(g, 'CanAttackDefender', o, { defender: p.id })) continue;
    out.push({ kind: 'player', id: p.id });
    for (const pw of g.battlefieldOf(p.id)) {
      const c = chars(g, pw);
      if (c.types.includes('planeswalker') || c.types.includes('battle')) out.push({ kind: 'object', id: pw.id });
    }
  }
  return out;
}

/** "If a creature you control attacks, this creature also attacks if able" (Ekundu Cyclops, Magnetic Web). */
function applyAttackRequirements(g: G, declared: CombatAttacker[], list: { id: ObjectId; canAttack: TargetRef[] }[]): void {
  for (const sc of activeStatics(g, 'AttackRequirement')) {
    const fc = filterCtxFor(g, sc.controller, sc.source, sc.svars);
    const leader = declared.find((a) => { const o = g.obj(a.id); return !!o && matchesFilter(fc, sc.st.params.ValidCard ?? 'Creature', o); });
    if (!leader) continue;
    for (const x of list) {
      const o = g.obj(x.id);
      if (!o || declared.some((a) => a.id === x.id) || !matchesFilter(fc, sc.st.params.ValidAttacker ?? 'Card.Self', o)) continue;
      const tgt = x.canAttack.find((t) => t.kind === leader.target.kind && t.id === leader.target.id) ?? x.canAttack[0];
      const defender = tgt.kind === 'player' ? tgt.id : g.obj(tgt.id)?.controller ?? '';
      declared.push({ id: x.id, target: tgt, defender, blockedBy: [], blocked: false });
      g.log(`${g.r(x.id)} attacks too.`, { kind: 'game' });
    }
  }
}

/** AttackRestrict statics (Crawlspace, Silent Arbiter, Tomik's planeswalker): attackers past the limit are removed, last declared first. */
function applyAttackRestrict(g: G, declared: CombatAttacker[]): void {
  for (const sc of activeStatics(g, 'AttackRestrict')) {
    const max = parseInt(sc.st.params.MaxAttackers ?? '', 10);
    if (!Number.isFinite(max)) continue;
    const vd = sc.st.params.ValidDefender;
    const hits = declared.filter((a) => !vd ? true
      : vd === 'You' ? a.defender === sc.controller && a.target.kind === 'player'
        : vd === 'Card.Self' ? a.target.kind === 'object' && a.target.id === sc.source.id
          : matchesFilter(filterCtxFor(g, sc.controller, sc.source, sc.svars), vd, a.target.id));
    if (hits.length <= max) continue;
    const drop = new Set(hits.slice(max).map((a) => a.id));
    for (let i = declared.length - 1; i >= 0; i--) if (drop.has(declared[i].id)) declared.splice(i, 1);
    g.log(`${g.r(sc.source)} allows no more than ${max} attacker${max === 1 ? '' : 's'}${vd === 'You' ? ` against ${g.pn(sc.controller)}` : ''}: ${drop.size} creature${drop.size === 1 ? '' : 's'} don't attack.`, { kind: 'game' });
  }
}

/** Players a MustAttack$ static points this creature at. Words the engine can't read point nowhere (any attack will do). */
function mustAttackPlayers(g: G, o: GameObject): PlayerId[] {
  const out: PlayerId[] = [];
  for (const sc of activeStatics(g, 'MustAttack')) {
    const spec = sc.st.params.MustAttack;
    if (!spec || !getStatic('MustAttack')?.applies?.(sc, o, {})) continue;
    for (const p of g.alivePlayers()) {
      const id = p.id;
      const host = sc.source.attachedTo ? g.obj(sc.source.attachedTo) : undefined;
      let ok: boolean;
      if (spec === 'EnchantedController') ok = host?.controller === id;
      else if (spec === 'CardOwner') ok = sc.source.owner === id;
      else if (spec === 'Player.Other') ok = id !== sc.controller;
      else if (spec === 'RememberedPlayer' || spec === 'Remembered') ok = matchesFilter(filterCtxFor(g, sc.controller, sc.source, sc.svars), 'Player.IsRemembered', id);
      else if (spec === 'Player') ok = false;
      else ok = matchesFilter(filterCtxFor(g, sc.controller, sc.source, sc.svars), spec, id);
      if (ok) out.push(id);
    }
  }
  return out;
}

export function* declareAttackers(g: G): Gen<void> {
  const s = g.s;
  const ap = s.activePlayer;
  const cands = g.battlefieldOf(ap).filter((o) => canAttackAtAll(g, o));
  s.combat = { attackers: [], attackersDeclared: false, blockersDeclared: false, blocks: {}, dealtFirstStrike: [] };
  if (cands.length === 0) { s.combat.attackersDeclared = true; return; }
  const list = cands.map((o) => ({ id: o.id, canAttack: attackTargetsFor(g, o), mustAttack: queryStatic(g, 'MustAttack', o) || goaders(g, o).length > 0 || !!o.special?.['encoreFor'] })).filter((x) => x.canAttack.length > 0);
  if (list.length === 0) { s.combat.attackersDeclared = true; return; }
  // "attacks that player each combat if able" (Public Enemy, Galactus): the other choices go away
  for (const x of list) {
    const o = g.obj(x.id)!;
    const wanted = mustAttackPlayers(g, o);
    // "attack CARDNAME if able" (Gideon Jura): the planeswalker that made the effect
    const hosts = activeStatics(g, 'MustAttack').filter((sc) => sc.st.params.MustAttack === 'EffectSource' && getStatic('MustAttack')?.applies?.(sc, o, {}));
    const only = x.canAttack.filter((t) => (t.kind === 'player' ? wanted.includes(t.id) : hosts.some((sc) => sc.source.id === t.id)));
    if (only.length) x.canAttack = only;
  }
  // Master Warcraft: another player declares these attacks
  const decider = (g.s.attackDeciders ?? []).filter((d) => d.turn === g.s.turn && d.by !== ap && g.player(d.by)?.status === 'playing').map((d) => d.by).pop();
  const resp = yield { kind: 'declareAttackers', player: decider ?? ap, prompt: 'Declare attackers', attackers: list };
  const attacks = resp.kind === 'attackers' ? resp.attacks : [];
  const declared: CombatAttacker[] = [];
  for (const a of attacks) {
    const o = g.obj(a.attacker);
    if (!o) continue;
    const defender = a.target.kind === 'player' ? a.target.id : g.obj(a.target.id)?.controller ?? '';
    declared.push({ id: o.id, target: a.target, defender, blockedBy: [], blocked: false });
  }
  applyAttackRequirements(g, declared, list);
  applyAttackRestrict(g, declared);
  // "Each opponent must attack with at least one creature each combat if able" (Seeker of Slaanesh)
  if (declared.length === 0 && queryStatic(g, 'PlayerMustAttack', ap)) {
    const pick = list[0];
    const tgt = pick.canAttack[0];
    const defender = tgt.kind === 'player' ? tgt.id : g.obj(tgt.id)?.controller ?? '';
    declared.push({ id: pick.id, target: tgt, defender, blockedBy: [], blocked: false });
    g.log(`${g.r(pick.id)} must attack (${g.pn(ap)} must attack with at least one creature each combat).`, { kind: 'game' });
  }
  // "Each opponent must attack you or a planeswalker you control with at least one creature" (Trove of Temptation)
  for (const sc of activeStatics(g, 'PlayerMustAttack')) {
    const want = sc.st.params.MustAttack;
    if (!want || !matchesFilter(filterCtxFor(g, sc.controller, sc.source, sc.svars), sc.st.params.ValidPlayer ?? 'Player', ap as never)) continue;
    const meets = (t: TargetRef) => (t.kind === 'player' ? t.id === sc.controller : g.obj(t.id)?.controller === sc.controller);
    if (declared.some((d) => meets(d.target))) continue;
    for (const item of list) {
      const tgt = item.canAttack.find(meets);
      if (!tgt) continue;
      const had = declared.findIndex((d) => d.id === item.id);
      if (had >= 0) declared.splice(had, 1);
      declared.push({ id: item.id, target: tgt, defender: sc.controller, blockedBy: [], blocked: false });
      g.log(`${g.r(item.id)} must attack ${g.pn(sc.controller)} (${g.r(sc.source.id)}).`, { kind: 'game' });
      break;
    }
  }
  // "can only attack alone" (Master of Cruelties) and "can't attack unless ... also attacks" (Scarred Puma, Okk, Orcish Conscripts)
  for (let i = declared.length - 1; i >= 0; i--) {
    if (i >= declared.length) continue;
    const o = g.mustObj(declared[i].id);
    const kws = chars(g, o).keywords;
    const others = declared.filter((d) => d.id !== o.id).map((d) => g.mustObj(d.id));
    const why = kws.includes('CARDNAME can only attack alone.') && others.length ? 'can only attack alone' : companionMissing(g, o, others, 'attack');
    if (why) { g.log(`${g.r(o.id)} ${why}.`, { kind: 'game' }); declared.splice(i, 1); i = declared.length; } // losing one may strand another: check again
  }
  // "CARDNAME can't attack alone" / "can't attack or block alone" (Bonded Construct, Ember Beast): dropped when nothing else attacks
  if (declared.length === 1 && chars(g, g.mustObj(declared[0].id)).keywords.some((k) => /^CARDNAME can't attack (or block )?alone\.?$/.test(k))) {
    g.log(`${g.r(declared[0].id)} can't attack alone.`, { kind: 'game' });
    declared.length = 0;
  }
  yield* payAttackTaxes(g, ap, declared);
  yield* formBands(g, decider ?? ap, declared);
  s.combat.attackers = declared;
  for (const a of declared) if (list.find((x) => x.id === a.id)?.mustAttack) a.forced = true;
  { const t = (s.turnInfo.tally ??= {}); for (const a of declared) { const ao = g.obj(a.id); if (ao) (ao.special ??= {}).lastAttackTurn = s.turn; t[`attacked:${ap}>${a.defender}`] = 1; t[`atkby:${a.id}>${a.defender}`] = 1; t[`atkcount:${a.id}`] = (t[`atkcount:${a.id}`] ?? 0) + 1; } }
  s.combat.attackersDeclared = true;
  for (const a of declared) {
    const o = g.mustObj(a.id);
    if (!hasKeyword(chars(g, o), 'Vigilance') && !queryStatic(g, 'AttackVigilance', o)) tapObject(g, o, true, { attacker: true });
    o.flags['attacked'] = true;
    s.turnInfo.attacked.push(o.id);
  }
  yield* optionalAttackCosts(g, ap, declared);
  g.touch();
  if (declared.length) {
    // one clause per defender: "Bot 2 attacks Guest with X, Y; attacks Bot 3 with Z."
    const groups = new Map<string, { label: string; ids: string[] }>();
    for (const a of declared) {
      const key = a.target.kind === 'player' ? 'p:' + a.target.id : 'o:' + a.target.id;
      let label: string;
      if (a.target.kind === 'player') label = g.pn(a.target.id);
      else {
        const t = g.obj(a.target.id);
        label = t ? `${g.r(t.id)} (${g.pn(t.controller)})` : g.pn(a.defender);
      }
      const grp = groups.get(key) ?? { label, ids: [] };
      grp.ids.push(a.id);
      groups.set(key, grp);
    }
    const clauses = [...groups.values()].map((grp) => `attacks ${grp.label} with ${grp.ids.map((id) => g.r(id)).join(', ')}`);
    g.log(`${g.pn(ap)} ${clauses.join('; ')}.`, { kind: 'action', player: ap });
    for (const a of declared) emit(g, { type: 'Attacks', card: a.id, player: ap, defender: a.target, attackers: declared.map((x) => x.id) });
    emit(g, { type: 'AttackersDeclared', player: ap, attackers: declared.map((x) => x.id) });
  }
}

type CreatureState = CombatCost['creatures'][number]['state'];

/** Offers the cost of attacking or blocking with some creatures. Every question on the way (pay or not, which lands) says
 *  which creatures it is for. */
function* offerCombatCost(ctx: Ctx, payer: PlayerId, cost: string, about: CombatCost, what: string): Gen<boolean> {
  const mana = /^\d+$/.test(cost) ? `{${cost}}` : undefined;
  ctx.sourceName = `${about.by.join(' / ') || 'Combat cost'} (${what})`;
  return yield* aboutCombatCost(ctx.g, offerUnlessCost(ctx, payer, cost, true), about, what, mana);
}

/** Runs a payment, telling every question it asks which creatures it is for. */
function* aboutCombatCost(g: G, gen: Gen<boolean>, about: CombatCost, what: string, mana?: string): Gen<boolean> {
  // log lines take [[id]] and turn it into a card link; a question needs the name itself
  const named = (text: string) => text.replace(/\[\[(o\d+)\]\]/g, (_m, id: ObjectId) => { const o = g.obj(id); return !o ? 'that card' : o.faceDown ? 'the face-down creature' : g.nameOf(o); });
  let step = gen.next();
  while (!step.done) {
    const d = { ...step.value, combatCost: about, prompt: named(step.value.prompt) };
    if (d.kind === 'chooseOption' && d.options[0]?.id === 'yes') {
      if (mana) d.prompt = named(`Pay ${mana} for ${what}?`);
      d.options = d.options.map((o) => (o.id === 'yes' ? (mana ? { ...o, label: `Pay ${mana}` } : o) : { ...o, hint: `it won't ${about.doing}` }));
    } else if (d.kind === 'payMana' && d.cost === mana) d.prompt = named(`Pay ${mana} for ${what}`);
    step = gen.next(yield d);
  }
  return step.value;
}

/** CantAttackUnless (Propaganda, Ghostly Prison, Sphere of Safety): for a generic mana tax on several attackers the player ticks the
 *  ones to pay for and pays once; any other cost is offered per attacker. An attacker whose tax isn't paid is removed from the declaration (508.1d-h). */
function* payAttackTaxes(g: G, ap: PlayerId, declared: CombatAttacker[]): Gen<void> {
  const statics = activeStatics(g, 'CantAttackUnless');
  if (!statics.length) return;
  const h = getStatic('CantAttackUnless');
  type Tax = typeof statics[number];
  const generic = new Map<ObjectId, { n: number; from: Tax[] }>(); const other: { id: ObjectId; cost: string; sc: Tax }[] = [];
  for (const a of declared) {
    const o = g.obj(a.id); if (!o) continue;
    for (const sc of statics) {
      if (!h?.applies?.(sc, o, { defender: a.defender })) continue;
      const cost = (sc.st.params.Cost ?? '0').trim();
      const ctx = ctxForSource(g, sc.source, sc.svars);
      let n: number | undefined;
      // "pays {X}, where X is the number of counters on that creature" (Nils, Discipline Enforcer)
      if (sc.st.params.RememberingAttacker === 'True') n = Object.values(o.counters).reduce((a, b) => a + Math.max(0, b), 0);
      else if (/^\d+$/.test(cost)) n = parseInt(cost, 10);
      else if (/^[A-Za-z]\w*$/.test(cost) && sc.svars[cost] !== undefined) { try { n = evalNum(ctx, sc.svars[cost]); } catch { n = undefined; } }
      if (n === undefined) other.push({ id: a.id, cost, sc });
      else if (n > 0) { const t = generic.get(a.id); generic.set(a.id, { n: (t?.n ?? 0) + n, from: [...(t?.from ?? []), sc] }); }
    }
  }
  const drop = new Set<ObjectId>();
  // where every taxed attacker stands, for the player who pays
  const state = new Map<ObjectId, CreatureState>(declared.filter((a) => generic.has(a.id) || other.some((x) => x.id === a.id)).map((a) => [a.id, 'waiting']));
  const about = (now: ObjectId[], from: Tax[]): CombatCost => ({
    doing: 'attack', creatures: [...state].map(([id, st]) => ({ id, state: now.includes(id) ? 'now' : st })),
    by: [...new Set(from.map((sc) => (sc.source ? g.nameOf(sc.source) : '')).filter(Boolean))],
  });
  const attacking = (id: ObjectId) => {
    const t = declared.find((a) => a.id === id)!.target;
    return `${g.r(id)} to attack ${t.kind === 'player' ? g.pn(t.id) : g.r(t.id)}`;
  };
  const settle = (id: ObjectId, paid: boolean, left = false) => { if (!paid) drop.add(id); state.set(id, !paid ? 'unpaid' : left ? 'waiting' : 'paid'); };
  function* pickAndPay(ids: ObjectId[], cost: (id: ObjectId) => number): Gen<ObjectId[]> {
    const sum = (of: ObjectId[]) => of.reduce((n, id) => n + cost(id), 0);
    const from = ids.flatMap((id) => generic.get(id)!.from);
    // taking the payment back returns to the choice; the count only guards against an answer that can never pay
    for (let tries = 0; tries < 20; tries++) {
      let most = sum(ids);
      while (most > 0 && !canAffordSlots(g, ap, parseCosts(String(most)).slots)) most--;
      if (ids.every((id) => cost(id) > most)) { g.log(`${g.pn(ap)} can't pay for any of the attackers (${about([], from).by.join(' / ')}).`, { kind: 'game', player: ap }); return []; }
      const resp = yield {
        kind: 'chooseCards', purpose: 'other', player: ap, sourceId: from[0].source?.id, prompt: 'Which attackers do you pay for?', combatCost: about([], from),
        from: ids, min: 0, max: ids.length, cancellable: false, ...(most >= sum(ids) ? { suggested: ids } : {}),
        rule: { text: `You can pay up to {${most}}`, total: { what: 'mana', max: most, value: Object.fromEntries(ids.map((id) => [id, cost(id)])) } },
      };
      const picks = resp.kind === 'cards' ? ids.filter((id) => resp.cards.includes(id)) : [];
      if (!picks.length) return [];
      const mana = `{${sum(picks)}}`;
      const what = picks.length === 1 ? attacking(picks[0]) : `${picks.length === ids.length ? 'all ' : ''}${picks.length} creatures to attack`;
      const now = about(picks, from);
      now.creatures = now.creatures.map((c) => (ids.includes(c.id) && c.state === 'waiting' ? { ...c, state: 'unpaid' } : c));
      const src = generic.get(picks[0])!.from[0];
      const source = src.source && (g.obj(src.source.id) ?? src.source);
      const ctx = ctxForSource(g, source, src.svars);
      const snap = structuredClone(g.s);
      if (yield* aboutCombatCost(g, payManaCostFor(g, ap, parseCosts(String(sum(picks))), source, ctx, true), now, what, mana)) return picks;
      restoreSnapshot(g, snap);
    }
    return [];
  }
  if (generic.size) {
    const ids = [...generic.keys()];
    const hasOther = (id: ObjectId) => other.some((x) => x.id === id);
    // several: tick the ones to pay for, then pay once
    const paid = ids.length > 1 ? yield* pickAndPay(ids, (id) => generic.get(id)!.n) : undefined;
    for (const id of ids) {
      const { n, from } = generic.get(id)!;
      settle(id, paid ? paid.includes(id) : yield* offerCombatCost(ctxForSource(g, from[0].source, from[0].svars), ap, String(n), about([id], from), attacking(id)), hasOther(id));
    }
  }
  for (const [i, x] of other.entries()) {
    if (drop.has(x.id)) continue;
    let paid = false;
    try { paid = yield* offerCombatCost(ctxForSource(g, x.sc.source, x.sc.svars), ap, x.cost, about([x.id], [x.sc]), attacking(x.id)); } catch { paid = false; }
    settle(x.id, paid, other.some((y, j) => j > i && y.id === x.id));
  }
  if (!drop.size) return;
  g.log(`${g.pn(ap)} doesn't pay the attack tax, so ${[...drop].map((id) => g.r(id)).join(', ')} ${drop.size === 1 ? 'doesn\'t' : 'don\'t'} attack.`, { kind: 'game', player: ap });
  for (let i = declared.length - 1; i >= 0; i--) if (drop.has(declared[i].id)) declared.splice(i, 1);
}

/** CantBlockUnless (Archangel of Tithes, Whipgrass Cleric...): each blocking creature that is taxed needs its cost paid, else its block is dropped. */
function* payBlockTaxes(g: G, defender: PlayerId, blocks: { blocker: ObjectId; attacker: ObjectId }[]): Gen<void> {
  const statics = activeStatics(g, 'CantBlockUnless');
  if (!statics.length || !blocks.length) return;
  const h = getStatic('CantBlockUnless');
  const asks: { i: number; cost: string; sc: typeof statics[number] }[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const o = g.obj(blocks[i].blocker); if (!o) continue;
    for (const sc of statics) {
      if (!h?.applies?.(sc, o, { attacker: blocks[i].attacker })) continue;
      const ctx = ctxForSource(g, sc.source, sc.svars);
      let cost = (sc.st.params.Cost ?? '0').trim();
      if (/^[A-Za-z]\w*$/.test(cost) && sc.svars[cost] !== undefined) { try { cost = String(evalNum(ctx, sc.svars[cost])); } catch { cost = '0'; } }
      if (cost !== '0') asks.push({ i, cost, sc });
    }
  }
  const drop = new Set<number>();
  const state = new Map<ObjectId, CreatureState>(asks.map((x) => [blocks[x.i].blocker, 'waiting']));
  for (const [k, x] of asks.entries()) {
    if (drop.has(x.i)) continue;
    const { blocker, attacker } = blocks[x.i];
    const about: CombatCost = {
      doing: 'block', creatures: [...state].map(([id, st]) => ({ id, state: id === blocker ? 'now' : st })),
      by: x.sc.source ? [g.nameOf(x.sc.source)] : [],
    };
    let paid = false;
    try { paid = yield* offerCombatCost(ctxForSource(g, x.sc.source, x.sc.svars), defender, x.cost, about, `${g.r(blocker)} to block ${g.r(attacker)}`); } catch { paid = false; }
    if (!paid) drop.add(x.i);
    const left = asks.some((y, j) => j > k && !drop.has(y.i) && blocks[y.i].blocker === blocker);
    state.set(blocker, left ? 'waiting' : paid ? 'paid' : 'unpaid');
  }
  if (!drop.size) return;
  g.log(`${g.pn(defender)} doesn't pay the block tax, so ${[...drop].map((i) => g.r(blocks[i].blocker)).join(', ')} can't block.`, { kind: 'game', player: defender });
  for (let i = blocks.length - 1; i >= 0; i--) if (drop.has(i)) blocks.splice(i, 1);
}

// ------------------------------------------------------------------------------------------------ block
/** Can `blocker` legally block `attacker`? (509.1b, 702.9, 702.28 ...) */
export function canBlock(g: G, blocker: GameObject, attacker: GameObject): boolean {
  if ((blocker.tapped && !queryStatic(g, 'BlockTapped', blocker)) || blocker.phasedOut) return false;
  const bc = chars(g, blocker);
  const ac = chars(g, attacker);
  if (!bc.types.includes('creature')) return false;
  if (queryStatic(g, 'CantBlock', blocker)) return false;
  if (hasKeyword(bc, 'Decayed')) return false;
  if (bc.keywords.some((k) => /^CARDNAME can't (attack or )?block\.?$/.test(k))) return false;
  if (hasKeyword(ac, 'Flying') && !hasKeyword(bc, 'Flying') && !hasKeyword(bc, 'Reach') && !queryStatic(g, 'CanBlockIfReach', blocker, { attacker })) return false;
  if (hasKeyword(ac, 'Shadow') !== hasKeyword(bc, 'Shadow') && !(hasKeyword(ac, 'Shadow') && queryStatic(g, 'CanBlockIfShadow', blocker, { attacker }))) return false;
  if (hasKeyword(ac, 'Horsemanship') && !hasKeyword(bc, 'Horsemanship')) return false;
  if (hasKeyword(ac, 'Fear') && !(bc.colors.includes('B') || bc.types.includes('artifact'))) return false;
  if (hasKeyword(ac, 'Intimidate') && !(bc.types.includes('artifact') || bc.colors.some((c) => ac.colors.includes(c)))) return false;
  if (hasKeyword(ac, 'Skulk') && (bc.power ?? 0) > (ac.power ?? 0)) return false;
  if (hasKeyword(ac, 'Unblockable') || ac.keywords.some((k) => /^Can't be blocked$/i.test(k))) return false;
  // landwalk
  for (const k of ac.keywords) {
    const lw = /^Landwalk:(.+)$/i.exec(k);
    if (lw && !queryStatic(g, 'IgnoreLandWalk', k) && g.battlefieldOf(blocker.controller).some((l) => chars(g, l).subtypes.includes(lw[1].trim()))) return false;
    const m = /^(Plains|Island|Swamp|Mountain|Forest|Snow|Desert|Nonbasic)walk$/i.exec(k);
    if (m && !queryStatic(g, 'IgnoreLandWalk', `Landwalk:${m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()}`) && g.battlefieldOf(blocker.controller).some((l) => chars(g, l).subtypes.includes(m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()))) return false;
  }
  if (hasProtectionFrom(g, attacker, blocker)) return false;
  if (queryStatic(g, 'CantBlockBy', attacker, { blocker })) return false;
  return true;
}

/** Why `o` can't attack or block with only these companions, or undefined if it can. */
function companionMissing(g: G, o: GameObject, others: GameObject[], doing: 'attack' | 'block'): string | undefined {
  for (const k of chars(g, o).keywords) {
    const m = new RegExp(`^CARDNAME can't ${doing} unless (a creature with greater power|at least two other creatures|a black or green creature)(?: also)? ${doing}s?\\.?$`).exec(k);
    if (!m) continue;
    const ok = m[1] === 'at least two other creatures' ? others.length >= 2
      : m[1] === 'a black or green creature' ? others.some((x) => chars(g, x).colors.some((c) => c === 'B' || c === 'G'))
      : others.some((x) => (chars(g, x).power ?? 0) > (chars(g, o).power ?? 0));
    if (!ok) return `can't ${doing} unless ${m[1]} also ${doing}s`;
  }
  return undefined;
}

const LURE = /^(HIDDEN )?All creatures able to block CARDNAME do so\.?\s*$/;
const MUST_BE_BLOCKED = /^(HIDDEN )?CARDNAME must be blocked if able\.?$/;
/** "must be blocked by exactly one creature if able" (Nacatl War-Pride): a requirement, so a second blocker isn't allowed either. */
const EXACTLY_ONE = /^CARDNAME must be blocked by exactly one creature if able\.?$/;

/**
 * Block requirements (509.1c) the declaration left unmet are filled in: an attacker that "must be blocked if able" gets the first
 * free creature that can block it, and a creature that "blocks this turn if able" (MustBlock effects and statics) blocks the attacker
 * it must block, or the first one it can. Attackers needing two or more blockers (menace) are left alone.
 */
function applyBlockRequirements(g: G, attackers: ObjectId[], entries: { id: ObjectId; canBlock: ObjectId[]; maxBlocks?: number }[], minBlockers: Record<ObjectId, number>, blocks: { blocker: ObjectId; attacker: ObjectId }[]): void {
  // an attacker that left the battlefield before blockers (removed by a trigger at declare-blockers) has no requirements
  attackers = attackers.filter((a) => !!g.obj(a));
  const busy = new Set(blocks.map((b) => b.blocker));
  const add = (blocker: ObjectId, attacker: ObjectId) => { blocks.push({ blocker, attacker }); busy.add(blocker); g.log(`${g.r(blocker)} blocks ${g.r(attacker)} (required).`, { kind: 'game' }); };
  for (const a of attackers) {
    if (minBlockers[a] || blocks.some((b) => b.attacker === a)) continue;
    if (!chars(g, g.mustObj(a)).keywords.some((k) => MUST_BE_BLOCKED.test(k) || EXACTLY_ONE.test(k))) continue;
    const e = entries.find((x) => !busy.has(x.id) && x.canBlock.includes(a));
    if (e) add(e.id, a);
  }
  for (const a of attackers) {
    if (!chars(g, g.mustObj(a)).keywords.some((k) => EXACTLY_ONE.test(k))) continue;
    const mine = blocks.filter((b) => b.attacker === a);
    for (const extra of mine.slice(1)) { blocks.splice(blocks.indexOf(extra), 1); g.log(`${g.r(extra.blocker)} can't block (${g.r(a)} must be blocked by exactly one creature).`, { kind: 'game' }); }
  }
  // "must be blocked by two or more creatures if able" (Gorm the Great): only when two can
  for (const a of attackers) {
    if (!chars(g, g.mustObj(a)).keywords.includes('CARDNAME must be blocked by two or more creatures if able.')) continue;
    const have = blocks.filter((b) => b.attacker === a).length;
    const free = entries.filter((x) => !busy.has(x.id) && x.canBlock.includes(a));
    if (have < 2 && have + free.length >= 2) for (const e of free.slice(0, 2 - have)) add(e.id, a);
  }
  // Lure (509.1c): "All creatures able to block CARDNAME do so", and "All Walls able to block CARDNAME do so"
  // (MustBeBlockedByAll:Creature.Wall). It's a requirement, so it beats whatever else the defender had a blocker doing.
  const wanted = (b: GameObject, id: ObjectId): boolean => {
    const att = g.mustObj(id);
    return chars(g, att).keywords.some((k) => {
      if (LURE.test(k)) return true;
      const spec = /^MustBeBlockedByAll:([^:]+)/.exec(k)?.[1];
      return !!spec && matchesFilter(filterCtxFor(g, att.controller, att), spec, b);
    });
  };
  for (const e of entries) {
    const b = g.obj(e.id);
    if (!b) continue;
    // an attacker that needs more blockers than can reach it (menace with one able creature) asks for nothing
    const lures = e.canBlock.filter((a) => attackers.includes(a) && wanted(b, a) && entries.filter((x) => x.canBlock.includes(a)).length >= (minBlockers[a] ?? 1));
    if (!lures.length) continue;
    const mine = () => blocks.filter((x) => x.blocker === e.id);
    // a creature that can block several keeps as many of them as it is able to
    const room = e.maxBlocks ?? 1;
    for (const a of lures) {
      if (mine().filter((x) => lures.includes(x.attacker)).length >= room) break;
      if (mine().some((x) => x.attacker === a)) continue;
      if (mine().length >= room) {
        const other = mine().find((x) => !lures.includes(x.attacker))!;
        blocks.splice(blocks.indexOf(other), 1);
        g.log(`${g.r(e.id)} can't block ${g.r(other.attacker)}: it has to block ${g.r(a)}.`, { kind: 'game' });
      }
      add(e.id, a);
    }
  }
  const req = g.s.turnInfo.mustBlock ?? {};
  // "blocks each attacking creature this turn if able": as many of them as it can
  for (const e of entries) {
    if (req[e.id] !== '*' || !g.obj(e.id)) continue;
    for (const a of e.canBlock) {
      if (blocks.filter((x) => x.blocker === e.id).length >= (e.maxBlocks ?? 1)) break;
      if (attackers.includes(a) && !minBlockers[a] && !blocks.some((x) => x.blocker === e.id && x.attacker === a)) add(e.id, a);
    }
  }
  for (const e of entries) {
    if (busy.has(e.id)) continue;
    const o = g.obj(e.id);
    if (!o) continue;
    const want = req[e.id];
    if (want === undefined && !queryStatic(g, 'MustBlock', o)) continue;
    const opts = e.canBlock.filter((a) => !minBlockers[a] && (!want || a === want));
    if (opts.length) add(e.id, opts[0]);
  }
}

export function* declareBlockers(g: G): Gen<void> {
  const s = g.s;
  const combat = s.combat;
  if (!combat || combat.attackers.length === 0) return;
  const order = g.apnap(s.activePlayer).filter((p) => p !== s.activePlayer);
  for (const defender of order) {
    if (g.player(defender).status !== 'playing') continue;
    const attacking = combat.attackers.filter((a) => a.defender === defender);
    if (attacking.length === 0) continue;
    const blockers = g.battlefieldOf(defender).filter((o) => (!o.tapped || queryStatic(g, 'BlockTapped', o)) && chars(g, o).types.includes('creature'));
    const entries = blockers
      .map((b) => ({ id: b.id, canBlock: attacking.filter((a) => canBlock(g, b, g.mustObj(a.id))).map((a) => a.id), maxBlocks: 1 + staticAmount(g, 'CanBlockAdditional', b) + extraBlocks(g, b) }))
      .filter((e) => e.canBlock.length > 0);
    if (entries.length === 0) continue;
    const minBlockers: Record<ObjectId, number> = {};
    for (const a of attacking) {
      const ac = chars(g, g.mustObj(a.id));
      let min = 1;
      if (hasKeyword(ac, 'Menace')) min = 2;
      min = Math.max(min, blockerLimits(g, g.mustObj(a.id), defender).min);
      if (min > 1) minBlockers[a.id] = min;
    }
    // Odric, Master Tactician: another player declares this player's blocks
    const decider = (g.s.blockDeciders ?? []).filter((d) => d.turn === g.s.turn && d.by !== defender && g.player(d.by)?.status === 'playing')
      .find((d) => matchesFilter(filterCtxFor(g, d.by, undefined, {}), d.affected, defender))?.by;
    const resp = yield {
      kind: 'declareBlockers', player: decider ?? defender, prompt: 'Declare blockers', attackers: attacking.map((a) => a.id), blockers: entries, minBlockers,
    };
    const blocks = resp.kind === 'blockers' ? [...resp.blocks] : [];
    applyBlockRequirements(g, attacking.map((a) => a.id), entries, minBlockers, blocks);
    // BlockRestrict (Silent Arbiter, Mirri): no more than N creatures may block this combat; later blockers are dropped
    {
      let cap = Infinity;
      for (const sc of activeStatics(g, 'BlockRestrict')) if (getStatic('BlockRestrict')?.applies?.(sc, defender)) cap = Math.min(cap, parseInt(sc.st.params.MaxBlockers ?? '1', 10));
      if (Number.isFinite(cap)) {
        const keep = new Set<string>();
        for (const b of blocks) if (keep.size < cap) keep.add(b.blocker);
        for (let i = blocks.length - 1; i >= 0; i--) if (!keep.has(blocks[i].blocker)) { g.log(`${g.r(blocks[i].blocker)} can't block (blocker limit ${cap}).`, { kind: 'game' }); blocks.splice(i, 1); }
      }
    }
    // "can't be blocked by more than one creature": later blockers of that attacker are dropped
    for (const a of attacking) {
      const { max } = blockerLimits(g, g.mustObj(a.id), defender);
      let n = blocks.filter((b) => b.attacker === a.id).length;
      for (let i = blocks.length - 1; i >= 0 && n > max; i--) {
        if (blocks[i].attacker !== a.id) continue;
        g.log(`${g.r(blocks[i].blocker)} can't block: ${g.r(a.id)} can't be blocked by more than ${max} creature${max > 1 ? 's' : ''}.`, { kind: 'game' });
        blocks.splice(i, 1); n--;
      }
    }
    // "CARDNAME can't block alone" / "can't attack or block alone": its block is dropped when no other creature blocks
    const blockersUsed = new Set(blocks.map((b) => b.blocker));
    if (blockersUsed.size === 1) {
      const only = [...blockersUsed][0];
      const bo = g.obj(only);
      if (bo && chars(g, bo).keywords.some((k) => /^CARDNAME can't (block|attack or block) alone\.?$/.test(k))) {
        g.log(`${g.r(only)} can't block alone.`, { kind: 'game' });
        blocks.length = 0;
      }
    }
    // "can't block unless a creature with greater power also blocks" (Okk, Orcish Conscripts)
    for (let i = blocks.length - 1; i >= 0; i--) {
      if (i >= blocks.length) continue;
      const bo = g.obj(blocks[i].blocker);
      const others = [...new Set(blocks.map((b) => b.blocker))].filter((id) => id !== bo?.id).map((id) => g.mustObj(id));
      const why = bo && companionMissing(g, bo, others, 'block');
      if (bo && why) { g.log(`${g.r(bo.id)} ${why}.`, { kind: 'game' }); blocks.splice(i, 1); i = blocks.length; }
    }
    yield* payBlockTaxes(g, defender, blocks);
    for (const b of blocks) {
      const att = combat.attackers.find((a) => a.id === b.attacker);
      if (!att) continue;
      att.blockedBy.push(b.blocker);
      att.blocked = true;
      (combat.blocks[b.blocker] ??= []).push(b.attacker);
      (s.turnInfo.tally ??= {})[`blk:${b.blocker}>${b.attacker}`] = 1;
    }
  }
  spreadBlocks(g, combat.attackers, combat.blocks);
  combat.blockersDeclared = true;
  g.touch();
  for (const a of combat.attackers) {
    if (a.blocked) {
      g.log(`${g.r(a.id)} is blocked by ${a.blockedBy.map((b) => g.r(b)).join(', ')}.`, { kind: 'action' });
      emit(g, { type: 'AttackerBlocked', card: a.id, blockers: [...a.blockedBy], attackers: [a.id], defender: a.target.kind === 'player' ? a.target : { kind: 'player', id: a.defender } });
      for (const b of a.blockedBy) emit(g, { type: 'Blocks', card: b, attackers: [a.id], blockers: [b] });
    } else emit(g, { type: 'AttackerUnblocked', card: a.id, attackers: [a.id], defender: a.target.kind === 'player' ? a.target : { kind: 'player', id: a.defender } });
  }
  // "Whenever one or more creatures block" (Tide of War): once per combat
  const blocked = combat.attackers.filter((a) => a.blockedBy.length);
  if (blocked.length) emit(g, { type: 'BlockersDeclared', blockers: [...new Set(blocked.flatMap((a) => a.blockedBy))], attackers: blocked.map((a) => a.id) });
  // "Whenever one or more creatures … attack you and aren't blocked" (Coveted Jewel): once per defending player
  const byDef = new Map<string, ObjectId[]>();
  for (const a of combat.attackers) if (!a.blocked) { const d = a.target.kind === 'player' ? a.target.id : a.defender; byDef.set(d, [...(byDef.get(d) ?? []), a.id]); }
  for (const [d, ids] of byDef) emit(g, { type: 'AttackerUnblockedOnce', player: g.s.activePlayer, attackers: ids, defender: { kind: 'player', id: d } });
}

// ------------------------------------------------------------------------------------------------ damage
export function needsFirstStrikeStep(g: G): boolean {
  const combat = g.s.combat;
  if (!combat) return false;
  const ids = new Set<ObjectId>();
  for (const a of combat.attackers) { ids.add(a.id); for (const b of a.blockedBy) ids.add(b); }
  for (const id of ids) {
    const o = g.obj(id);
    if (!o) continue;
    const c = chars(g, o);
    if (hasKeyword(c, 'First Strike') || hasKeyword(c, 'Double Strike')) return true;
  }
  return false;
}

function dealsThisStep(c: Chars, id: ObjectId, step: 'first' | 'regular', dealtFS: ObjectId[]): boolean {
  const fs = hasKeyword(c, 'First Strike');
  const ds = hasKeyword(c, 'Double Strike');
  if (step === 'first') return fs || ds;
  return ds || !dealtFS.includes(id) && !fs || (!dealtFS.includes(id));
}

/** Lethal damage amount for `target` from a source with/without deathtouch. */
export function lethalFor(g: G, target: GameObject, deathtouch: boolean): number {
  const c = chars(g, target);
  if (!c.types.includes('creature')) return 0;
  const need = Math.max(0, (c.toughness ?? 0) - target.damage);
  return deathtouch ? Math.min(1, need) : need;
}

interface Assignment {
  source: ObjectId;
  to: TargetRef;
  amount: number;
}

/** The combat damage a creature assigns: none (AssignNoCombatDamage), its toughness (Doran: CombatDamageToughness) or its power. */
function combatPower(g: G, o: GameObject, c: ReturnType<typeof chars>): number {
  if (queryStatic(g, 'AssignNoCombatDamage', o)) return 0;
  if (queryStatic(g, 'CombatDamageToughness', o)) return c.toughness ?? 0;
  const pw = c.power ?? 0;
  // "if its power is negative, it assigns combat damage as though its power were positive" (Loot, the Anomaly)
  return pw < 0 && queryStatic(g, 'CombatDamageNegatePower', o) ? -pw : pw;
}

/** The damage is exactly what it takes to kill all of them, so only one split is worth making and there is no need to ask. */
const killsAllExactly = (power: number, need: number[]) => need.every((n) => n > 0) && need.reduce((a, n) => a + n, 0) === power;

export function* combatDamage(g: G, step: 'first' | 'regular'): Gen<void> {
  const s = g.s;
  const combat = s.combat;
  if (!combat) return;
  const assignments: Assignment[] = [];
  // lethal damage counts what other creatures are already assigning in this same step (702.19b, 510.1c)
  const lethalLeft = (t: GameObject, deathtouch: boolean): number => {
    const already = assignments.filter((x) => x.to.kind === 'object' && x.to.id === t.id && x.amount > 0);
    if (already.some((x) => { const src = g.obj(x.source); return !!src && hasKeyword(chars(g, src), 'Deathtouch'); })) return 0;
    const need = Math.max(0, lethalFor(g, t, false) - already.reduce((n, x) => n + x.amount, 0));
    return deathtouch ? Math.min(1, need) : need;
  };
  // attackers
  for (const a of combat.attackers) {
    const o = g.obj(a.id);
    if (!o) continue;
    const c = chars(g, o);
    if (!dealsThisStep(c, a.id, step, combat.dealtFirstStrike)) continue;
    const power = combatPower(g, o, c);
    if (power <= 0) continue;
    const trample = hasKeyword(c, 'Trample');
    const dt = hasKeyword(c, 'Deathtouch');
    const blockers = a.blockedBy.map((b) => g.obj(b)).filter((b): b is GameObject => !!b);
    const defenderRef: TargetRef = a.target;
    if (!a.blocked) {
      // "If unblocked, you may have it assign its combat damage to a creature defending player controls" (Cunning Giant)
      if (c.keywords.some((k) => /assign its combat damage to a creature defending player controls/.test(k))) {
        const theirs = g.battlefieldOf(a.defender).filter((x) => chars(g, x).types.includes('creature'));
        if (theirs.length) {
          const r = yield { kind: 'chooseCards', purpose: 'other', player: o.controller, sourceId: o.id, prompt: `${g.nameOf(o)}: deal its damage to a creature instead? (none to hit the player)`, from: theirs.map((x) => x.id), min: 0, max: 1, cancellable: false };
          if (r.kind === 'cards' && r.cards[0]) { assignments.push({ source: a.id, to: { kind: 'object', id: r.cards[0] }, amount: power }); continue; }
        }
      }
      if (g.obj(a.target.kind === 'object' ? a.target.id : '') || a.target.kind === 'player') assignments.push({ source: a.id, to: defenderRef, amount: power });
      continue;
    }
    if (blockers.length === 0) {
      if (trample) assignments.push({ source: a.id, to: defenderRef, amount: power });
      continue;
    }
    // assign combat damage as though it weren't blocked (702.? / Thorn Elemental, Rhox, Indomitable Might)
    if (c.keywords.some((k) => /assign its combat damage as though it weren't blocked/.test(k)) || queryStatic(g, 'AssignCombatDamageAsUnblocked', o)) {
      const r = yield {
        kind: 'chooseOption', purpose: 'other', player: o.controller, sourceId: o.id, prompt: `Have ${g.nameOf(o)} assign its combat damage as though it weren't blocked?`,
        options: [{ id: 'yes', label: 'Yes, to the player or planeswalker it attacks' }, { id: 'no', label: 'No, to its blockers' }], min: 1, max: 1, cancellable: false,
      };
      if (r.kind === 'options' && r.ids[0] === 'yes') { assignments.push({ source: a.id, to: defenderRef, amount: power }); continue; }
    }
    // banding among the blockers: the defending player divides the damage, among the blockers only (702.22j)
    if (defenderAssigns(g, blockers)) {
      if (blockers.length === 1) { assignments.push({ source: a.id, to: { kind: 'object', id: blockers[0].id }, amount: power }); continue; }
      const resp = yield { kind: 'distribute', player: a.defender, prompt: `Banding: assign ${power} combat damage from ${g.nameOf(o)}`, sourceId: o.id, total: power, targets: blockers.map((b) => ({ ref: { kind: 'object', id: b.id } as TargetRef, min: 0, lethal: lethalLeft(b, dt) })) };
      if (resp.kind === 'distribute') for (const x of resp.amounts) if (x.amount > 0) assignments.push({ source: a.id, to: x.ref, amount: x.amount });
      continue;
    }
    if (blockers.length === 1 && !trample) {
      assignments.push({ source: a.id, to: { kind: 'object', id: blockers[0].id }, amount: power });
      continue;
    }
    if (blockers.length === 1 && trample) {
      const lethal = lethalLeft(blockers[0], dt);
      if (power <= lethal) { assignments.push({ source: a.id, to: { kind: 'object', id: blockers[0].id }, amount: power }); continue; }
      // 702.19b: lethal damage must go to the blocker first, but the attacker's controller may assign more than lethal to it
      const resp1 = yield {
        kind: 'distribute', player: o.controller, prompt: `Assign ${power} trample damage from ${g.nameOf(o)}`, sourceId: o.id, total: power,
        targets: [{ ref: { kind: 'object', id: blockers[0].id } as TargetRef, min: 0, lethal }, { ref: defenderRef, min: 0 }], defender: defenderRef, aux: { lethal: { [blockers[0].id]: lethal }, defender: defenderRef },
      } as never;
      if (resp1.kind === 'distribute') for (const x of resp1.amounts) if (x.amount > 0) assignments.push({ source: a.id, to: x.ref, amount: x.amount });
      continue;
    }
    // several blockers: attacker's controller distributes
    const lethal: Record<string, number> = {};
    for (const b of blockers) lethal[b.id] = lethalLeft(b, dt);
    const targets: { ref: TargetRef; min: number; max?: number; lethal?: number }[] = blockers.map((b) => ({ ref: { kind: 'object', id: b.id } as TargetRef, min: 0, lethal: lethal[b.id] }));
    // exactly enough to kill every blocker: any other split only spares one, so there is nothing to ask
    if (killsAllExactly(power, Object.values(lethal))) { for (const b of blockers) assignments.push({ source: a.id, to: { kind: 'object', id: b.id }, amount: lethal[b.id] }); continue; }
    if (trample) targets.push({ ref: defenderRef, min: 0 });
    // aux: with trample, damage may go to the defender only after every blocker has been assigned lethal damage (702.19b)
    const resp = yield { kind: 'distribute', player: o.controller, prompt: `Assign ${power} ${trample ? 'trample' : 'combat'} damage from ${g.nameOf(o)}`, sourceId: o.id, total: power, targets, ...(trample ? { defender: defenderRef } : {}), aux: trample ? { lethal, defender: defenderRef } : undefined } as never;
    if (resp.kind === 'distribute') for (const x of resp.amounts) if (x.amount > 0) assignments.push({ source: a.id, to: x.ref, amount: x.amount });
  }
  // blockers
  const blockerIds = Object.keys(combat.blocks);
  for (const bid of blockerIds) {
    const b = g.obj(bid);
    if (!b) continue;
    const c = chars(g, b);
    if (!dealsThisStep(c, bid, step, combat.dealtFirstStrike)) continue;
    const power = combatPower(g, b, c);
    if (power <= 0) continue;
    const atts = (combat.blocks[bid] ?? []).map((id) => g.obj(id)).filter((x): x is GameObject => !!x && combat.attackers.some((a) => a.id === x.id));
    if (atts.length === 0) continue;
    if (atts.length === 1) { assignments.push({ source: bid, to: { kind: 'object', id: atts[0].id }, amount: power }); continue; }
    const need = atts.map((x) => lethalLeft(x, hasKeyword(c, 'Deathtouch')));
    // with banding the attacking player divides it, and wants as few of these dead as possible
    if (killsAllExactly(power, need) && !defenderAssigns(g, atts)) { atts.forEach((x, i) => assignments.push({ source: bid, to: { kind: 'object', id: x.id }, amount: need[i] })); continue; }
    const resp = yield {
      // blocking a creature with banding, the attacking player divides this blocker's damage (702.22k)
      kind: 'distribute', player: defenderAssigns(g, atts) ? s.activePlayer : b.controller, prompt: `Assign ${power} combat damage from ${g.nameOf(b)}`, sourceId: b.id, total: power,
      targets: atts.map((x, i) => ({ ref: { kind: 'object', id: x.id } as TargetRef, min: 0, lethal: need[i] })),
    };
    if (resp.kind === 'distribute') for (const x of resp.amounts) if (x.amount > 0) assignments.push({ source: bid, to: x.ref, amount: x.amount });
  }
  if (step === 'first') {
    for (const a of assignments) combat.dealtFirstStrike.push(a.source);
    for (const a of combat.attackers) {
      const o = g.obj(a.id);
      if (o && dealsThisStep(chars(g, o), a.id, 'first', [])) combat.dealtFirstStrike.push(a.id);
    }
    for (const bid of blockerIds) { const b = g.obj(bid); if (b && dealsThisStep(chars(g, b), bid, 'first', [])) combat.dealtFirstStrike.push(bid); }
  }
  // deal simultaneously: capture sources' LKI first (dealDamage reads chars live; objects may die only after)
  const dealtLog: { src: string; to: TargetRef; amt: number; cmdr: boolean }[] = [];
  const lifeBefore: Record<string, number> = {};
  for (const p of g.s.players) lifeBefore[p.id] = p.life;
  const cmdrBefore: Record<string, number> = {};
  for (const p of g.s.players) for (const [k, v] of Object.entries(p.cmdrDamage)) cmdrBefore[`${p.id}|${k}`] = v;
  g.lifelinkBuf = [];
  for (const a of assignments) {
    const src = g.obj(a.source);
    if (!src) continue;
    const dealt = yield* dealDamage(g, src, a.to, a.amount, { combat: true });
    s.turnInfo.combatDamageDealtBy.push(src.id);
    if (dealt > 0) {
      // "hasn't dealt combat damage yet" (Ruric Thar), "didn't deal combat damage to a creature this turn" (Thirsting Axe)
      (src.special ??= {}).dealtCombatDamage = true;
      if (a.to.kind === 'player') (s.turnInfo.tally ??= {})[`cdmp:${src.id}`] = 1;
      if (a.to.kind === 'object') { const hit = g.obj(a.to.id); if (hit && chars(g, hit).types.includes('creature')) (s.turnInfo.tally ??= {})[`cdmcre:${src.id}`] = 1; }
    }
    if (dealt > 0) dealtLog.push({ src: src.id, to: a.to, amt: dealt, cmdr: !!src.commanderKey });
  }
  // one summary line per damage step (not one per creature), then lifelink and commander damage
  if (dealtLog.length) {
    const merged = new Map<string, { src: string; to: TargetRef; amt: number }>();
    for (const d of dealtLog) {
      const k = `${d.src}>${d.to.kind}:${d.to.id}`;
      const m = merged.get(k);
      if (m) m.amt += d.amt; else merged.set(k, { src: d.src, to: d.to, amt: d.amt });
    }
    const parts = [...merged.values()].map((d) => `${g.r(d.src)} deals ${d.amt} to ${d.to.kind === 'player' ? g.pn(d.to.id) : g.r(d.to.id)}`);
    const lifeParts: string[] = [];
    for (const p of g.s.players) if (p.life !== lifeBefore[p.id]) lifeParts.push(`${p.name} ${lifeBefore[p.id]} -> ${p.life}`);
    g.log(`${step === 'first' ? 'First-strike combat damage' : 'Combat damage'}: ${parts.join('; ')}.${lifeParts.length ? ' Life: ' + lifeParts.join(', ') + '.' : ''}`, { kind: 'game' });
  }
  const ll = new Map<string, number>();
  for (const x of g.lifelinkBuf) ll.set(`${x.src}|${x.player}`, (ll.get(`${x.src}|${x.player}`) ?? 0) + x.amt);
  for (const [k, amt] of ll) { const [src, pl] = k.split('|'); g.log(`${g.pn(pl)} gains ${amt} life (lifelink from ${g.r(src)}).`, { kind: 'game' }); }
  g.lifelinkBuf = [];
  const limit = FORMATS[g.s.format].commanderDamageLethal;
  if (limit) for (const p of g.s.players) {
    for (const [k, v] of Object.entries(p.cmdrDamage)) {
      const before = cmdrBefore[`${p.id}|${k}`] ?? 0;
      if (v > before) {
        const srcId = dealtLog.find((d) => d.cmdr && d.to.kind === 'player' && d.to.id === p.id && g.obj(d.src)?.commanderKey === k)?.src;
        g.log(`Commander damage: ${p.name} has taken ${v}/${limit} from ${srcId ? g.r(srcId) : k.split(':').slice(1).join(':')}.`, { kind: 'game' });
      }
    }
  }
}

export function removeFromCombatCleanup(g: G): void {
  g.s.combat = null;
  g.touch();
}

export { filterCtxFor, matchesFilter, keywordArgs };
export type { PlayerId };

/**
 * Put `o` (already on the battlefield) into combat as an attacking creature (506.3: it was never declared, so "whenever ...
 * attacks" doesn't trigger). It attacks `prefer` if given, else what `like` is attacking, else a player/planeswalker its
 * controller picks.
 */
export function* enterAttacking(g: G, o: GameObject, opts: { prefer?: TargetRef; like?: ObjectId } = {}): Gen<boolean> {
  const cb = g.s.combat;
  if (!cb || !cb.attackersDeclared || cb.attackers.some((a) => a.id === o.id)) return false;
  let target = opts.prefer;
  if (!target && opts.like) target = cb.attackers.find((a) => a.id === opts.like)?.target;
  const legal = attackTargetsRaw(g, o);
  if (target && !legal.some((t) => t.id === target!.id)) target = undefined;
  if (!target) {
    if (!legal.length) return false;
    if (legal.length === 1) target = legal[0];
    else {
      const resp = yield {
        kind: 'chooseOption', purpose: 'other', player: o.controller, prompt: `Choose what ${g.nameOf(o)} is attacking`, sourceId: o.id,
        options: legal.map((t) => ({ id: t.id, label: t.kind === 'player' ? g.pn(t.id) : g.nameOf(g.mustObj(t.id)) })), min: 1, max: 1, cancellable: false,
      };
      const id = resp.kind === 'options' ? resp.ids[0] : legal[0].id;
      target = legal.find((t) => t.id === id) ?? legal[0];
    }
  }
  const defender = target.kind === 'player' ? target.id : (g.obj(target.id)?.controller ?? o.controller);
  cb.attackers.push({ id: o.id, target, defender, blockedBy: [], blocked: false });
  g.log(`${g.r(o)} enters attacking ${target.kind === 'player' ? g.pn(target.id) : g.r(target.id)}.`);
  g.touch();
  return true;
}

/** "You may exert ~ as it attacks. When you do, ..." (Mode$ OptionalAttackCost on the attacker): offered per attacker as attackers
 *  are declared; paying it puts the reflexive Trigger$ on the stack (603.12). */
function* optionalAttackCosts(g: G, ap: PlayerId, declared: CombatAttacker[]): Gen<void> {
  for (const a of declared) {
    const o = g.obj(a.id);
    if (!o) continue;
    const c = chars(g, o);
    for (const st of c.statics) {
      if (st.api !== 'OptionalAttackCost' || (st.params.ValidCard ?? 'Card.Self') !== 'Card.Self') continue;
      const pc = parseCosts(st.params.Cost);
      if (pc.unsupported.length || !canPayParts(g, ap, o, pc)) continue;
      const what = (st.params.Description ?? '').replace(/^You may /, '').replace(/ as it attacks.*$/i, '').trim() || 'pay the attack cost';
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: ap, sourceId: o.id, prompt: `${g.nameOf(o)}: ${what}?`, options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: false };
      if (resp.kind !== 'options' || resp.ids[0] !== 'yes') continue;
      const ok = yield* payParts(g, ap, o, pc, 0, ctxForSource(g, o, c.svars), {}, false);
      if (!ok) continue;
      const exec = st.params.Trigger ? svarAbility(c.svars, st.params.Trigger) : undefined;
      if (exec) {
        g.s.pending.push({
          id: ++g.s.nextMisc, source: o.id, controller: ap, ability: exec, trigger: { kind: 'T', api: 'Immediate', params: {}, raw: '' },
          svars: c.svars, event: { type: 'Immediate' }, isDelayed: true, remembered: [], desc: st.params.Description,
        });
      }
    }
    // Enlist (702.154): as it attacks, you may tap a nonattacking creature you control without summoning sickness; it gets +X/+0
    // until end of turn, where X is the tapped creature's power
    if (hasKeyword(c, 'Enlist')) {
      const pool = g.battlefieldOf(ap).filter((x) => !x.tapped && x.id !== o.id && !g.s.combat?.attackers.some((at) => at.id === x.id) && chars(g, x).types.includes('creature') && !isSummoningSick(g, x));
      if (pool.length) {
        const resp = yield { kind: 'chooseCards', purpose: 'other', player: ap, prompt: `${g.nameOf(o)}: enlist? (tap a creature to add its power)`, sourceId: o.id, from: pool.map((x) => x.id), min: 0, max: 1, cancellable: false };
        const pick = resp.kind === 'cards' && resp.cards[0] ? g.obj(resp.cards[0]) : undefined;
        if (pick) {
          tapObject(g, pick, true);
          const pw = Math.max(0, chars(g, pick).power ?? 0);
          addEffect(g, { controller: ap, source: o.id, duration: 'eot', objs: [o.id], mods: { addPower: pw }, untilPlayer: ap });
          g.log(`${g.r(o)} enlists ${g.r(pick)} (+${pw}/+0).`);
          (o.special ??= {}).enlistedTurn = g.s.turn;
          emit(g, { type: 'Enlisted', card: o.id, player: ap, extra: { enlisted: pick.id } });
        }
      }
    }
  }
}
