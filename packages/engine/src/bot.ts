// Practice bot (PLAN 4.8). Pure function of the visible game state plus a tiny per-game memory; always returns a LEGAL
// response: the heuristic answer is validated against the engine's own validator and falls back to defaultResponse.
import type { Decision, DecisionResponse, ObjectId, PlayerId, TargetRef } from '@commandery/shared';
import type { Game } from './api.js';
import { GameImpl } from './game.js';
import { defaultResponse } from './defaults.js';
import { validateResponse } from './validate.js';
import { chars } from './characteristics.js';
import type { G } from './core.js';

interface Memory { tried: Set<string>; lastAction?: string; lastKey?: string }
const MEM = new WeakMap<object, Memory>();
function mem(game: object): Memory {
  let m = MEM.get(game);
  if (!m) { m = { tried: new Set() }; MEM.set(game, m); }
  return m;
}

const HOSTILE = /destroy|exile|damage|counter target|return target|tap target|gets -\d|sacrifices|loses|can't|doesn't untap/i;

export function botRespond(game: Game, player: PlayerId): DecisionResponse {
  const pend = game.pending();
  if (!pend || pend.player !== player) throw new Error('bot: nothing pending for ' + player);
  const d = pend.decision;
  if (!(game instanceof GameImpl)) return defaultResponse(d);
  const aux = game.pendingAux();
  let resp: DecisionResponse;
  try {
    resp = decide(game, game.g, d, aux, player);
  } catch {
    resp = defaultResponse(d, aux);
  }
  if (validateResponse(game.g, d, aux, resp) !== null) resp = defaultResponse(d, aux);
  // bookkeeping: remember cancelled attempts so the bot does not loop on an action it cannot complete
  const m = mem(game);
  if (resp.kind === 'cancel' && m.lastKey) m.tried.add(m.lastKey);
  return resp;
}

function lifeOf(g: G, p: PlayerId): number { return g.player(p).life; }
function cmcOfObj(g: G, id: ObjectId): number { const o = g.s.objects[id]; return o ? chars(g, o).cmc : 0; }
function isLand(g: G, id: ObjectId): boolean { const o = g.s.objects[id]; return !!o && chars(g, o).types.includes('land'); }

