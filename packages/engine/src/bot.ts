// Practice bot (PLAN 4.8). Pure function of the visible game state plus a tiny per-game memory; always returns a LEGAL
// response: the heuristic answer is validated against the engine's own validator and falls back to defaultResponse.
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
import { castObject } from './prepared.js';
import { activatedAbilities } from './cast.js';
import type { TargetAux } from './targeting.js';
import { pickOption } from './botPicks.js';
import { type Politics, newPolitics, observe, foes, friendly, hash01, targetPreference, whoseTarget } from './botPolitics.js';

interface Memory { tried: Set<string>; lastAction?: string; lastKey?: string; pol: Politics; yes?: { turn: number; counts: Map<string, number> } }
/** A "may" the bot has already taken this many times in one turn is a loop (Chain of Smog copied back and forth). */
const MAX_SAME_YES = 20;
/** One memory per bot: grudges, personality and tried actions are its own, not shared with the other bots at the table. */
const MEM = new WeakMap<object, Map<PlayerId, Memory>>();
function mem(game: object, player: PlayerId): Memory {
  let all = MEM.get(game);
  if (!all) { all = new Map(); MEM.set(game, all); }
  let m = all.get(player);
  if (!m) { m = { tried: new Set(), pol: newPolitics() }; all.set(player, m); }
  return m;
}

const HOSTILE = /target (player|opponent) discards|destroy|exile|damage|counter target|return target|tap target|gets -\d|sacrifices|loses|can't|doesn't untap/i;

/** Coloured pips of the cards in hand (and commanders in the command zone): what a colour choice should make. */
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
    // d.player: while somebody controls another player's turn, `player` answers for d.player
    resp = decide(game, game.g, d, aux, d.player, level);
  } catch {
    resp = defaultResponse(d, aux);
  }
  // "with different names", "total mana value 6 or less": the bot's favourites that go together
  if (d.kind === 'chooseCards' && d.rule && resp.kind === 'cards') {
    const liked = resp.cards;
    const rest = d.from.filter((id) => !liked.includes(id)).sort((a, b) => cmcOfObj(game.g, b) - cmcOfObj(game.g, a));
    resp = { kind: 'cards', cards: fitPicks(d.rule, [...liked, ...rest], liked.length) };
  }
  if (validateResponse(game.g, d, aux, resp) !== null) resp = defaultResponse(d, aux);
  // bookkeeping: remember cancelled attempts so the bot does not loop on an action it cannot complete
  const m = mem(game, d.player);
  if (resp.kind === 'cancel' && m.lastKey) m.tried.add(m.lastKey);
  return resp;
}

function cmcOfObj(g: G, id: ObjectId): number { const o = g.s.objects[id]; return o ? chars(g, o).cmc : 0; }
function isLand(g: G, id: ObjectId): boolean { const o = g.s.objects[id]; return !!o && chars(g, o).types.includes('land'); }

