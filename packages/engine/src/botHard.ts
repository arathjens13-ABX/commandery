// The hard practice bot. Same information as a player at the table (its own hand, the board, how many cards others hold),
// but it plans: it spends its mana well, reads what an ability really does before aiming it, holds back exactly the blockers
// it needs, sees lethal through blockers, gang-blocks, and saves board wipes for when they help.
// `hardDecide` returns null for decisions where the normal bot's answer is already fine.
import type { Decision, DecisionResponse, ObjectId, PlayerId, ScriptAbility, TargetRef } from '@commandery/shared';
import { FORMATS } from '@commandery/shared';
import { chainOf, svarAbility } from './abilities.js';
import { castObject } from './prepared.js';
import { activatedAbilities, manaSources } from './cast.js';
import { chars } from './characteristics.js';
import { canBlock } from './combat.js';
import type { G } from './core.js';
import { filterCtxFor, matchesFilter } from './filters.js';
import { parseManaCost } from './mana.js';
import type { GameObject } from './state.js';
import { legalTargetsFor, type TargetAux } from './targeting.js';
import { ctxForSource, evalNum } from './values.js';
import { type Politics, foes, friendly, targetPreference, whoseTarget } from './botPolitics.js';
import { canAttackNow, cmcOf, dmgOf, isCreature, kills, kw, lifeOf, openingLands, pw, survives, tough, wastedLand } from './botSense.js';

type D<K extends Decision['kind']> = Extract<Decision, { kind: K }>;
type Action = D<'priority'>['actions'][number];
interface View { g: G; me: PlayerId; pol: Politics }

// ------------------------------------------------------------------------------------------------ what things are worth
const EVASION = ['Flying', 'Trample', 'Menace', 'Shadow', 'Horsemanship', 'Fear', 'Intimidate', 'Skulk'];
/** How much a permanent matters on the board, in rough "mana's worth" points. */
export function worth(g: G, o: GameObject): number {
  const c = chars(g, o);
  if (c.types.includes('land')) return 2.5 + (c.supertypes.includes('Basic') ? 0 : 1);
  let v = o.isToken ? 0.5 : 1 + c.cmc * 0.6;
  v += Math.min(4, c.triggers.length + c.statics.length + c.abilities.filter((a) => a.kind === 'AB').length) * 0.8;
  if (c.types.includes('creature')) {
    const p = pw(g, o);
    v += p + tough(g, o) * 0.4;
    if (EVASION.some((k) => kw(g, o, k))) v += p * 0.4;
    if (kw(g, o, 'Double Strike')) v += p;
    for (const k of ['Deathtouch', 'Lifelink', 'Indestructible', 'Hexproof']) if (kw(g, o, k)) v += 1.5;
  }
  if (c.types.includes('planeswalker')) v += 3 + (o.counters.LOYALTY ?? 0) * 0.5;
  if (o.commanderKey) v += 1.5;
  return v;
}
/** Worth of a card in hand or library: what it would add to the board. */
const cardWorth = (g: G, id: ObjectId): number => { const o = g.s.objects[id]; return o ? worth(g, o) : 0; };
const landsOf = (g: G, p: PlayerId) => g.battlefieldOf(p).filter((o) => chars(g, o).types.includes('land')).length;
const boardWorth = (g: G, p: PlayerId, f: (o: GameObject) => boolean) => g.battlefieldOf(p).reduce((a, o) => a + (f(o) ? worth(g, o) : 0), 0);

// ------------------------------------------------------------------------------------------------ what an ability does
type Aim = 'hurt' | 'help' | 'best';
const HELPFUL = new Set(['PutCounter', 'Untap', 'Animate', 'Protection', 'GainLife', 'Draw', 'Regenerate', 'PreventDamage', 'Token', 'MoveCounter', 'Attach', 'Dig', 'Scry', 'AddTurn']);
const HURTFUL = new Set(['Destroy', 'DealDamage', 'Tap', 'GainControl', 'ExchangeControl', 'Counter', 'Sacrifice', 'SacrificeAll', 'LoseLife', 'Discard', 'Mill', 'Fight', 'Debuff', 'Goad', 'MustBlock', 'MustAttack', 'RemoveCounter', 'Poison', 'RevealHand', 'EachDamage']);
/** The lasting rules an Effect puts on its target ("target creature can't be blocked this turn"). */
const targetStatics = (ab: ScriptAbility, svars: Record<string, string>): string[] =>
  ab.api === 'Effect' && ab.params.ValidTgts !== undefined ? (ab.params.StaticAbilities ?? '').split(',').map((n) => svars[n.trim()] ?? '') : [];