function decide(game: GameImpl, g: G, d: Decision, aux: unknown, me: PlayerId): DecisionResponse {
  const m = mem(game);
  switch (d.kind) {
    case 'mulligan': {
      const lands = d.hand.filter((id) => isLand(g, id)).length;
      const n = d.hand.length;
      return { kind: 'mulligan', keep: (lands >= 2 && lands <= Math.max(5, n - 2)) || d.mulligansTaken >= 3 };
    }
    case 'priority': {
      const s = g.s;
      const pass = d.actions.find((a) => a.type === 'pass' && !a.until) ?? d.actions[0];
      const key = (id: string) => `${s.turn}:${s.step}:${s.stack.length}:${id}`;
      const score = (a: (typeof d.actions)[number]): number => {
        if (m.tried.has(key(a.id))) return -1;
        switch (a.type) {
          case 'playLand': return 100;
          case 'cast': {
            const c = cmcOfObj(g, a.card);
            const o = g.s.objects[a.card];
            const ch = o ? chars(g, o) : null;
            const inst = !!ch && (ch.types.includes('instant') || ch.keywords.includes('Flash'));
            if (s.stack.length > 0) {
              // respond only with instants, only to opponents' stuff
              const top = s.stack[s.stack.length - 1];
              return inst && top.controller !== me ? 20 : -1;
            }
            if (inst && s.activePlayer === me) return -1; // hold instants during own main phase
            if (inst && s.step !== 'declareBlockers' && s.step !== 'end') return -1;
            return 50 + c;
          }
          case 'activate': {
            if (a.isManaAbility || s.stack.length > 0) return -1;
            if (isLand(g, a.card)) return /discard|pay \d+ life/i.test(a.costText) ? -1 : 90; // fetchlands and the like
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
    case 'declareAttackers': {
      const oppsCreatures = g.alivePlayers().map((pl) => pl.id).filter((p) => p !== me).reduce((a, p) => a + g.battlefieldOf(p).filter((o) => chars(g, o).types.includes('creature') && !o.tapped).length, 0);
      const living = g.alivePlayers().map((pl) => pl.id).filter((p) => p !== me);
      const weakest = [...living].sort((a, b) => lifeOf(g, a) - lifeOf(g, b))[0];
      const attacks: { attacker: ObjectId; target: TargetRef }[] = [];
      const mine = d.attackers.length;
      for (const a of d.attackers) {
        const o = g.s.objects[a.id];
        if (!o) continue;
        const ch = chars(g, o);
        const tgt = a.canAttack.find((t) => t.kind === 'player' && t.id === weakest) ?? a.canAttack.find((t) => t.kind === 'player') ?? a.canAttack[0];
        if (!tgt) continue;
        const power = ch.power ?? 0;
        const go = a.mustAttack || (power >= 1 && (oppsCreatures === 0 || mine > 1 || ch.keywords.includes('Flying')) && (lifeOf(g, me) > 8 || oppsCreatures === 0));
        if (go) attacks.push({ attacker: a.id, target: tgt });
      }
      return { kind: 'attackers', attacks };
    }
    case 'declareBlockers': {
      const blocks: { blocker: ObjectId; attacker: ObjectId }[] = [];
      const used = new Set<ObjectId>();
      const life = lifeOf(g, me);
      let incoming = 0;
      for (const aid of d.attackers) { const ao = g.s.objects[aid]; if (ao) incoming += chars(g, ao).power ?? 0; }
      for (const aid of d.attackers) {
        const ao = g.s.objects[aid];
        if (!ao) continue;
        const ach = chars(g, ao);
        const need = d.minBlockers?.[aid] ?? 1;
        const cands = d.blockers.filter((b) => !used.has(b.id) && b.canBlock.includes(aid));
        const safe = cands.filter((b) => { const bo = g.s.objects[b.id]; if (!bo) return false; const bc = chars(g, bo); return (bc.toughness ?? 0) > (ach.power ?? 0) || (incoming >= life - 3); });
        if (safe.length >= need && need <= 2) {
          for (const b of safe.slice(0, need)) { blocks.push({ blocker: b.id, attacker: aid }); used.add(b.id); }
        }
      }
      return { kind: 'blockers', blocks };
    }
    case 'chooseTargets': {
      const src = d.sourceId ? g.s.objects[d.sourceId] : undefined;
      const text = src ? chars(g, src).text + ' ' + d.prompt : d.prompt;
      const hostile = HOSTILE.test(text) && !/target creature you control|you control/i.test(d.prompt);
      const targets: Record<string, TargetRef[]> = {};
      let anyBad = false;
      for (const sp of d.specs) {
        const own = (t: TargetRef): boolean => t.kind === 'player' ? t.id === me : (g.s.objects[t.id]?.controller === me);
        const pref = sp.legal.filter((t) => (hostile ? !own(t) : own(t)));
        const pick = (pref.length ? pref : []).slice().sort((a, b) => (b.kind === 'object' ? cmcOfObj(g, b.id) : 0) - (a.kind === 'object' ? cmcOfObj(g, a.id) : 0));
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
      // costs and losses (discard, sacrifice, ...) take as few as allowed; everything else ("Choose up to 2 cards (basic land)",
      // "return up to ...", searches) is a gain, so take as many as allowed
      const bad = /discard|sacrifice|exile|legend|bottom|lose|destroy|counter|opponent/i.test(d.prompt) || d.purpose === 'additionalCost';
      const sorted = [...d.from].sort((a, b) => cmcOfObj(g, a) - cmcOfObj(g, b));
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
    case 'chooseOption': {
      const ok = d.options.filter((o) => !o.disabled);
      if (d.purpose === 'commanderZone') return { kind: 'options', ids: ok.some((o) => o.id === 'yes') ? ['yes'] : [ok[0].id] };
      if (d.purpose === 'manualRequest') return { kind: 'options', ids: [ok.find((o) => o.id === 'deny' || o.id === 'no')?.id ?? ok[0].id] };
      if (d.purpose === 'optional' || d.purpose === 'optionalTrigger') {
        const yes = ok.find((o) => o.id === 'yes');
        return { kind: 'options', ids: [yes ? yes.id : ok[0].id].slice(0, Math.max(d.min, 1)) };
      }
      if (d.purpose === 'kicker') return { kind: 'options', ids: [ok.find((o) => o.id === 'no')?.id ?? ok[0].id] };
      const ids: string[] = [];
      for (const o of ok) if (ids.length < Math.max(d.min, 1) && ids.length < d.max) ids.push(o.id);
      if (ids.length < d.min) return defaultResponse(d, aux);
      return { kind: 'options', ids };
    }
    case 'chooseNumber': {
      if (d.purpose === 'x') return { kind: 'number', value: Math.max(d.min, Math.min(d.max, 2)) };
      return { kind: 'number', value: d.min };
    }
    case 'payMana': {
      if (d.canAutoPay) return { kind: 'payMana', auto: true };
      return d.cancellable ? { kind: 'cancel' } : { kind: 'payMana', auto: true };
    }
    case 'distribute': {
      // put everything on the first target that can absorb it (combat damage: kill what we can, rest to the last)
      return defaultResponse(d, aux);
    }
    case 'manualResolve': return { kind: 'done' };
  }
}