function decide(game: GameImpl, g: G, d: Decision, aux: unknown, me: PlayerId, level: BotLevel): DecisionResponse {
  const m = mem(game, me);
  try { observe(g, m.pol, me); } catch { /* grudges are best-effort */ }
  // Ghostly Prison: pay for every attacker, or for the strongest it can afford
  if (d.kind === 'chooseCards' && d.combatCost) {
    const power = (id: ObjectId) => { const o = g.obj(id); return o ? chars(g, o).power ?? 0 : 0; };
    return { kind: 'cards', cards: fitPicks(d.rule, [...d.from].sort((a, b) => power(b) - power(a)), d.max) };
  }
  if (level === 'hard') { const r = hardDecide({ g, me, pol: m.pol }, d, aux); if (r) return r; }
  /** Easy bots slip up: true with probability `p`, always the same for the same moment of the same game. */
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
      const key = (id: string) => `${s.turn}:${s.step}:${s.stack.length}:${id}`;
      if (level === 'hard') {
        const a = hardAction({ g, me, pol: m.pol }, d, (x) => !m.tried.has(key(x.id)));
        m.lastKey = a ? key(a.id) : undefined;
        if (m.lastKey) m.tried.add(m.lastKey);
        return { kind: 'action', actionId: (a ?? pass).id };
      }
      // easy: at most one spell a turn, on its own turn only; some turns it casts nothing, and it forgets about abilities half the time
      const onlyLands = level === 'easy' && (s.activePlayer !== me || (s.turnInfo.cast[me]?.length ?? 0) > 0 || slips(0.25, 'cast'));
      const score = (a: (typeof d.actions)[number]): number => {
        if (m.tried.has(key(a.id))) return -1;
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
              // respond only to opponents' stuff: counter what matters, otherwise only removal/protection on their turn
              const top = s.stack[s.stack.length - 1];
              if (!inst || friendly(g, me, top.controller)) return -1;
              if (role === 'counter') return worthCountering(g, top, me) ? 40 : -1;
              if (role === 'removal') return s.activePlayer !== me && hasRemovalTarget(g, me) ? 15 : -1;
              return -1;
            }
            if (role === 'counter') return -1; // hold counterspells for something to counter
            if (inst && s.activePlayer === me) {
              // own turn: removal at sorcery speed is fine when it clears a blocker before combat
              return role === 'removal' && s.step === 'main1' && hasRemovalTarget(g, me) ? 45 : -1;
            }
            if (inst) {
              // opponent's turn: removal on an attacker, anything else at their end step
              if (role === 'removal') return (s.step === 'declareAttackers' || s.step === 'declareBlockers') && attackingMe(g, me) ? 35 : s.step === 'end' && hasRemovalTarget(g, me) ? 25 : -1;
              return s.step === 'end' ? 20 : -1;
            }
            if (role === 'removal' && !hasRemovalTarget(g, me)) return -1;
            return 50 + c;
          }
          case 'activate': {
            if (a.isManaAbility || s.stack.length > 0) return -1;
            const o = g.s.objects[a.card];
            const ab = o && activatedAbilities(chars(g, o))[a.ability];
            // "can't be blocked this turn": only right before my own attack, with something to attack with
            if (o && ab && givesEvasion(ab, chars(g, o).svars) && !(s.activePlayer === me && s.step === 'main1' && g.battlefieldOf(me).some((x) => canAttackNow(g, me, x)))) return -1;
            // a land's ability that costs mana (Rogue's Passage) waits until the spells are cast, like any other ability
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
      m.lastKey = key(best.id);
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
      // hostile effects go to the foe this bot most wants to hurt (threat, grudges, personality), with the best object
      // of theirs; helpful ones stay on my side (in Archenemy that includes teammates, mine first)
      const prefs = targetPreference(g, m.pol, me);
      const who = (t: TargetRef) => whoseTarget(g, t);
      const score = (t: TargetRef, hostile: boolean, api: string | undefined): number => {
        const p = who(t);
        if (level === 'easy') return hash01(`${g.s.gameId}:${g.s.turn}:${t.id}`); // any of the right side's, not the best one
        let base = t.kind === 'object' ? cmcOfObj(g, t.id) : 0;
        const o = t.kind === 'object' ? g.s.objects[t.id] : undefined;
        // tapping wants something untapped that could block, untapping something tapped, "can't be blocked" the hardest hitter
        if (o && (api === 'Tap' || (api === 'TapOrUntap' && hostile))) base = o.tapped ? -50 : isCreature(g, o) ? 1 + pw(g, o) : 0;
        else if (o && (api === 'Untap' || api === 'TapOrUntap')) base += o.tapped ? 50 : 0;
        else if (o && api === 'Effect' && !hostile) base = canAttackNow(g, me, o) ? 50 + pw(g, o) : 0;
        if (!hostile) return base + (p === me ? 10 : 0);
        return base + 4 * (p ? prefs.get(p) ?? 0 : 0);
      };
      for (const [i, sp] of d.specs.entries()) {
        // what the ability does decides whose things it goes on; the wording of the card is only a guess for the rest
        const ab = ta?.needs?.[i]?.ab;
        const aim = ab && aimOf(ab, ta.svars);
        const foesBody = (t: TargetRef) => { const o = t.kind === 'object' ? g.s.objects[t.id] : undefined; return !!o && !o.tapped && isCreature(g, o) && !friendly(g, me, o.controller); };
        const hostile = ab?.api === 'TapOrUntap' ? sp.legal.some(foesBody) : aim === 'hurt' || aim === 'help' ? aim === 'hurt' : sounds;
        const own = (t: TargetRef): boolean => { const p = who(t); return !!p && (hostile ? friendly(g, me, p) : p === me || friendly(g, me, p)); };
        const pref = sp.legal.filter((t) => (hostile ? !own(t) : own(t)));
        const pick = pref.slice().sort((a, b) => score(b, hostile, ab?.api) - score(a, hostile, ab?.api));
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
      // TwoPiles: the classic split, the best card alone against the rest
      if (/separate the cards into two piles/.test(d.prompt)) {
        const best = [...d.from].sort((a, b) => cmcOfObj(g, b) - cmcOfObj(g, a))[0];
        return { kind: 'cards', cards: best && d.from.length > 1 ? [best] : [] };
      }
      // proliferate: more of the good counters for me, more of the bad ones for everybody else
      if (d.prompt.startsWith('Proliferate')) {
        const bad = (id: ObjectId) => Object.entries(g.obj(id)?.counters ?? {}).some(([k, n]) => n > 0 && /^(M\dM\d|STUN|DECAYED|FINALITY|BOUNTY|AGE|SLUMBER)$/.test(k));
        return { kind: 'cards', cards: d.from.filter((id) => (g.obj(id)?.controller === me) !== bad(id)) };
      }
      // costs and losses (discard, sacrifice, ...) take as few as allowed; everything else ("Choose up to 2 cards (basic land)",
      // "return up to ...", searches) is a gain, so take as many as allowed
      // picking among your own permanents on the battlefield (Boros Garrison "return a land you control", Karoo lands,
      // "sacrifice a creature") is a loss too: give up as few as allowed, never the card doing it if there is another
      // choice, and prefer what has already been used this turn (tapped) and plain basics
      const own = d.from.length > 0 && d.from.every((id) => { const o = g.obj(id); return !!o && o.zone === 'battlefield' && o.controller === me; });
      const bad = /discard|sacrifice|exile|legend|bottom|lose|destroy|counter|opponent/i.test(d.prompt) || d.purpose === 'additionalCost' || (own && /return|hand|bounce/i.test(d.prompt));
      // collect evidence N: the fewest cards that reach the total (the biggest first), or the same question comes back forever
      const evidence = /^Collect evidence (\d+)/.exec(d.prompt);
      if (evidence) {
        const pick: ObjectId[] = [];
        let total = 0;
        for (const id of [...d.from].sort((a, b) => cmcOfObj(g, b) - cmcOfObj(g, a))) { if (total >= Number(evidence[1])) break; pick.push(id); total += cmcOfObj(g, id); }
        return { kind: 'cards', cards: pick };
      }
      const src = (d as { sourceId?: ObjectId }).sourceId;
      // an Aura that enters without being cast: a good one goes on my best permanent, a bad one on an opponent's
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
        if (isBounceLand(g, o)) v += 5; // back in hand it would only return another land again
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
      // friend or foe: itself is a friend, everybody else a foe
      if (ok.some((o) => o.id === 'foe') && ok.some((o) => o.id === 'friend')) return { kind: 'options', ids: [d.prompt.includes(`is ${g.pn(me)} a friend`) ? 'friend' : 'foe'] };
      if (d.purpose === 'manualRequest') return { kind: 'options', ids: [ok.find((o) => o.id === 'deny' || o.id === 'no')?.id ?? ok[0].id] };
      // a creature type, a color, a player ...: what suits my deck and board, or hurts theirs
      const picked = pickOption(g, m.pol, me, d, aux);
      if (picked) return { kind: 'options', ids: picked };
      if (d.purpose === 'optional' || d.purpose === 'optionalTrigger') {
        let yes = ok.find((o) => o.id === 'yes');
        const no = ok.find((o) => o.id === 'no');
        // explore: a nonland goes to the graveyard to dig on, except the last one of the round when it is a good next draw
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
      // TwoPiles: take the bigger pile
      if (/choose a pile/.test(d.prompt) && ok.length === 2) {
        const size = (label: string) => { const m = /\((\d+) card/.exec(label); if (m) return +m[1]; const t = label.replace(/^Pile \d+: ?/, ''); return t === 'empty' ? 0 : t.split(', ').length; };
        return { kind: 'options', ids: [size(ok[1].label) > size(ok[0].label) ? ok[1].id : ok[0].id] };
      }
      if (d.purpose === 'kicker') return { kind: 'options', ids: [ok.find((o) => o.id === 'no')?.id ?? ok[0].id] };
      // the same question over and over (Face to Face: rock, paper, scissors until someone wins): stop answering it the same way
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
      if (d.purpose === 'x') return { kind: 'number', value: Math.max(d.min, Math.min(d.max, 2)) };
      // "draw up to N": draw them all unless the library is nearly empty
      if (/draw how many cards|how many \S+ counters/.test(d.prompt)) return { kind: 'number', value: g.s.lists[me].library.length > d.max + 2 ? d.max : d.min };
      return { kind: 'number', value: d.min };
    }
    case 'payMana': {
      if (d.canAutoPay) return { kind: 'payMana', auto: true };
      return d.cancellable ? { kind: 'cancel' } : { kind: 'payMana', auto: true };
    }
    case 'distribute': {
      // banding: it is our own creatures taking the damage, so it all goes on one that survives, else on the least valuable
      if (/^Banding:/.test(d.prompt)) {
        const worth = (t: (typeof d.targets)[number]) => { const o = t.ref.kind === 'object' ? g.obj(t.ref.id) : undefined; return o ? value(g, o) : 0; };
        const one = d.targets.find((t) => ((t as { lethal?: number }).lethal ?? 0) > d.total) ?? [...d.targets].sort((x, y) => worth(x) - worth(y))[0];
        return { kind: 'distribute', amounts: [{ ref: one.ref, amount: d.total }] };
      }
      // put everything on the first target that can absorb it (combat damage: kill what we can, rest to the last)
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
  // how much could come back at me next turn (all their creatures, untapped or not)
  const threat = opps.reduce((a, p) => a + g.battlefieldOf(p).filter((o) => isCreature(g, o)).reduce((x, o) => x + pw(g, o), 0), 0);
  const cand = d.attackers.map((a) => ({ a, o: g.s.objects[a.id] })).filter((x): x is { a: AttackDecision['attackers'][number]; o: GameObject } => !!x.o);
  const playerTarget = (a: AttackDecision['attackers'][number], p: PlayerId) => a.canAttack.find((t) => t.kind === 'player' && t.id === p);
  // a foe we can finish this turn with attackers they can't block gets everything
  const unblockableDamage = (p: PlayerId) => cand.filter((c) => playerTarget(c.a, p) && !blockersOf(p).some((b) => canBlock(g, b, c.o))).reduce((x, c) => x + dmgOf(g, c.o), 0);
  const lethalOn = opps.filter((p) => unblockableDamage(p) >= lifeOf(g, p)).sort((a, b) => lifeOf(g, a) - lifeOf(g, b))[0];
  // is attacking `p` with `o` safe: nothing of theirs can block it, or every blocker dies without killing it or would be a bad trade
  const safeInto = (o: GameObject, p: PlayerId) => blockersOf(p).filter((b) => canBlock(g, b, o)).every((b) => survives(g, o, b) || (kills(g, o, b) && value(g, b) >= value(g, o)));
  const out: { attacker: ObjectId; target: TargetRef }[] = [];
  // keep enough back to survive the crack-back when it's close
  const defenders = cand.filter((c) => !kw(g, c.o, 'Vigilance'));
  let keepBack = threat >= myLife && !lethalOn ? Math.ceil(defenders.length / 2) : 0;
  const sorted = [...cand].sort((x, y) => value(g, x.o) - value(g, y.o));
  for (const { a, o } of sorted) {
    // each attacker picks its own defender: the foe this bot most wants to hurt among those it can safely attack, so a
    // flyer can go one way and ground creatures another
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
    // 1) a block where my blocker survives (and ideally kills it)
    let b = pick(a, (x) => survives(g, x, a) && kills(g, x, a)) ?? pick(a, (x) => survives(g, x, a));
    // 2) a good trade: both die, theirs is worth at least as much
    if (!b) b = pick(a, (x) => kills(g, x, a) && value(g, x) <= value(g, a));
    // 3) chump only to stay alive (or against poison)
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