/** "Target creature can't be blocked this turn" (Rogue's Passage): only worth paying for just before I attack. */
export const givesEvasion = (ab: ScriptAbility, svars: Record<string, string>): boolean => ab.api === 'Effect' && aimOf(ab, svars) === 'help';
/** Should this ability's target be something of mine, something of an opponent's, or simply the best one there is? */
export function aimOf(ab: ScriptAbility, svars: Record<string, string>): Aim | null {
  const p = ab.params;
  // "untap target creature and gain control of it" (Word of Seizing): it is about taking theirs
  if (ab.api !== 'GainControl' && chainOf(svars, ab).slice(1).some((x) => x.ab.api === 'GainControl' && /^(Targeted|ParentTarget)$/.test(x.ab.params.Defined ?? ''))) return 'hurt';
  // "target player gains control of ..." (Domineering Will): the target is who gets it
  if (ab.api === 'GainControl' && /^(Player|Opponent)/.test(p.ValidTgts ?? '')) return null;
  if (ab.api === 'Animate' && p.RemoveAllAbilities === 'True') return 'hurt'; // Turn to Frog
  if (ab.api === 'Pump') {
    const minus = /^-/.test(p.NumDef ?? '') || /^-/.test(p.NumAtt ?? '');
    return minus || /can't|Defender|HIDDEN .*(not|doesn't)/i.test(p.KW ?? '') ? 'hurt' : 'help';
  }
  if (ab.api === 'PutCounter') return /M1M1|STUN|BOUNTY|SLUMBER/i.test(p.CounterType ?? '') ? 'hurt' : 'help';
  // an Aura spell (its target comes from "Enchant ...") says in a hint what it is for; without one, only its wording can tell
  if (ab.api === '__Aura' && !svars.AttachAILogic) return null;
  if (ab.api === 'Attach' || ab.api === '__Aura') return /Curse|GainControl|KeepTapped/.test(svars.AttachAILogic ?? '') ? 'hurt' : 'help';
  if (ab.api === 'CopyPermanent') return 'best';
  if (ab.api === 'Effect') {
    const statics = targetStatics(ab, svars);
    if (statics.some((l) => /Mode\$ CantBlockBy\b.*ValidAttacker\$ \S*IsRemembered/.test(l))) return 'help';
    return statics.some((l) => /Mode\$ Cant(Attack|Block)\b.*ValidCard\$ \S*IsRemembered/.test(l)) ? 'hurt' : null;
  }
  if (ab.api === 'ChangeZone') {
    if (/Battlefield/.test(p.Origin ?? '')) {
      // "exile it, then return it": good for my own things
      const back = chainOf(svars, ab).slice(1).some((x) => x.ab.api === 'ChangeZone' && x.ab.params.Destination === 'Battlefield' && !x.ab.params.ChangeType);
      return back ? 'help' : 'hurt';
    }
    if (/Graveyard/.test(p.Origin ?? '')) return p.Destination === 'Battlefield' ? 'best' : p.Destination === 'Exile' ? 'hurt' : 'help';
  }
  if (HURTFUL.has(ab.api)) return 'hurt';
  if (HELPFUL.has(ab.api)) return 'help';
  return null;
}
const amountOf = (g: G, src: GameObject | undefined, svars: Record<string, string>, expr: string | undefined, x = 0): number | undefined => {
  if (expr === undefined) return undefined;
  try { const ctx = ctxForSource(g, src, svars); ctx.x = x; return evalNum(ctx, expr); } catch { return undefined; }
};

/** How good it is to aim `ab` at `t`. Negative: better not. `num` is the damage or -X/-X the ability deals, when known. */
function hurtScore(v: View, ab: ScriptAbility, t: TargetRef, num: number | undefined, prefs: Map<PlayerId, number>): number {
  const { g, me } = v;
  const p = whoseTarget(g, t);
  if (!p || friendly(g, me, p)) return -worthOfTarget(g, t);
  const like = 0.75 + 0.5 * (prefs.get(p) ?? 0);
  if (t.kind === 'player') {
    if (ab.api === 'DealDamage' || ab.api === 'LoseLife') { const n = num ?? 1; return n >= lifeOf(g, p) ? 1000 : n * 0.5 * like; }
    return 3 * like;
  }
  const o = g.s.objects[t.id];
  if (!o) return 0;
  if (o.zone === 'stack') return (2 + chars(g, o).cmc) * like;
  if (o.zone !== 'battlefield') return cardWorth(g, o.id) * 0.4 * like;
  const w = worth(g, o);
  const toughness = tough(g, o);
  if (ab.api === 'Destroy' && kw(g, o, 'Indestructible')) return 0.1;
  if (ab.api === 'DealDamage' && num !== undefined && isCreature(g, o)) return num >= toughness && !kw(g, o, 'Indestructible') ? w * like : 0.2 * num;
  if (ab.api === 'DealDamage' && num !== undefined && chars(g, o).types.includes('planeswalker')) return num >= (o.counters.LOYALTY ?? 0) ? w * like : 0.4 * num;
  if (ab.api === 'Pump') { const minus = Math.abs(num ?? 0); return minus && minus >= toughness ? w * like : pw(g, o) * 0.3 * like; }
  if (ab.api === 'Tap') return (o.tapped ? 0.1 : pw(g, o) * 0.6 + 0.5) * like;
  if (ab.api === 'ChangeZone' && ab.params.Destination === 'Hand') return (o.isToken ? 1.2 : 0.6) * w * like;
  return (ab.api === 'GainControl' ? 1.8 : 1) * w * like;
}
const worthOfTarget = (g: G, t: TargetRef) => (t.kind === 'player' ? 3 : cardWorth(g, t.id));
function helpScore(v: View, ab: ScriptAbility, t: TargetRef): number {
  const { g, me } = v;
  const p = whoseTarget(g, t);
  if (!p || !friendly(g, me, p)) return -worthOfTarget(g, t);
  const mine = p === me ? 1 : 0.6;
  if (t.kind === 'player') return (ab.api === 'GainLife' ? (lifeOf(g, p) < 15 ? 3 : 0.8) : 5) * mine;
  const o = g.s.objects[t.id];
  if (!o) return 0;
  if (o.zone !== 'battlefield') return cardWorth(g, o.id) * mine;
  if (ab.api === 'Untap') return (o.tapped ? 3 + worth(g, o) : 0.1) * mine;
  if (ab.api === 'Effect') return canAttackNow(g, p, o) ? pw(g, o) * mine : 0; // unblockable: whoever hits hardest right now
  // upgrades go on something that will use them: big, hard to block, and already able to attack
  const sick = o.ctrlTs > (g.s.turnStartTs[o.controller] ?? 0) && !kw(g, o, 'Haste');
  const evasive = EVASION.some((k) => kw(g, o, k)) ? 2 : 0;
  return (worth(g, o) + evasive - (sick ? 1.5 : 0) + (o.commanderKey ? 1 : 0)) * mine;
}

