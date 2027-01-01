import { fitPicks, suggestManaSplit, type BotLevel, type Decision, type DecisionResponse, type ManaSymbol, type ObjectId, type PlayerId, type TargetRef } from '@commandery/shared';
import { parseManaCost } from './mana.js';
import type { Game } from './api.js';
import { GameImpl } from './game.js';
import { defaultResponse } from './defaults.js';
import { validateResponse } from './validate.js';
import { chars } from './characteristics.js';
import type { G } from './core.js';
import type { GameObject, StackItem } from './state.js';
import { canBlock } from './combat.js';
import { pw, tough, kw, isCreature, dmgOf, kills, survives, lifeOf, canAttackNow, isBounceLand, mulliganBottom, openingLands, wastedLand, worthDrawing } from './botSense.js';
import { aimOf, givesEvasion, hardAction, hardDecide } from './botHard.js';
import { bestX, idleTargets, payableX, pointless } from './botUseful.js';
import { castObject } from './prepared.js';
import { activatedAbilities } from './cast.js';
import { legalTargetsFor, type TargetAux } from './targeting.js';
import { ctxForSource } from './values.js';
import { pickOption } from './botPicks.js';
import { type Politics, newPolitics, observe, foes, friendly, hash01, targetPreference, whoseTarget } from './botPolitics.js';

interface Memory { tried: Set<string>; lastAction?: string; lastKey?: string; pol: Politics; used?: { turn: number; counts: Map<string, number> }; yes?: { turn: number; counts: Map<string, number> }; did?: { turn: number; keys: Map<string, number>; last?: { card: ObjectId; ability: number } } }
/** Chain of Smog */
const MAX_SAME_YES = 20;
/** Kiki-Jiki, Restoration Angel */
const MAX_SAME_ACTION = 25;
/** One memory per bot */
const MEM = new WeakMap<object, Map<PlayerId, Memory>>();
function mem(game: object, player: PlayerId): Memory {
  let all = MEM.get(game);
  if (!all) { all = new Map(); MEM.set(game, all); }
  let m = all.get(player);
  if (!m) { m = { tried: new Set(), pol: newPolitics() }; all.set(player, m); }
  return m;
}

const HOSTILE = /target (player|opponent) discards|destroy|exile|damage|counter target|return target|tap target|gets -\d|sacrifices|loses|can't|doesn't untap/i;

function handDemand(g: G, me: PlayerId): Partial<Record<ManaSymbol, number>> {
  const out: Partial<Record<ManaSymbol, number>> = {};
  const ids = [...g.s.lists[me].hand, ...(g.s.lists[me].command ?? [])];
  for (const id of ids) {
    const o = g.obj(id);
    if (!o) continue;
    let cost: string | null = null;
    try { cost = chars(g, o).manaCost; } catch { cost = null; }
    for (const sl of parseManaCost(cost).slots) {
      if (sl.t === 'color') out[sl.c] = (out[sl.c] ?? 0) + 1;
      else if (sl.t === 'hybrid' || sl.t === 'phyrexian') { for (const c of sl.opts) if (c !== 'C') out[c as ManaSymbol] = (out[c as ManaSymbol] ?? 0) + 0.5; }
      else if (sl.t === 'twobrid') out[sl.c] = (out[sl.c] ?? 0) + 0.5;
    }
  }
  return out;
}

export function botRespond(game: Game, player: PlayerId, level: BotLevel = 'normal'): DecisionResponse {
  const pend = game.pending();
  if (!pend || pend.player !== player) throw new Error('bot: nothing pending for ' + player);
  const d = pend.decision;
  if (!(game instanceof GameImpl)) return defaultResponse(d);
  const aux = game.pendingAux();
  let resp: DecisionResponse;
  try {
    resp = decide(game, game.g, d, aux, d.player, level);
    for (let i = 0; overused(game.g, mem(game, d.player), d, resp); i++) resp = i < 10 ? decide(game, game.g, d, aux, d.player, level) : defaultResponse(d, aux);
  } catch {
    resp = defaultResponse(d, aux);
  }
  if (d.kind === 'chooseCards' && d.rule && resp.kind === 'cards') {
    const liked = resp.cards;
    const rest = d.from.filter((id) => !liked.includes(id)).sort((a, b) => cmcOfObj(game.g, b) - cmcOfObj(game.g, a));
    resp = { kind: 'cards', cards: fitPicks(d.rule, [...liked, ...rest], liked.length) };
  }
  if (validateResponse(game.g, d, aux, resp) !== null) resp = defaultResponse(d, aux);
  const m = mem(game, d.player);
  if (resp.kind === 'cancel' && m.lastKey) m.tried.add(m.lastKey);
  if (resp.kind === 'cancel' && m.did?.last) m.did.keys.set(useKey(m.did.last), (m.did.keys.get(useKey(m.did.last)) ?? 1) - 1);
  if (d.kind === 'priority') {
    const a = resp.kind === 'action' ? d.actions.find((x) => x.id === resp.actionId) : undefined;
    if (m.did?.turn !== game.g.s.turn) m.did = { turn: game.g.s.turn, keys: new Map() };
    m.did.last = a?.type === 'activate' ? { card: a.card, ability: a.ability } : undefined;
    if (m.did.last) m.did.keys.set(useKey(m.did.last), (m.did.keys.get(useKey(m.did.last)) ?? 0) + 1);
  }
  return resp;
}