function chooseTargets(v: View, d: D<'chooseTargets'>, aux: TargetAux | undefined): DecisionResponse | null {
  if (!aux?.needs) return null;
  const { g, me, pol } = v;
  const prefs = targetPreference(g, pol, me);
  const targets: Record<string, TargetRef[]> = {};
  for (const [i, sp] of d.specs.entries()) {
    const need = aux.needs[i];
    if (!need) return null;
    const aim = aimOf(need.ab, aux.svars);
    if (!aim) return null;
    const score = (t: TargetRef) => (aim === 'hurt' ? hurtScore(v, need.ab, t, need.num, prefs) : aim === 'help' ? helpScore(v, need.ab, t) : worthOfTarget(g, t));
    const ranked = sp.legal.map((t) => ({ t, s: score(t) })).sort((a, b) => b.s - a.s);
    // a target that costs extra, or shares the damage, is only worth it once
    const single = need.ab.params.DivideEvenly || aux.svars.IncreaseCost;
    const most = single ? Math.max(sp.min, Math.min(1, sp.max)) : sp.max;
    let good = ranked.filter((x) => x.s > 0).slice(0, most);
    if (need.ab.params.DividedAsYouChoose && need.num !== undefined) good = good.slice(0, Math.max(sp.min, 1, Math.min(good.length, Math.floor(need.num / 2))));
    if (good.length < sp.min) {
      if (d.cancellable) return { kind: 'cancel' };
      good = ranked.slice(0, sp.min); // forced: the least bad ones
    }
    targets[sp.id] = good.map((x) => x.t);
  }
  return { kind: 'targets', targets };
}

// ------------------------------------------------------------------------------------------------ spending mana
/** Mana I could make right now (one tap per permanent). */
function manaAvailable(g: G, me: PlayerId): number {
  const best = new Map<string, number>();
  for (const s of manaSources(g, me)) {
    if (s.unit) { best.set(`${s.obj.id}`, Math.max(best.get(s.obj.id) ?? 0, 1)); continue; }
    if (/sac|discard|life/i.test(s.ab.params.Cost ?? '') && !/Treasure/.test(chars(g, s.obj).name)) continue;
    const n = Math.max(0, ...s.options.map((o) => o.length)) - (s.inputs?.length ?? 0);
    best.set(s.obj.id, Math.max(best.get(s.obj.id) ?? 0, n));
  }
  return [...best.values()].reduce((a, b) => a + b, 0) + Object.values(g.player(me).mana).reduce((a: number, b) => a + (typeof b === 'number' ? b : 0), 0);
}
/** Mana value of a printed cost such as "{2}{G} (incl. {2} tax)" (tax is already in the first part). X counts as 0. */
export function costSize(text: string): number {
  let n = 0;
  for (const m of text.replace(/\(incl\..*?\)/, '').matchAll(/\{([^}]+)\}/g)) { const s = m[1]; if (/^\d+$/.test(s)) n += +s; else if (s !== 'X' && s !== 'T' && s !== 'Q') n += 1; }
  return n;
}

/** A symmetrical or one-sided effect on "all ..." permanents: what the opponents lose against what I lose. */
function sweepScore(v: View, ab: ScriptAbility, src: GameObject, svars: Record<string, string>, x: number): number {
  const { g, me } = v;
  const p = ab.params;
  const spec = p.ValidCards ?? p.ChangeType ?? 'Creature';
  const num = ab.api === 'DamageAll' ? amountOf(g, src, svars, p.NumDmg, x) : ab.api === 'PumpAll' ? Math.abs(amountOf(g, src, svars, p.NumDef, x) ?? 0) : undefined;
  const fc = filterCtxFor(g, me, src, svars);
  const hit = (o: GameObject) => {
    try { if (!matchesFilter(fc, spec, o)) return false; } catch { return false; }
    if (ab.api === 'DestroyAll' && kw(g, o, 'Indestructible')) return false;
    return num === undefined || num >= tough(g, o);
  };
  const theirs = foes(g, me).map((q) => boardWorth(g, q, hit));
  // at a full table each opponent's loss is only partly my gain
  const gain = theirs.reduce((a, b) => a + b, 0) * (theirs.length > 1 ? 1.4 / theirs.length : 1);
  return (gain - boardWorth(g, me, hit)) * (ab.api === 'ChangeZoneAll' && p.Destination === 'Hand' ? 0.5 : 1);
}

/** What an ability and everything chained to it would do for me. `blocked`: it has nothing worth doing now, so hold it (never for an optional extra). */
function effectValue(v: View, o: GameObject, svars: Record<string, string>, root: ScriptAbility, optional: boolean, x: number): { val: number; known: boolean; blocked: boolean } {
  const { g, me, pol } = v;
  const prefs = targetPreference(g, pol, me);
  const myLands = landsOf(g, me);
  let val = 0, known = false, blocked = false;
  const ctx = ctxForSource(g, o, svars);
  ctx.controller = me; ctx.x = x;
  for (const { ab } of chainOf(svars, root)) {
    const p = ab.params;
    if (p.ValidTgts !== undefined) {
      const aim = aimOf(ab, svars);
      if (!aim) continue;
      known = true;
      let legal: TargetRef[] = [];
      try { legal = legalTargetsFor(ctx, ab); } catch { continue; }
      const num = amountOf(g, o, svars, p.NumDmg ?? p.NumDef ?? p.LifeAmount, x);
      const best = Math.max(0, ...legal.map((t) => (aim === 'hurt' ? hurtScore(v, ab, t, num, prefs) : aim === 'help' ? helpScore(v, ab, t) * (ab.api === 'Pump' ? 0.15 : ab.api === 'Effect' ? 0.4 : 0.6) : worthOfTarget(g, t))));
      // a removal spell waits for something worth removing
      if (!optional && aim === 'hurt' && best < 3.5 && p.TargetMin !== '0') blocked = true;
      if (!optional && best <= 0 && p.TargetMin !== '0') blocked = true;
      val += Math.min(best, 30);
      continue;
    }
    switch (ab.api) {
      case 'DestroyAll': case 'DamageAll': case 'ChangeZoneAll': case 'PumpAll': {
        known = true;
        if (ab.api === 'PumpAll' && !/^-/.test(p.NumDef ?? '')) { val += g.s.step === 'main1' ? g.battlefieldOf(me).filter((q) => isCreature(g, q) && !q.tapped).length * 1.2 : 0; break; }
        if (ab.api === 'ChangeZoneAll' && !/Battlefield/.test(p.Origin ?? '')) { val += 2; break; }
        const s = sweepScore(v, ab, o, svars, x);
        if (!optional && s < 5) blocked = true;
        val += s;
        break;
      }
      case 'Draw': if (/You|^$/.test(p.Defined ?? '')) { known = true; val += 2.2 * Math.min(8, amountOf(g, o, svars, p.NumCards ?? '1', x) ?? 1); } break;
      case 'Token': known = true; val += 2.5 * Math.min(6, amountOf(g, o, svars, p.TokenAmount ?? '1', x) ?? 1); break;
      case 'GainLife': known = true; val += lifeOf(g, me) < 15 ? 3 : 0.5; break;
      case 'ChangeZone': case 'Dig': case 'DigUntil': case 'Seek':
        if (/Library/.test(p.Origin ?? 'Library')) { known = true; val += /Land|Plains|Island|Swamp|Mountain|Forest/.test(p.ChangeType ?? '') ? (p.Destination === 'Battlefield' ? 2 + Math.max(0, 8 - myLands) * 1.2 : 1) : p.Destination === 'Library' ? 0 : 4; }
        break;
      case 'LoseLife': case 'Discard': case 'Sacrifice': if (/Opponent|Player/.test(p.Defined ?? p.Player ?? '')) { known = true; val += 2.5; } break;
      case 'AddTurn': known = true; val += 10; break;
      case 'PutCounterAll': known = true; val += g.battlefieldOf(me).filter((q) => isCreature(g, q)).length * 1.5; break;
    }
  }
  return { val, known, blocked };
}

/** What casting this card now would do for me; 0 or less means hold it. */
function castValue(v: View, o: GameObject, x: number): number {
  const { g, me } = v;
  const c = chars(g, o);
  const svars = c.svars;
  const myLands = landsOf(g, me);
  const permanent = c.types.some((t) => ['creature', 'artifact', 'enchantment', 'planeswalker', 'battle'].includes(t));
  let val = 0, known = false, blocked = false;
  const roots: { ab: ScriptAbility; optional: boolean }[] = c.abilities.filter((a) => a.kind === 'SP').slice(0, 1).map((ab) => ({ ab, optional: false }));
  if (permanent) {
    known = true;
    val += worth(g, o) + (c.types.includes('creature') ? 1 : 0);
    // mana early is worth more than anything else
    if (c.abilities.some((a) => a.kind === 'AB' && a.api === 'Mana')) val += Math.max(0, 7 - myLands) * 1.2;
    for (const t of c.triggers) if (t.api === 'ChangesZone' && t.params.Destination === 'Battlefield' && /Self/.test(t.params.ValidCard ?? '')) { const ab = svarAbility(svars, t.params.Execute ?? ''); if (ab) roots.push({ ab, optional: true }); }
    if (c.subtypes.includes('Equipment') && !g.battlefieldOf(me).some((q) => isCreature(g, q))) val -= 3;
  }
  for (const { ab, optional } of roots) {
    const r = effectValue(v, o, svars, ab, optional, x);
    val += r.val; known ||= r.known; blocked ||= r.blocked;
  }
  if (blocked) return -1;
  return known ? val : 2.5 + c.cmc;
}

/** The set of spells that uses this turn's mana best; returns the one to cast first. */
function bestPlay(cands: { a: Action; cost: number; val: number; ramp: boolean }[], mana: number): Action | null {
  const list = cands.filter((x) => x.val > 0 && x.cost <= mana).sort((x, y) => y.val - x.val).slice(0, 12);
  if (!list.length) return null;
  let best: number[] = [], bs = -1;
  const walk = (i: number, left: number, score: number, take: number[]) => {
    if (score > bs) { bs = score; best = [...take]; }
    for (let k = i; k < list.length; k++) if (list[k].cost <= left) walk(k + 1, left - list[k].cost, score + list[k].val + list[k].cost * 0.5, [...take, k]);
  };
  walk(0, mana, 0, []);
  // mana first (it may pay for more), then the biggest play while its colours are still free
  return best.map((k) => list[k]).sort((x, y) => Number(y.ramp) - Number(x.ramp) || y.cost - x.cost)[0]?.a ?? null;
}

function attackingMe(g: G, me: PlayerId): boolean { return !!g.s.combat?.attackers.some((a) => a.defender === me); }
const counterTarget = (o: GameObject, g: G) => chars(g, o).abilities.some((a) => a.kind === 'SP' && a.api === 'Counter');