const useKey = (a: { card: ObjectId; ability: number }) => `${a.card}:${a.ability}`;
const usesOf = (g: G, m: Memory, a: { card: ObjectId; ability: number }) => (m.did?.turn === g.s.turn ? m.did.keys.get(useKey(a)) ?? 0 : 0);
/** Shivan Dragon */
function pumps(g: G, a: Extract<Decision, { kind: 'priority' }>['actions'][number]): boolean {
  if (a.type !== 'activate' || !/\{[^TQ0}]+\}/.test(a.costText)) return false;
  const o = g.s.objects[a.card];
  const ab = o && activatedAbilities(chars(g, o))[a.ability];
  return !!ab && /^Pump(All)?$/.test(ab.api) && /^\+?[1-9X]/.test(ab.params.NumAtt ?? '');
}
function useless(g: G, me: PlayerId, m: Memory, a: Extract<Decision, { kind: 'priority' }>['actions'][number]): boolean {
  if (a.type !== 'activate' || a.isManaAbility) return false;
  const o = g.s.objects[a.card];
  const ab = o && activatedAbilities(chars(g, o))[a.ability];
  if (!ab) return false;
  const done = usesOf(g, m, a) > 0;
  if (pointless(g, me, o, ab, done)) return true;
  const svars = chars(g, o).svars;
  const aim = ab.params.ValidTgts !== undefined ? aimOf(ab, svars) : null;
  if (aim !== 'help' && aim !== 'hurt') return false;
  const ctx = ctxForSource(g, o, svars);
  ctx.controller = me;
  let legal: TargetRef[];
  try { legal = legalTargetsFor(ctx, ab); } catch { return false; }
  const fits = legal.filter((t) => { const p = whoseTarget(g, t); return !!p && friendly(g, me, p) === (aim === 'help'); });
  return fits.length > 0 && idleTargets(g, me, o, svars, ab, fits, givesEvasion(ab, svars), done).length === fits.length;
}
/** X for Mirror Entity, Crypt Rats */
function boardX(g: G, me: PlayerId, m: Memory, d: Extract<Decision, { kind: 'chooseNumber' }>): DecisionResponse | null {
  const o = d.purpose === 'x' && d.sourceId && !/for a cheaper cost/.test(d.prompt) ? g.s.objects[d.sourceId] : undefined;
  if (!o) return null;
  const c = chars(g, o);
  const last = m.did?.last;
  const ab = last?.card === o.id ? activatedAbilities(c)[last.ability] : c.abilities.find((a) => a.kind === 'SP');
  const x = ab && bestX(g, me, o, c.svars, ab, d.min, last?.card === o.id ? Math.min(d.max, payableX(g, me, o, ab)) : d.max);
  if (x === undefined) return null;
  return x !== null ? { kind: 'number', value: x } : d.cancellable ? { kind: 'cancel' } : { kind: 'number', value: d.min };
}

/** The same card used over and over this turn */
function overused(g: G, m: Memory, d: Decision, r: DecisionResponse): boolean {
  const a = d.kind === 'priority' && r.kind === 'action' ? d.actions.find((x) => x.id === r.actionId) : undefined;
  if (!a || (a.type !== 'activate' && a.type !== 'cast' && a.type !== 'special')) return false;
  const o = g.s.objects[a.card];
  const key = `${a.type}:${o ? o.token?.script ?? o.cardId : a.card}:${a.type === 'activate' ? a.ability : ''}`;
  if (m.used?.turn !== g.s.turn) m.used = { turn: g.s.turn, counts: new Map() };
  const n = (m.used.counts.get(key) ?? 0) + 1;
  m.used.counts.set(key, n);
  return n > MAX_SAME_ACTION;
}