/** Which action to take, or null to pass. `ok` filters out what was already tried at this point. */
export function hardAction(v: View, d: D<'priority'>, ok: (a: Action) => boolean): Action | null {
  const { g, me } = v;
  const s = g.s;
  const acts = d.actions.filter((a) => a.type !== 'pass' && ok(a));
  const mine = s.activePlayer === me;
  if (s.stack.length > 0) {
    const top = s.stack[s.stack.length - 1];
    if (friendly(g, me, top.controller) || top.kind !== 'spell') return null;
    const o = s.objects[top.id];
    if (!o) return null;
    const c = chars(g, o);
    const atMine = Object.values(top.targets).flat().some((t) => (t.kind === 'player' ? t.id === me : s.objects[t.id]?.controller === me && cardWorth(g, t.id) >= 4));
    const sweep = c.abilities.some((a) => /^(DestroyAll|DamageAll|ChangeZoneAll)$/.test(a.api)) && boardWorth(g, me, (x) => isCreature(g, x)) >= 8;
    if (!atMine && !sweep && c.cmc < 5 && !o.commanderKey) return null;
    const counters = acts.flatMap((a) => { const card = a.type === 'cast' ? castObject(g, a) : undefined; return card && counterTarget(card, g) ? [{ a, cmc: chars(g, card).cmc }] : []; });
    return counters.sort((a, b) => a.cmc - b.cmc)[0]?.a ?? null;
  }
  const land = acts.filter((a) => a.type === 'playLand' && !(s.objects[a.card] && wastedLand(g, me, s.objects[a.card])));
  const mana = manaAvailable(g, me);
  const cands: { a: Action; cost: number; val: number; ramp: boolean }[] = [];
  const perCard = new Map<ObjectId, number>();
  for (const a of acts) {
    if (a.type !== 'cast') continue;
    const o = castObject(g, a);
    if (!o || counterTarget(o, g)) continue;
    const c = chars(g, o);
    const inst = c.types.includes('instant') || c.keywords.includes('Flash');
    const cost = costSize(a.costText);
    const x = /\{X\}/.test(a.costText) ? Math.max(0, mana - cost) : 0;
    if (/\{X\}/.test(a.costText) && x < 2) continue;
    const removal = c.abilities.some((ab) => ab.kind === 'SP' && ab.params.ValidTgts !== undefined && aimOf(ab, c.svars) === 'hurt');
    if (inst && mine && !(removal && s.step === 'main1')) continue; // everything else waits for the end of the turn before mine
    if (inst && !mine) {
      const now = attackingMe(g, me) && removal && (s.step === 'declareAttackers' || s.step === 'declareBlockers');
      if (!now && s.step !== 'end') continue;
    }
    let val = castValue(v, o, x);
    if (a.alt && a.alt !== 'commander' && a.alt !== 'prepared') val -= 0.5; // the printed way unless the other one is what we can afford
    const ramp = c.abilities.some((ab) => ab.api === 'Mana' && ab.kind === 'AB');
    const prev = perCard.get(a.card);
    if (prev !== undefined) { const p = cands[prev]; if (val - cost * 0.3 > p.val - p.cost * 0.3) cands[prev] = { a, cost: cost + x, val, ramp }; continue; }
    perCard.set(a.card, cands.length);
    cands.push({ a, cost: cost + x, val, ramp });
  }
  if (land.length) {
    // keep the colours my hand needs; a tapped land is best on a turn that does not need the mana
    const need = new Set(g.s.lists[me].hand.concat(g.s.lists[me].command ?? []).flatMap((id) => (g.obj(id) ? chars(g, g.obj(id)!).colors : [])));
    const have = new Set(manaSources(g, me).flatMap((x) => x.options.flat()));
    const landScore = (a: Action) => {
      const o = a.type === 'playLand' ? s.objects[a.card] : undefined;
      if (!o) return 0;
      const t = chars(g, o).text + (chars(g, o).subtypes.join(' '));
      const makes = (['W', 'U', 'B', 'R', 'G'] as const).filter((x) => t.includes(`{${x}}`) || t.includes({ W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' }[x]) || /any color/i.test(t));
      const tapped = /enters (the battlefield )?tapped/i.test(t) && !/unless/i.test(t);
      const canUse = cands.some((x) => x.cost === mana + 1);
      return makes.filter((x) => need.has(x) && !have.has(x)).length * 3 + makes.length * 0.5 + (tapped ? (canUse ? -4 : 1) : 0);
    };
    return [...land].sort((a, b) => landScore(b) - landScore(a))[0];
  }
  const act = (a: Action): number => {
    if (a.type === 'special') return a.special === 'planarDie' && a.costText === 'Free' && s.step === 'main1' ? 0.5 : -1;
    if (a.type !== 'activate' || a.isManaAbility) return -1;
    const o = s.objects[a.card];
    if (!o) return -1;
    const c = chars(g, o);
    const ab = activatedAbilities(c)[a.ability];
    if (!ab) return -1;
    const land = c.types.includes('land');
    const cost = costSize(a.costText);
    const life = +(/pay (\d+) life/i.exec(a.costText)?.[1] ?? 0);
    if (/discard/i.test(a.costText) || (life > 1 && lifeOf(g, me) < FORMATS[g.s.format].startingLife / 2) || (life && lifeOf(g, me) <= 5)) return -1;
    // giving up the permanent itself (Wayfarer's Bauble, fetchlands) is a price like any other; giving up something else is not for bots
    const self = /Sac<1\/CARDNAME/.test(ab.params.Cost ?? '');
    if (/sacrifice/i.test(a.costText) && !self) return -1;
    if (land && self && cost === 0) return 9; // fetchlands
    if (!mine && s.step !== 'end') return -1;
    if (ab.api === 'Attach') {
      // equipment already on a creature stays there; moving it around every turn wastes the mana
      if (s.step !== 'main1' || (o.attachedTo && s.objects[o.attachedTo]?.controller === me)) return -1;
      return 5;
    }
    if (givesEvasion(ab, c.svars) && s.step !== 'main1') return -1;
    if (/^(Pump|Animate|Regenerate|PumpAll|Protection|Debuff)$/.test(ab.api) && cost > 0 && s.step !== 'main1') return -1;
    const r = effectValue(v, o, c.svars, ab, false, 0);
    if (r.blocked) return -1;
    return Math.min(8, r.known ? r.val : 1.5) - (self ? worth(g, o) * 0.6 : 0);
  };
  for (const a of acts) { const n = act(a); if (n > 0) { if (a.type === 'activate' && costSize(a.costText) === 0) return a; cands.push({ a, cost: 'costText' in a ? costSize(a.costText) : 0, val: n * 0.7, ramp: false }); } }
  return bestPlay(cands, mana);
}

// ------------------------------------------------------------------------------------------------ combat
/** Damage that gets through when `att` all attack a player with these blockers, each blocker stopping the most it can. */
function throughDamage(g: G, att: GameObject[], blockers: GameObject[]): number {
  const free = new Set(blockers);
  let total = 0;
  for (const a of [...att].sort((x, y) => dmgOf(g, y) - dmgOf(g, x))) {
    const can = [...free].filter((b) => canBlock(g, b, a)).sort((x, y) => tough(g, x) - tough(g, y));
    const need = kw(g, a, 'Menace') ? 2 : 1;
    if (can.length < need) { total += dmgOf(g, a); continue; }
    const used = can.slice(0, need);
    for (const b of used) free.delete(b);
    if (kw(g, a, 'Trample')) total += Math.max(0, dmgOf(g, a) - used.reduce((x, b) => x + tough(g, b), 0));
  }
  return total;
}
const creaturesOf = (g: G, p: PlayerId) => g.battlefieldOf(p).filter((o) => isCreature(g, o) && !o.phasedOut);
const cmdrLimit = (g: G) => FORMATS[g.s.format].commanderDamageLethal || Infinity;
/** Life `p` can still lose to `o`: ordinary life, or what is left of the commander damage limit. */
const roomFor = (g: G, p: PlayerId, o: GameObject) => Math.min(lifeOf(g, p), o.commanderKey ? cmdrLimit(g) - (g.player(p).cmdrDamage[o.commanderKey] ?? 0) : Infinity);

export function hardAttacks(v: View, d: D<'declareAttackers'>): { attacker: ObjectId; target: TargetRef }[] {
  const { g, me, pol } = v;
  const opps = foes(g, me);
  const prefs = targetPreference(g, pol, me);
  const cand = d.attackers.map((a) => ({ a, o: g.s.objects[a.id] })).filter((x) => !!x.o && (pw(g, x.o) > 0 || x.a.mustAttack));
  const at = (a: (typeof cand)[number]['a'], p: PlayerId) => a.canAttack.find((t) => t.kind === 'player' && t.id === p);
  const blockersOf = new Map(opps.map((p) => [p, creaturesOf(g, p).filter((o) => !o.tapped)]));
  const out: { attacker: ObjectId; target: TargetRef }[] = [];
  // 1) can somebody be finished now, whatever they block with?
  for (const p of [...opps].sort((x, y) => lifeOf(g, x) - lifeOf(g, y))) {
    const can = cand.filter((c) => at(c.a, p));
    const wall = blockersOf.get(p)!;
    const cmdrKill = can.some((c) => c.o.commanderKey && dmgOf(g, c.o) >= roomFor(g, p, c.o) && !wall.some((b) => canBlock(g, b, c.o)));
    if (cmdrKill || throughDamage(g, can.map((c) => c.o), wall) >= lifeOf(g, p)) {
      const rest = cand.filter((c) => !can.includes(c) && c.a.mustAttack);
      return [...can.map((c) => ({ attacker: c.a.id, target: at(c.a, p)! })), ...rest.map((c) => ({ attacker: c.a.id, target: c.a.canAttack[0] }))];
    }
  }
  // 2) otherwise attack where it pays
  const plan: { c: (typeof cand)[number]; target: TargetRef; gain: number }[] = [];
  const spare = new Map(opps.map((p) => [p, blockersOf.get(p)!.length]));
  for (const c of [...cand].sort((x, y) => worth(g, y.o) - worth(g, x.o))) {
    let best: { target: TargetRef; gain: number; p: PlayerId } | null = null;
    for (const p of opps) {
      const wall = blockersOf.get(p)!.filter((b) => canBlock(g, b, c.o));
      const walkers = c.a.canAttack.filter((t) => t.kind === 'object' && whoseTarget(g, t) === p);
      const tgts = [at(c.a, p), ...walkers].filter((t): t is TargetRef => !!t);
      // what the defender's best block does to me
      let block = 0;
      for (const b of wall) {
        const dies = !survives(g, c.o, b), takes = !survives(g, b, c.o);
        block = Math.min(block, (takes ? worth(g, b) * 0.9 : 0) - (dies ? worth(g, c.o) : 0));
      }
      const gang = wall.length >= 2 && !kw(g, c.o, 'Indestructible') && wall.map((b) => pw(g, b)).sort((x, y) => y - x).slice(0, 2).reduce((x, y) => x + y, 0) >= tough(g, c.o);
      if (gang && block === 0) block = -worth(g, c.o) * 0.25;
      const menace = kw(g, c.o, 'Menace') && wall.length < 2;
      const likely = !wall.length || menace ? 0 : Math.min(1, (spare.get(p) ?? 0) / Math.max(1, plan.filter((x) => whoseTarget(g, x.target) === p).length + 1));
      for (const t of tgts) {
        const w = t.kind === 'object' ? g.s.objects[t.id] : undefined;
        const hit = w ? (dmgOf(g, c.o) >= (w.counters.LOYALTY ?? 0) ? worth(g, w) * 1.1 : dmgOf(g, c.o) * 0.6)
          : dmgOf(g, c.o) * (0.35 + 0.45 * (prefs.get(p) ?? 0)) * (lifeOf(g, p) <= 15 ? 1.4 : 1) * (kw(g, c.o, 'Lifelink') ? 1.4 : 1);
        const gain = hit * (wall.length ? 0.6 : 1) + block * likely;
        if (!best || gain > best.gain) best = { target: t, gain, p };
      }
    }
    if (best && (best.gain > 0 || c.a.mustAttack)) plan.push({ c, target: best.target, gain: best.gain });
    else if (c.a.mustAttack && c.a.canAttack[0]) plan.push({ c, target: c.a.canAttack[0], gain: 0 });
  }
  // 3) keep home exactly the blockers needed to live through the next round
  const home = creaturesOf(g, me).filter((o) => !plan.some((x) => x.c.o === o && !kw(g, o, 'Vigilance')) && !o.tapped);
  const danger = (def: GameObject[]) => {
    const each = opps.map((p) => throughDamage(g, creaturesOf(g, p).filter((o) => !kw(g, o, 'Defender')), def)).sort((x, y) => y - x);
    return (each[0] ?? 0) + each.slice(1).reduce((x, y) => x + y, 0) * 0.35;
  };
  const floor = Math.min(8, lifeOf(g, me) * 0.25);
  const order = plan.filter((x) => !x.c.a.mustAttack && !kw(g, x.c.o, 'Vigilance')).sort((x, y) => x.gain - y.gain);
  while (order.length && lifeOf(g, me) - danger(home) < floor) {
    const stay = order.shift()!;
    const less = danger([...home, stay.c.o]) < danger(home);
    if (!less) continue; // it would not stop anything anyway
    plan.splice(plan.indexOf(stay), 1);
    home.push(stay.c.o);
  }
  for (const x of plan) out.push({ attacker: x.c.a.id, target: x.target });
  return out;
}

export function hardBlocks(v: View, d: D<'declareBlockers'>): { blocker: ObjectId; attacker: ObjectId }[] {
  const { g, me } = v;
  const blocks: { blocker: ObjectId; attacker: ObjectId }[] = [];
  const used = new Set<ObjectId>();
  const attackers = d.attackers.map((id) => g.s.objects[id]).filter((o): o is GameObject => !!o);
  const target = (a: GameObject) => g.s.combat?.attackers.find((x) => x.id === a.id)?.target;
  const atMe = (a: GameObject) => target(a)?.kind !== 'object';
  const life = lifeOf(g, me);
  const free = (a: GameObject) => d.blockers.filter((b) => !used.has(b.id) && b.canBlock.includes(a.id)).map((b) => g.s.objects[b.id]).filter((o): o is GameObject => !!o);
  const open = new Set(attackers);
  const incoming = () => [...open].filter(atMe).reduce((x, a) => x + dmgOf(g, a), 0);
  const put = (a: GameObject, bs: GameObject[]) => { for (const b of bs) { used.add(b.id); blocks.push({ blocker: b.id, attacker: a.id }); } open.delete(a); };
  const poisoned = (a: GameObject) => (kw(g, a, 'Infect') && g.player(me).poison + dmgOf(g, a) >= 10) || dmgOf(g, a) >= roomFor(g, me, a);
  /** What a block by `bs` is worth: what dies on each side, plus the damage it stops (dearer the lower my life). */
  const score = (a: GameObject, bs: GameObject[]): number => {
    const first = kw(g, a, 'First Strike') || kw(g, a, 'Double Strike');
    const total = bs.reduce((x, b) => x + pw(g, b), 0);
    const dead = !kw(g, a, 'Indestructible') && (total >= tough(g, a) || bs.some((b) => kills(g, b, a)));
    // the attacker spreads its damage: it kills my best blockers first
    let dmg = pw(g, a), lost = 0;
    for (const b of [...bs].sort((x, y) => worth(g, y) - worth(g, x))) {
      const need = kw(g, a, 'Deathtouch') ? 1 : tough(g, b);
      if (kw(g, b, 'Indestructible') || dmg < need || (dead && !first && bs.length === 1 && survives(g, b, a))) continue;
      dmg -= need; lost += worth(g, b);
    }
    const stopped = atMe(a) ? dmgOf(g, a) - (kw(g, a, 'Trample') ? Math.max(0, pw(g, a) - bs.reduce((x, b) => x + tough(g, b), 0)) : 0) : 0;
    const price = life <= 10 ? 0.8 : life <= 20 ? 0.45 : 0.2;
    return (dead ? worth(g, a) : 0) - lost + stopped * price + (atMe(a) ? 0 : 2);
  };
  // good blocks first, best one at a time
  for (;;) {
    let best: { a: GameObject; bs: GameObject[]; s: number } | null = null;
    for (const a of open) {
      const need = Math.max(1, d.minBlockers?.[a.id] ?? 1);
      if (need > 2) continue;
      const can = free(a);
      const sets: GameObject[][] = need === 1 ? can.map((b) => [b]) : [];
      const few = can.slice().sort((x, y) => pw(g, y) - pw(g, x)).slice(0, 8);
      for (let i = 0; i < few.length; i++) for (let j = i + 1; j < few.length; j++) sets.push([few[i], few[j]]);
      for (const bs of sets) { const s = score(a, bs) - (bs.length - 1) * 0.7; if (s > 0.3 && (!best || s > best.s)) best = { a, bs, s }; }
    }
    if (!best) break;
    put(best.a, best.bs);
  }
  // still dying? throw the cheapest creatures in front of whatever hurts most
  for (const a of [...open].filter(atMe).sort((x, y) => Number(poisoned(y)) - Number(poisoned(x)) || dmgOf(g, y) - dmgOf(g, x))) {
    if (incoming() < life && !poisoned(a)) continue;
    const need = Math.max(1, d.minBlockers?.[a.id] ?? 1);
    const can = free(a).sort((x, y) => worth(g, x) - worth(g, y));
    if (can.length >= need) put(a, can.slice(0, need));
  }
  return blocks;
}

// ------------------------------------------------------------------------------------------------ everything else
function keepHand(g: G, d: D<'mulligan'>): boolean {
  const cards = d.hand.map((id) => g.s.objects[id]).filter((o): o is GameObject => !!o);
  const lands = openingLands(g, d.player as PlayerId, d.hand);
  const cheap = cards.filter((o) => !chars(g, o).types.includes('land') && chars(g, o).cmc <= 2).length;
  if (d.mulligansTaken >= 2) return (lands >= 2 && lands <= 6) || d.mulligansTaken >= 3;
  return (lands >= 3 && lands <= 5) || (lands === 2 && cheap >= 2);
}

function chooseCards(v: View, d: D<'chooseCards'>): DecisionResponse | null {
  const { g, me } = v;
  const objs = d.from.map((id) => g.s.objects[id]);
  if (!objs.length || objs.some((o) => !o)) return null;
  const mine = objs.every((o) => (o!.zone === 'battlefield' ? o!.controller : o!.owner) === me);
  const theirs = objs.every((o) => !friendly(g, me, o!.zone === 'battlefield' ? o!.controller : o!.owner));
  const take = (n: number, by: (id: ObjectId) => number) => ({ kind: 'cards' as const, cards: [...d.from].sort((a, b) => by(b) - by(a)).slice(0, n) });
  // taking or getting rid of an opponent's cards: as many as allowed, best first
  if (theirs && /discard|exile|sacrifice|destroy|gain control|onto the battlefield/i.test(d.prompt)) return take(d.max, (id) => cardWorth(g, id));
  if (mine && objs.every((o) => o!.zone === 'hand') && /discard|bottom/i.test(d.prompt)) {
    // throw away spare lands once there are plenty, else what I am furthest from casting
    const lands = landsOf(g, me);
    const inHand = objs.filter((o) => chars(g, o!).types.includes('land')).length;
    const keep = (id: ObjectId) => { const c = chars(g, g.s.objects[id]); return c.types.includes('land') ? (lands + inHand > 7 ? 0 : lands < 5 ? 9 : 4) : 3 + Math.min(c.cmc, 6) * 0.7 - Math.max(0, c.cmc - lands - 2) * 2; };
    return take(d.min, (id) => -keep(id));
  }
  if (mine && objs.every((o) => o!.zone === 'battlefield') && /sacrifice/i.test(d.prompt)) return take(d.min, (id) => -(cardWorth(g, id) + (id === d.sourceId ? 3 : 0)));
  return null;
}

/** Points for one mode of a "choose one" card, read from its text. */
function modeScore(v: View, text: string): number {
  const { g, me } = v;
  const bodies = foes(g, me).some((p) => creaturesOf(g, p).some((o) => worth(g, o) >= 5));
  if (/each creature|all creatures/i.test(text) && /destroy|damage|exile|-\d/i.test(text)) {
    const theirs = Math.max(0, ...foes(g, me).map((p) => boardWorth(g, p, (o) => isCreature(g, o))));
    return theirs - boardWorth(g, me, (o) => isCreature(g, o));
  }
  if (/(destroy|exile) target/i.test(text)) return /creature|permanent/i.test(text) ? (bodies ? 8 : 0.5) : 3;
  if (/draw/i.test(text)) return 5;
  if (/create/i.test(text)) return 5;
  if (/damage/i.test(text)) return bodies ? 5 : 3;
  if (/\+1\/\+1 counter/i.test(text)) return creaturesOf(g, me).length ? 4 : 0.2;
  if (/search your library|return target .*graveyard/i.test(text)) return 4;
  if (/gain \d+ life/i.test(text)) return lifeOf(g, me) < 15 ? 4 : 1;
  return 2;
}

export function hardDecide(v: View, d: Decision, aux: unknown): DecisionResponse | null {
  const { g, me } = v;
  switch (d.kind) {
    case 'mulligan': return { kind: 'mulligan', keep: keepHand(g, d) };
    case 'declareAttackers': return { kind: 'attackers', attacks: hardAttacks(v, d) };
    case 'declareBlockers': return { kind: 'blockers', blocks: hardBlocks(v, d) };
    case 'chooseTargets': return chooseTargets(v, d, aux as TargetAux | undefined);
    case 'chooseCards': return chooseCards(v, d);
    case 'arrange': {
      const top = d.piles.find((p) => p.id === 'top'), away = d.piles.find((p) => p.id === 'bottom' || p.id === 'graveyard');
      if (!top || !away || away.min !== 0) return null;
      const lands = landsOf(g, me) + g.s.lists[me].hand.filter((id) => g.obj(id) && chars(g, g.obj(id)!).types.includes('land')).length;
      const piles: Record<string, ObjectId[]> = Object.fromEntries(d.piles.map((p) => [p.id, [] as ObjectId[]]));
      for (const id of d.cards) {
        const o = g.s.objects[id];
        const land = !!o && chars(g, o).types.includes('land');
        const bad = land ? lands >= 7 : !!o && lands < 4 && chars(g, o).cmc > lands + 2;
        (bad && piles[away.id].length < away.max ? piles[away.id] : piles.top).push(id);
      }
      return { kind: 'arrange', piles };
    }
    case 'chooseOption': {
      const ok = d.options.filter((o) => !o.disabled);
      if (d.purpose === 'mode' && ok.length > 1 && !/vote/i.test(d.prompt)) {
        const ranked = ok.map((o) => ({ id: o.id, s: modeScore(v, `${o.label} ${o.hint ?? ''}`) })).sort((a, b) => b.s - a.s);
        const n = Math.max(d.min, Math.min(d.max, ranked.filter((x) => x.s >= 1).length));
        // modes are listed in printed order
        const pick = new Set(ranked.slice(0, n).map((x) => x.id));
        return { kind: 'options', ids: ok.filter((o) => pick.has(o.id)).map((o) => o.id) };
      }
      if (d.purpose === 'kicker' && ok.some((o) => o.id === 'yes')) {
        const m = /^Pay (?:kicker|offspring|entwine) ((?:\{[^}]+\})+) /.exec(d.prompt);
        const o = d.sourceId ? g.s.objects[d.sourceId] : undefined;
        if (m && o && manaAvailable(g, me) >= costSize(m[1]) + costSize(chars(g, o).manaCost ?? '') + (o.commanderKey ? 2 : 0)) return { kind: 'options', ids: ['yes'] };
      }
      if ((d.purpose === 'optional' || d.purpose === 'optionalTrigger') && /pay \d+ life|lose \d+ life/i.test(d.prompt) && lifeOf(g, me) <= 8 && ok.some((o) => o.id === 'no')) return { kind: 'options', ids: ['no'] };
      return null;
    }
    case 'chooseNumber': {
      if (d.purpose !== 'x') return null;
      const o = d.sourceId ? g.s.objects[d.sourceId] : undefined;
      if (!o) return null;
      const c = chars(g, o);
      if (o.zone === 'battlefield') return { kind: 'number', value: Math.max(d.min, Math.min(d.max, manaAvailable(g, me))) };
      if (!parseManaCost(c.manaCost).slots.some((s) => s.t === 'x') && !/\{X\}/.test(c.manaCost ?? '')) {
        // X is paid with life, cards or creatures: enough to clear the biggest threats, never dangerously much
        const big = Math.max(0, ...foes(g, me).flatMap((p) => creaturesOf(g, p).map((x) => tough(g, x))));
        return { kind: 'number', value: Math.max(d.min, Math.min(d.max, /life/i.test(c.text) ? Math.min(big, Math.floor(lifeOf(g, me) / 3)) : 1)) };
      }
      return d.max < 2 && d.cancellable ? { kind: 'cancel' } : { kind: 'number', value: d.max };
    }
    default: return null;
  }
}