function cmcOfObj(g: G, id: ObjectId): number { const o = g.s.objects[id]; return o ? chars(g, o).cmc : 0; }
function isLand(g: G, id: ObjectId): boolean { const o = g.s.objects[id]; return !!o && chars(g, o).types.includes('land'); }

function decide(game: GameImpl, g: G, d: Decision, aux: unknown, me: PlayerId, level: BotLevel): DecisionResponse {
  const m = mem(game, me);
  try { observe(g, m.pol, me); } catch {}
  // Ghostly Prison
  if (d.kind === 'chooseCards' && d.combatCost) {
    const power = (id: ObjectId) => { const o = g.obj(id); return o ? chars(g, o).power ?? 0 : 0; };
    return { kind: 'cards', cards: fitPicks(d.rule, [...d.from].sort((a, b) => power(b) - power(a)), d.max) };
  }
  if (d.kind === 'chooseNumber') { const r = boardX(g, me, m, d); if (r) return r; }
  if (level === 'hard') { const r = hardDecide({ g, me, pol: m.pol }, d, aux); if (r) return r; }
  /** Easy bots slip up */
  const slips = (p: number, what: string) => level === 'easy' && hash01(`${g.s.gameId}:${me}:${g.s.turn}:${what}`) < p;
  switch (d.kind) {
    case 'mulligan': {
      const lands = openingLands(g, me, d.hand);
      const n = d.hand.length;
      return { kind: 'mulligan', keep: (lands >= 2 && lands <= Math.max(5, n - 2)) || d.mulligansTaken >= 3 };
    }
    case 'priority': {
      const s = g.s;
      const pass = d.actions.find((a) => a.type === 'pass' && !a.until) ?? d.actions[0];
      const key = (a: (typeof d.actions)[number]) => `${s.turn}:${s.step}:${s.stack.length}:${a.id}${a.type === 'activate' && pumps(g, a) ? `:${usesOf(g, m, a)}` : ''}`;
      if (level === 'hard') {
        const a = hardAction({ g, me, pol: m.pol }, d, (x) => !m.tried.has(key(x)) && !(s.stack.length === 0 && useless(g, me, m, x)));
        m.lastKey = a ? key(a) : undefined;
        if (m.lastKey) m.tried.add(m.lastKey);
        return { kind: 'action', actionId: (a ?? pass).id };
      }
      const onlyLands = level === 'easy' && (s.activePlayer !== me || (s.turnInfo.cast[me]?.length ?? 0) > 0 || slips(0.25, 'cast'));
      const score = (a: (typeof d.actions)[number]): number => {
        if (m.tried.has(key(a))) return -1;
        switch (a.type) {
          case 'playLand': { const o = g.s.objects[a.card]; return o && wastedLand(g, me, o) ? -1 : 100; }
          case 'cast': {
            if (onlyLands) return -1;
            const o = castObject(g, a);
            const ch = o ? chars(g, o) : null;
            const c = ch?.cmc ?? 0;
            const inst = !!ch && (ch.types.includes('instant') || ch.keywords.includes('Flash'));
            const role = o ? spellRole(g, o) : 'other';
            if (s.stack.length > 0) {
              const top = s.stack[s.stack.length - 1];
              if (!inst || friendly(g, me, top.controller)) return -1;
              if (role === 'counter') return worthCountering(g, top, me) ? 40 : -1;
              if (role === 'removal') return s.activePlayer !== me && hasRemovalTarget(g, me) ? 15 : -1;
              return -1;
            }
            if (role === 'counter') return -1; // hold counterspells for something to counter
            if (inst && s.activePlayer === me) {
              return role === 'removal' && s.step === 'main1' && hasRemovalTarget(g, me) ? 45 : -1;
            }
            if (inst) {
              if (role === 'removal') return (s.step === 'declareAttackers' || s.step === 'declareBlockers') && attackingMe(g, me) ? 35 : s.step === 'end' && hasRemovalTarget(g, me) ? 25 : -1;
              return s.step === 'end' ? 20 : -1;
            }
            if (role === 'removal' && !hasRemovalTarget(g, me)) return -1;
            return 50 + c;
          }
          case 'activate': {
            if (a.isManaAbility || s.stack.length > 0 || useless(g, me, m, a)) return -1;
            const o = g.s.objects[a.card];
            const ab = o && activatedAbilities(chars(g, o))[a.ability];
            if (o && ab && givesEvasion(ab, chars(g, o).svars) && !(s.activePlayer === me && s.step === 'main1' && g.battlefieldOf(me).some((x) => canAttackNow(g, me, x)))) return -1;
            // Rogue's Passage
            if (isLand(g, a.card) && !/\{(\d+|[WUBRGCX])\}/.test(a.costText)) return /discard|pay \d+ life/i.test(a.costText) ? -1 : 90; // fetchlands and the like
            if (s.activePlayer !== me ? level === 'easy' : slips(0.5, a.card)) return -1;
            return /sacrifice|discard|pay \d+ life/i.test(a.costText) ? -1 : 30;
          }
          case 'special': return a.special === 'planarDie' && a.costText === 'Free' && s.step === 'main1' ? 5 : -1;
          default: return -1;
        }
      };
      let best: (typeof d.actions)[number] | null = null;
      let bs = 0;
      for (const a of d.actions) {
        if (a.type === 'pass') continue;
        const sc = score(a);
        if (sc > bs) { bs = sc; best = a; }
      }
      if (!best) { m.lastKey = undefined; return { kind: 'action', actionId: pass.id }; }
      m.lastKey = key(best);
      m.tried.add(m.lastKey);
      return { kind: 'action', actionId: best.id };
    }
    case 'declareAttackers': return { kind: 'attackers', attacks: planAttacks(g, d, me, m.pol).filter((x) => d.attackers.find((a) => a.id === x.attacker)?.mustAttack || !slips(0.5, x.attacker)) };
    case 'declareBlockers': return { kind: 'blockers', blocks: planBlocks(g, d, me).filter((x) => !slips(0.5, x.attacker)) };
    case 'chooseTargets': {
      const src = d.sourceId ? g.s.objects[d.sourceId] : undefined;
      const text = src ? chars(g, src).text + ' ' + d.prompt : d.prompt;
      const sounds = HOSTILE.test(text) && !/target creature you control|you control/i.test(d.prompt);
      const ta = aux as TargetAux | undefined;
      const targets: Record<string, TargetRef[]> = {};
      let anyBad = false;
      const prefs = targetPreference(g, m.pol, me);
      const who = (t: TargetRef) => whoseTarget(g, t);
      const score = (t: TargetRef, hostile: boolean, api: string | undefined, evades: boolean): number => {
        const p = who(t);
        if (level === 'easy') return hash01(`${g.s.gameId}:${g.s.turn}:${t.id}`);
        let base = t.kind === 'object' ? cmcOfObj(g, t.id) : 0;
        const o = t.kind === 'object' ? g.s.objects[t.id] : undefined;
        if (o && (api === 'Tap' || (api === 'TapOrUntap' && hostile))) base = o.tapped ? -50 : isCreature(g, o) ? 1 + pw(g, o) : 0;
        else if (o && (api === 'Untap' || api === 'TapOrUntap')) base += o.tapped ? 50 : 0;
        else if (o && evades && !hostile) base = canAttackNow(g, me, o) ? 50 + pw(g, o) : 0;
        if (!hostile) return base + (p === me ? 10 : 0);
        return base + 4 * (p ? prefs.get(p) ?? 0 : 0);
      };
      for (const [i, sp] of d.specs.entries()) {
        const ab = ta?.needs?.[i]?.ab;
        const aim = ab && aimOf(ab, ta.svars);
        const foesBody = (t: TargetRef) => { const o = t.kind === 'object' ? g.s.objects[t.id] : undefined; return !!o && !o.tapped && isCreature(g, o) && !friendly(g, me, o.controller); };
        const hostile = ab?.api === 'TapOrUntap' ? sp.legal.some(foesBody) : aim === 'hurt' || aim === 'help' ? aim === 'hurt' : sounds;
        const own = (t: TargetRef): boolean => { const p = who(t); return !!p && (hostile ? friendly(g, me, p) : p === me || friendly(g, me, p)); };
        const pref = sp.legal.filter((t) => (hostile ? !own(t) : own(t)));
        const evades = !!ab && (ab.api === 'Effect' || givesEvasion(ab, ta!.svars));
        const idle = new Set(src && ab ? idleTargets(g, me, src, ta!.svars, ab, pref, givesEvasion(ab, ta!.svars)) : []);
        const pick = pref.slice().sort((a, b) => Number(idle.has(a)) - Number(idle.has(b)) || score(b, hostile, ab?.api, evades) - score(a, hostile, ab?.api, evades));
        // Swiftfoot Boots
        if (d.cancellable && sp.min > 0 && idle.size && idle.size === pref.length) { anyBad = true; break; }
        let chosen = pick.slice(0, Math.max(sp.min, Math.min(sp.max, 1)));
        if (chosen.length < sp.min) {
          if (d.cancellable) { anyBad = true; break; }
          chosen = [...chosen, ...sp.legal.filter((t) => !chosen.some((c) => c.kind === t.kind && c.id === t.id))].slice(0, sp.min);
        }
        targets[sp.id] = chosen;
      }
      if (anyBad) return { kind: 'cancel' };
      return { kind: 'targets', targets };
    }
    case 'chooseCards': {
      // TwoPiles
      if (/separate the cards into two piles/.test(d.prompt)) {
        const best = [...d.from].sort((a, b) => cmcOfObj(g, b) - cmcOfObj(g, a))[0];
        return { kind: 'cards', cards: best && d.from.length > 1 ? [best] : [] };
      }
      if (d.prompt.startsWith('Proliferate')) {
        const bad = (id: ObjectId) => Object.entries(g.obj(id)?.counters ?? {}).some(([k, n]) => n > 0 && /^(M\dM\d|STUN|DECAYED|FINALITY|BOUNTY|AGE|SLUMBER)$/.test(k));
        return { kind: 'cards', cards: d.from.filter((id) => (g.obj(id)?.controller === me) !== bad(id)) };
      }
      // Space Beleren
      if (/^Choose your creatures for the (alpha|beta) sector/.test(d.prompt)) return { kind: 'cards', cards: d.from.slice(0, Math.ceil(d.from.length / (d.prompt.includes('alpha sector') ? 3 : 2))) };
      // Titan's Presence
      if (d.purpose === 'additionalCost' && / to reveal$/.test(d.prompt)) {
        const pow = (id: ObjectId) => { const o = g.obj(id); return o ? (chars(g, o).power ?? 0) : 0; };
        return { kind: 'cards', cards: [...d.from].sort((x, y) => pow(y) - pow(x)).slice(0, d.min) };
      }
      // Boros Garrison
      const own = d.from.length > 0 && d.from.every((id) => { const o = g.obj(id); return !!o && o.zone === 'battlefield' && o.controller === me; });
      const bad = /discard|sacrifice|exile|legend|bottom|lose|destroy|counter|opponent/i.test(d.prompt) || d.purpose === 'additionalCost' || (own && /return|hand|bounce/i.test(d.prompt));
      const evidence = /^Collect evidence (\d+)/.exec(d.prompt);
      if (evidence) {
        const pick: ObjectId[] = [];
        let total = 0;
        for (const id of [...d.from].sort((a, b) => cmcOfObj(g, b) - cmcOfObj(g, a))) { if (total >= Number(evidence[1])) break; pick.push(id); total += cmcOfObj(g, id); }
        return { kind: 'cards', cards: pick };
      }
      const src = (d as { sourceId?: ObjectId }).sourceId;
      if (/^Choose what .* enchants$/.test(d.prompt) && src && g.obj(src)) {
        const f = g.face(g.obj(src)!);
        const hurts = /Curse|GainControl|KeepTapped/.test(f.svars.AttachAILogic ?? '') || f.statics.some((st) => /^-/.test(st.params.AddPower ?? st.params.AddToughness ?? '') || /^Cant(Attack|Block)/.test(st.params.Mode ?? ''));
        const rank = (id: ObjectId) => ((g.obj(id)!.controller === me) !== hurts ? 100 : 0) + cmcOfObj(g, id);
        return { kind: 'cards', cards: [...d.from].sort((a, b) => rank(b) - rank(a)).slice(0, 1) };
      }
      const keepScore = (id: ObjectId): number => {
        const o = g.obj(id);
        if (!o || !own) return cmcOfObj(g, id);
        const c = chars(g, o);
        let v = cmcOfObj(g, id) * 2;
        if (id === src) v += 100;
        if (!o.tapped) v += 3;
        if (c.types.includes('land') && !c.supertypes.includes('Basic')) v += 2;
        if (isBounceLand(g, o)) v += 5;
        if (o.isToken) v -= 1;
        return v;
      };
      const sorted = [...d.from].sort((a, b) => (bad ? keepScore(a) - keepScore(b) : cmcOfObj(g, a) - cmcOfObj(g, b)));
      const want = bad ? d.min : d.max;
      const n = Math.max(d.min, Math.min(d.max, want));
      const ordered = bad ? sorted : sorted.reverse();
      return { kind: 'cards', cards: ordered.slice(0, n) };
    }
    case 'arrange': {
      const piles: Record<string, ObjectId[]> = {};
      for (const p of d.piles) piles[p.id] = [];
      const hasBottom = d.piles.find((p) => p.id === 'bottom');
      const hasTop = d.piles.find((p) => p.id === 'top');
      if (g.s.status === 'mulligan' && hasBottom && d.piles.length === 1) return { kind: 'arrange', piles: { bottom: mulliganBottom(g, me, d.cards, hasBottom.min) } };
      if (hasTop && hasBottom && hasBottom.min === 0) {
        const lands = g.battlefieldOf(me).filter((o) => chars(g, o).types.includes('land')).length;
        for (const c of d.cards) {
          if (lands >= 6 && isLand(g, c) && piles.bottom.length < hasBottom.max) piles.bottom.push(c);
          else piles.top.push(c);
        }
        return { kind: 'arrange', piles };
      }
      return defaultResponse(d, aux);
    }
    case 'chooseMana': return { kind: 'mana', mana: suggestManaSplit(d, handDemand(g, me)) };
    case 'chooseOption': {
      const ok = d.options.filter((o) => !o.disabled);
      if (d.prompt.startsWith('Proliferate')) return { kind: 'options', ids: ok.filter((o) => (o.id === me ? g.player(me).poison === 0 : g.player(o.id as PlayerId).poison > 0)).map((o) => o.id) };
      if (d.purpose === 'commanderZone') return { kind: 'options', ids: ok.some((o) => o.id === 'yes') ? ['yes'] : [ok[0].id] };
      if (ok.some((o) => o.id === 'foe') && ok.some((o) => o.id === 'friend')) return { kind: 'options', ids: [d.prompt.includes(`is ${g.pn(me)} a friend`) ? 'friend' : 'foe'] };
      if (d.purpose === 'manualRequest') return { kind: 'options', ids: [ok.find((o) => o.id === 'deny' || o.id === 'no')?.id ?? ok[0].id] };
      // Space Beleren
      if (/^Choose a sector for |: choose a sector/.test(d.prompt)) {
        const net = (id: string) => g.battlefieldOf(me).filter((o) => o.sector === id).length;
        const theirs = (id: string) => g.inZone('battlefield').filter((o) => o.sector === id && o.controller !== me).length;
        const score = d.prompt.startsWith('Choose') ? (id: string) => -net(id) : d.prompt.endsWith('destroy') ? (id: string) => theirs(id) - net(id) : (id: string) => net(id) - theirs(id);
        return { kind: 'options', ids: [[...ok].sort((a, b) => score(b.id) - score(a.id))[0].id] };
      }
      const picked = pickOption(g, m.pol, me, d, aux);
      if (picked) return { kind: 'options', ids: picked };
      if (d.purpose === 'optional' || d.purpose === 'optionalTrigger') {
        let yes = ok.find((o) => o.id === 'yes');
        const no = ok.find((o) => o.id === 'no');
        const top = /^Explore: put /.test(d.prompt) ? g.obj(g.s.lists[me].library.at(-1) ?? '') : undefined;
        if (yes?.botSkip && no && (!top || worthDrawing(g, me, top))) yes = no;
        if (yes && no) {
          if (m.yes?.turn !== g.s.turn) m.yes = { turn: g.s.turn, counts: new Map() };
          const n = (m.yes.counts.get(d.prompt) ?? 0) + 1;
          m.yes.counts.set(d.prompt, n);
          if (n > MAX_SAME_YES) yes = no;
        }
        return { kind: 'options', ids: [yes ? yes.id : ok[0].id].slice(0, Math.max(d.min, 1)) };
      }
      // TwoPiles
      if (/choose a pile/.test(d.prompt) && ok.length === 2) {
        const size = (label: string) => { const m = /\((\d+) card/.exec(label); if (m) return +m[1]; const t = label.replace(/^Pile \d+: ?/, ''); return t === 'empty' ? 0 : t.split(', ').length; };
        return { kind: 'options', ids: [size(ok[1].label) > size(ok[0].label) ? ok[1].id : ok[0].id] };
      }
      if (d.purpose === 'kicker') return { kind: 'options', ids: [ok.find((o) => o.id === 'no')?.id ?? ok[0].id] };
      // Face to Face
      if (d.purpose === 'mode' && d.max === 1 && ok.length > 1) {
        if (m.yes?.turn !== g.s.turn) m.yes = { turn: g.s.turn, counts: new Map() };
        const n = (m.yes.counts.get(d.prompt) ?? 0) + 1;
        m.yes.counts.set(d.prompt, n);
        const seat = parseInt(me.slice(1), 10) - 1;
        if (n > 2) return { kind: 'options', ids: [ok[(n * (1 + seat) + seat) % ok.length].id] };
      }
      const ids: string[] = [];
      for (const o of [...ok.filter((x) => !x.botSkip), ...ok.filter((x) => x.botSkip)]) if (ids.length < Math.max(d.min, 1) && ids.length < d.max) ids.push(o.id);
      if (ids.length < d.min) return defaultResponse(d, aux);
      return { kind: 'options', ids };
    }
    case 'chooseNumber': {
      // March of Otherworldly Light: give up only what is needed
      if (/for a cheaper cost/.test(d.prompt)) return { kind: 'number', value: d.min };
      if (d.purpose === 'x') return { kind: 'number', value: Math.max(d.min, Math.min(d.max, 2)) };
      if (/draw how many cards|how many \S+ counters/.test(d.prompt)) return { kind: 'number', value: g.s.lists[me].library.length > d.max + 2 ? d.max : d.min };
      return { kind: 'number', value: d.min };
    }
    case 'payMana': {
      if (d.canAutoPay) return { kind: 'payMana', auto: true };
      return d.cancellable ? { kind: 'cancel' } : { kind: 'payMana', auto: true };
    }
    case 'distribute': {
      if (/^Banding:/.test(d.prompt)) {
        const worth = (t: (typeof d.targets)[number]) => { const o = t.ref.kind === 'object' ? g.obj(t.ref.id) : undefined; return o ? value(g, o) : 0; };
        const one = d.targets.find((t) => ((t as { lethal?: number }).lethal ?? 0) > d.total) ?? [...d.targets].sort((x, y) => worth(x) - worth(y))[0];
        return { kind: 'distribute', amounts: [{ ref: one.ref, amount: d.total }] };
      }
      return defaultResponse(d, aux);
    }
    case 'manualResolve': return { kind: 'done' };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Combat and instant-speed heuristics
// ---------------------------------------------------------------------------------------------------------------
type AttackDecision = Extract<Decision, { kind: 'declareAttackers' }>;
type BlockDecision = Extract<Decision, { kind: 'declareBlockers' }>;

const value = (g: G, o: GameObject) => chars(g, o).cmc + pw(g, o) + tough(g, o) / 2;

function planAttacks(g: G, d: AttackDecision, me: PlayerId, pol: Politics): { attacker: ObjectId; target: TargetRef }[] {
  const opps = foes(g, me);
  const prefs = targetPreference(g, pol, me);
  const myLife = lifeOf(g, me);
  // potential blockers per defending player
  const blockersOf = (p: PlayerId) => g.battlefieldOf(p).filter((o) => isCreature(g, o) && !o.tapped && !o.phasedOut);
  const threat = opps.reduce((a, p) => a + g.battlefieldOf(p).filter((o) => isCreature(g, o)).reduce((x, o) => x + pw(g, o), 0), 0);
  const cand = d.attackers.map((a) => ({ a, o: g.s.objects[a.id] })).filter((x): x is { a: AttackDecision['attackers'][number]; o: GameObject } => !!x.o);
  const playerTarget = (a: AttackDecision['attackers'][number], p: PlayerId) => a.canAttack.find((t) => t.kind === 'player' && t.id === p);
  const unblockableDamage = (p: PlayerId) => cand.filter((c) => playerTarget(c.a, p) && !blockersOf(p).some((b) => canBlock(g, b, c.o))).reduce((x, c) => x + dmgOf(g, c.o), 0);
  const lethalOn = opps.filter((p) => unblockableDamage(p) >= lifeOf(g, p)).sort((a, b) => lifeOf(g, a) - lifeOf(g, b))[0];
  const safeInto = (o: GameObject, p: PlayerId) => blockersOf(p).filter((b) => canBlock(g, b, o)).every((b) => survives(g, o, b) || (kills(g, o, b) && value(g, b) >= value(g, o)));
  const out: { attacker: ObjectId; target: TargetRef }[] = [];
  const defenders = cand.filter((c) => !kw(g, c.o, 'Vigilance'));
  let keepBack = threat >= myLife && !lethalOn ? Math.ceil(defenders.length / 2) : 0;
  const sorted = [...cand].sort((x, y) => value(g, x.o) - value(g, y.o));
  for (const { a, o } of sorted) {
    const options = opps.filter((p) => playerTarget(a, p)).sort((x, y) => (prefs.get(y) ?? 0) - (prefs.get(x) ?? 0));
    const lethalTgt = lethalOn && playerTarget(a, lethalOn) ? lethalOn : undefined;
    const safeP = lethalTgt ?? options.find((p) => safeInto(o, p));
    if (a.mustAttack) {
      const p = safeP ?? options[0];
      const tgt = (p && playerTarget(a, p)) ?? a.canAttack.find((t) => t.kind === 'player' && !friendly(g, me, t.id)) ?? a.canAttack[0];
      if (tgt) out.push({ attacker: a.id, target: tgt });
      continue;
    }
    if (pw(g, o) <= 0 || !safeP) continue;
    if (keepBack > 0 && !kw(g, o, 'Vigilance') && !lethalTgt) { keepBack--; continue; }
    out.push({ attacker: a.id, target: playerTarget(a, safeP)! });
  }
  return out;
}

function planBlocks(g: G, d: BlockDecision, me: PlayerId): { blocker: ObjectId; attacker: ObjectId }[] {
  const blocks: { blocker: ObjectId; attacker: ObjectId }[] = [];
  const used = new Set<ObjectId>();
  const life = lifeOf(g, me);
  const attackers = d.attackers.map((id) => g.s.objects[id]).filter((o): o is GameObject => !!o);
  let incoming = attackers.reduce((x, a) => x + pw(g, a) * (kw(g, a, 'Double Strike') ? 2 : 1), 0);
  const infect = attackers.some((a) => kw(g, a, 'Infect'));
  // biggest threats first
  const order = [...attackers].sort((x, y) => pw(g, y) - pw(g, x));
  const pick = (a: GameObject, pred: (b: GameObject) => boolean): GameObject | undefined => {
    const need = d.minBlockers?.[a.id] ?? 1;
    if (need > 1) return undefined;
    const cands = d.blockers.filter((b) => !used.has(b.id) && b.canBlock.includes(a.id)).map((b) => g.s.objects[b.id]).filter((o): o is GameObject => !!o && pred(o));
    return cands.sort((x, y) => value(g, x) - value(g, y))[0];
  };
  for (const a of order) {
    let b = pick(a, (x) => survives(g, x, a) && kills(g, x, a)) ?? pick(a, (x) => survives(g, x, a));
    if (!b) b = pick(a, (x) => kills(g, x, a) && value(g, x) <= value(g, a));
    const dmg = pw(g, a) * (kw(g, a, 'Double Strike') ? 2 : 1);
    if (!b && (incoming >= life || (infect && kw(g, a, 'Infect') && g.player(me).poison + dmg >= 10))) b = pick(a, () => true);
    if (!b) continue;
    if (kw(g, a, 'Trample')) incoming -= Math.min(dmg, tough(g, b)); else incoming -= dmg;
    used.add(b.id);
    blocks.push({ blocker: b.id, attacker: a.id });
  }
  return blocks;
}

type Role = 'counter' | 'removal' | 'other';
function spellRole(g: G, o: GameObject): Role {
  const t = chars(g, o).text ?? '';
  if (/counter target (spell|.*spell)/i.test(t)) return 'counter';
  if (/(destroy|exile) target (creature|nonland permanent|permanent|artifact or creature)|deals? \d+ damage to (any target|target creature)|target creature gets -\d+\/-\d+/i.test(t)) return 'removal';
  return 'other';
}
function worthCountering(g: G, it: StackItem, me: PlayerId): boolean {
  const o = it.kind === 'spell' ? g.s.objects[it.id] : undefined;
  if (!o) return false;
  const c = chars(g, o);
  const targetsMine = Object.values(it.targets).flat().some((t) => (t.kind === 'player' ? t.id === me : g.s.objects[t.id]?.controller === me));
  return targetsMine || c.cmc >= 4 || /each|all|destroy|exile/i.test(c.text ?? '') && c.cmc >= 3;
}
function hasRemovalTarget(g: G, me: PlayerId): boolean {
  return foes(g, me).some((p) => g.battlefieldOf(p).some((o) => isCreature(g, o) && (pw(g, o) >= 3 || chars(g, o).cmc >= 4)));
}
function attackingMe(g: G, me: PlayerId): boolean {
  return !!g.s.combat?.attackers.some((a) => a.defender === me);
}
