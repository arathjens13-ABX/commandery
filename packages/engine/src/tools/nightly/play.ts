// Plays one nightly test game from its spec and reports everything that went wrong. Deterministic: same spec, same game.
import type { CardDef, Decision, DecisionResponse, PlayerId, TargetRef } from '@commandery/shared';
import { createGame, replayGame } from '../../game.js';
import type { GameImpl } from '../../game.js';
import type { CardDatabase, SeatConfig } from '../../api.js';
import { botRespond } from '../../bot.js';
import { validateResponse } from '../../validate.js';
import { cardSupport } from '../../support.js';
import { checkInvariants, probeCancel } from '../shared.js';
import { picker, type GameSpec, type Pick } from './decks.js';
import { cardCounts, noteSpell, snapshot, tableProblems, verify, wrongTargets, type Snap } from './checks.js';
import type { StackItem } from '../../state.js';

export type Kind = 'crash' | 'hang' | 'loop' | 'stuck' | 'rules' | 'replay' | 'undo' | 'manual' | 'wrong' | 'nothing';
/** One problem seen in a game. `sig` identifies the root cause: problems with the same kind and sig are the same entry. */
export interface Problem { kind: Kind; sig: string; card: string; detail: string; turn: number }
export interface GameReport {
  problems: Problem[];
  /** cards that were played or whose abilities resolved */
  played: string[];
  /** per "card|check": did the result match the text (1) or not (0) in this game */
  checks: Record<string, { ok: number; bad: number; detail?: string }>;
  /** per "card|api": abilities that did something / nothing */
  effects: Record<string, { did: number; nothing: number; text?: string }>;
  turns: number; decisions: number; ended: 'win' | 'turn cap' | 'broken'; ms: number;
}

const TURN_CAP = 40;
/** effects that only prepare something for later, so nothing visible happens when they resolve */
const SETUP = new Set(['PermanentCreature', 'PermanentNoncreature', 'DelayedTrigger', 'ImmediateTrigger', 'Effect', 'Regenerate', 'Fog', 'Cleanup', 'StoreSVar', 'RollPlanarDice']);
/** decisions in one turn: far beyond any real turn, so the game is going round in circles */
const LOOP_CAP = 6000;

export function configOf(db: CardDatabase, spec: GameSpec) {
  const card = (n: string) => { const c = db.byName.get(n.toLowerCase()); if (!c) throw new Error(`card not in the database: ${n}`); return c; };
  const seats: SeatConfig[] = spec.decks.map((d, i) => ({ id: `p${i + 1}`, name: `p${i + 1}`, commanders: d.commanders.map(card), library: d.cards.flatMap(([n, k]) => Array.from({ length: k }, () => card(n))) }));
  return { gameId: `nightly-${spec.seed}`, format: 'commander' as const, seed: spec.seed + '-' + 'ab'.repeat(16), rated: false, seats, randomizeFirst: true, cards: db };
}

export const normalise = (s: string): string => s.replace(/\bo\d+\b/g, 'oN').replace(/\d+/g, 'N').replace(/\s+/g, ' ').slice(0, 140);

/** "TypeError: x is undefined" + the engine function it happened in, without line numbers (they move with every change). */
export function errorSig(e: unknown): { sig: string; detail: string } {
  if (!(e instanceof Error)) return { sig: normalise(String(e)), detail: String(e) };
  const frames = (e.stack ?? '').split('\n').filter((l) => /^\s+at /.test(l));
  const own = frames.map((l) => /at (?:async )?(?:Object\.)?([\w.$<>]+) \(?.*\/src\/([\w/]+\.ts)/.exec(l)).find((m) => m);
  return { sig: `${normalise(e.message)}${own ? ` in ${own[1]} (${own[2]})` : ''}`, detail: [e.message, ...frames.slice(0, 6).map((l) => l.trim().replace(/\(?(?:file:\/\/)?\/.*\/src\//, '(src/'))].join(' | ') };
}

/** A random legal-looking answer, to reach plays the practice bot never makes. The caller validates it. */
function wildResponse(d: Decision, pick: Pick): DecisionResponse | null {
  const some = <T>(from: T[], min: number, max: number): T[] => {
    const a = [...from]; const n = Math.min(a.length, min + pick(Math.max(1, Math.min(max, a.length) - min + 1)));
    const out: T[] = []; while (out.length < n) out.push(a.splice(pick(a.length), 1)[0]); return out;
  };
  switch (d.kind) {
    case 'priority': {
      const acts = d.actions.filter((a) => a.type !== 'pass' && !(a.type === 'activate' && a.isManaAbility));
      return acts.length ? { kind: 'action', actionId: acts[pick(acts.length)].id } : null;
    }
    case 'chooseTargets': { const targets: Record<string, TargetRef[]> = {}; for (const s of d.specs) targets[s.id] = some(s.legal, s.min, s.max); return { kind: 'targets', targets }; }
    case 'chooseCards': return { kind: 'cards', cards: some(d.from, d.min, d.max) };
    case 'chooseOption': return { kind: 'options', ids: some(d.options.filter((o) => !o.disabled), d.min, d.max).map((o) => o.id) };
    case 'chooseNumber': return { kind: 'number', value: d.min + pick(Math.max(1, Math.min(d.max - d.min, 5) + 1)) };
    case 'declareAttackers': return { kind: 'attackers', attacks: d.attackers.filter((a) => a.canAttack.length && (a.mustAttack || pick(2) === 0)).map((a) => ({ attacker: a.id, target: a.canAttack[pick(a.canAttack.length)] })) };
    default: return null;
  }
}

export interface PlayOptions { /** called often with what the game is doing, so a hang can be pinned on a card */ beat?: (what: string) => void }

export function playGame(db: CardDatabase, spec: GameSpec, opt: PlayOptions = {}): GameReport {
  const t0 = Date.now();
  const pick = picker(spec.seed + ':play');
  const cfg = configOf(db, spec);
  const rep: GameReport = { problems: [], played: [], checks: {}, effects: {}, turns: 0, decisions: 0, ended: 'broken', ms: 0 };
  const bot = (g: GameImpl, who: PlayerId): DecisionResponse => botRespond(g, who, spec.levels?.[cfg.seats.findIndex((x) => x.id === who)] ?? 'normal');
  const played = new Set<string>();
  const once = new Set<string>();
  let game: GameImpl | null = null;
  let doing = 'starting the game', card = '';
  const problem = (kind: Kind, sig: string, c: string, detail: string) => {
    const k = `${kind}|${sig}|${c}`;
    if (once.has(k)) return;
    once.add(k);
    rep.problems.push({ kind, sig, card: c, detail: detail.slice(0, 900), turn: game?.g.s.turn ?? 0 });
  };
  const beat = (what: string) => { doing = what; opt.beat?.(`turn ${game?.g.s.turn ?? 0}: ${what}`); };
  try {
    beat(doing);
    game = createGame(cfg) as GameImpl;
    const g = game.g;
    const snaps = new WeakMap<StackItem, { snap: Snap; noops: number }>();
    g.watch = {
      before(item) {
        card = item.sourceName;
        if (item.kind === 'spell') { const o = g.obj(item.id); if (o) { card = g.nameOf(o); noteSpell(g, item); const d = g.def(o); if (d) played.add(d.name); } }
        else { const o = g.obj(item.sourceId) ?? item.sourceLki?.obj; const d = o && !o.copyFace ? g.def(o) : undefined; if (d) played.add(d.name); }
        beat(`resolving ${card}${item.kind === 'spell' ? '' : ` (${item.text})`}`);
        const snap = snapshot(g, item);
        for (const t of wrongTargets(item, snap)) problem('rules', t.sig, t.card, t.detail);
        snaps.set(item, { snap, noops: g.noops.length });
      },
      after(item) {
        const b = snaps.get(item);
        if (!b) return;
        for (const c of verify(g, item, b.snap)) { const e = (rep.checks[`${c.card}|${c.check}`] ??= { ok: 0, bad: 0 }); if (c.ok) e.ok++; else { e.bad++; e.detail ??= `turn ${g.s.turn}: ${c.detail}. Text: "${b.snap.text.slice(0, 200)}"`; } }
        const p = item.ability?.params ?? {};
        // abilities with a printed condition often do nothing, rightly
        if (item.kind !== 'spell' || !Object.values(item.targets).flat().length) {
          const conditional = Object.keys(p).some((k) => /^Condition|^CheckSVar|^IsPresent|^Unless/.test(k));
          const api = item.ability?.api;
          if (api && !conditional && !SETUP.has(api)) {
            const e = (rep.effects[`${item.sourceName}|${api}`] ??= { did: 0, nothing: 0 });
            if (g.noops.length > b.noops) { e.nothing++; e.text ??= item.text; } else e.did++;
          }
        }
        card = '';
      },
    };
    let turn = 0, inTurn = 0, counts = cardCounts(g);
    for (;;) {
      if (game.isOver()) { rep.ended = 'win'; break; }
      const p = game.pending();
      if (!p) { problem('stuck', 'the game is not over but nobody has anything to do', card, `after ${doing}`); break; }
      const s = g.s;
      if (s.turn > TURN_CAP) { rep.ended = 'turn cap'; break; }
      if (s.turn !== turn) {
        turn = s.turn; inTurn = 0;
        const now = cardCounts(g);
        for (const pl of g.alivePlayers()) if ((now[pl.id] ?? 0) < (counts[pl.id] ?? 0)) problem('rules', 'a card vanished from the game', '', `${pl.id} owned ${counts[pl.id]} cards at the start of the previous turn, now ${now[pl.id]}. Recent plays: ${recent(game)}`);
        counts = now;
      }
      rep.decisions++;
      if (++inTurn > LOOP_CAP) {
        const it = s.stack[s.stack.length - 1], from = p.decision.sourceId ? g.obj(p.decision.sourceId) : undefined;
        const name = from ? g.nameOf(from) : it?.sourceName ?? '';
        problem('loop', p.decision.kind === 'priority' ? `endless turn around ${name || 'priority'}` : `the same question keeps coming back: ${normalise(p.decision.prompt.split(name || '\n').join('~'))}`, name, `more than ${LOOP_CAP} decisions in turn ${s.turn}; last question: ${p.decision.prompt}`);
        break;
      }
      const who = p.player as PlayerId;
      if (p.decision.kind === 'manualResolve') {
        const m = g.manualReasons[g.manualReasons.length - 1];
        const src = p.decision.sourceId ? g.obj(p.decision.sourceId) ?? s.lki[p.decision.sourceId]?.obj : undefined;
        const def = (src ? g.def(src) : undefined) ?? db.byName.get((m?.source ?? '').toLowerCase());
        // cards the coverage report already calls partial or manual are on the card-fix list anyway
        if (def && cardSupport(def).level === 'full') problem('manual', `${m?.api}: ${normalise(m?.why ?? '')}`, m?.source ?? '?', p.decision.text);
      }
      const src = p.decision.sourceId ? g.obj(p.decision.sourceId) : undefined;
      beat(`${p.decision.kind}${src ? ` for ${g.nameOf(src)}` : ''}: ${p.decision.prompt}`);
      if (p.decision.kind === 'priority' && pick(12) === 0) {
        const c = probeCancel(game, who, pick(3), pick, bot);
        if (c.problem) problem('undo', normalise(c.problem.replace(/".*"/, 'an action')), /"(?:Cast |Activate )?([^":]+)/.exec(c.problem)?.[1] ?? '', `${c.problem} ${c.detail ?? ''}`);
        if (c.attempted) continue;
      }
      let r: DecisionResponse | null = null;
      if (spec.wild && pick(p.decision.kind === 'priority' ? 8 : 3) === 0) {
        r = wildResponse(p.decision, pick);
        if (r && validateResponse(g, p.decision, game.pendingAux(), r) !== null) r = null;
      }
      r ??= bot(game, who);
      if (r.kind === 'action' && p.decision.kind === 'priority') {
        const id = r.actionId;
        const a = p.decision.actions.find((x) => x.id === id);
        const o = a && 'card' in a && a.card ? g.obj(a.card) : undefined;
        if (a && a.type !== 'pass') beat(`${a.type} ${o ? g.nameOf(o) : ''}`);
        if (a?.type === 'playLand' && o) { const d = g.def(o); if (d) played.add(d.name); }
      }
      const res = game.respond(who, p.decision.id, r);
      if (!res.ok) {
        problem('stuck', `${p.decision.kind} refuses every bot answer: ${normalise(res.error)}`, src ? g.nameOf(src) : '', `${p.decision.prompt} -> ${res.error}`);
        if (!game.timeoutDefault().ok) break;
      }
      const inv = checkInvariants(game);
      if (inv.length) { problem('rules', normalise(inv[0].replace(/p\d\./g, '')), '', `${inv.slice(0, 3).join('; ')}. Doing: ${doing}`); break; }
      const q = game.pending();
      if (q?.decision.kind === 'priority') for (const t of tableProblems(g)) problem('rules', t.sig, t.card, `${t.detail}. Doing: ${doing}`);
    }
    if (rep.problems.every((x) => x.kind !== 'loop')) {
      beat('replaying the recorded game');
      const again = replayGame(cfg, game.inputLog()) as GameImpl;
      if (JSON.stringify(again.g.s) !== JSON.stringify(g.s)) problem('replay', 'a replay of the same moves ends differently', '', diff(again.g.s, g.s));
    }
  } catch (e) {
    const x = errorSig(e);
    problem('crash', x.sig, card || (game ? scriptOwner(game, x.detail) : ''), `${x.detail}. Doing: ${doing}`);
  }
  rep.played = [...played];
  rep.turns = game?.g.s.turn ?? 0;
  rep.ms = Date.now() - t0;
  return rep;
}

/** The card in this game whose script contains the expression an "unsupported ..." error complains about. */
function scriptOwner(game: GameImpl, message: string): string {
  const expr = /unsupported (?:value expression: |Defined\$ )(.+?) \|/.exec(message)?.[1];
  if (!expr) return '';
  const uses = (c: CardDef | undefined) => !!c && JSON.stringify(c.faces).includes(JSON.stringify(expr).slice(1, -1));
  const all = Object.values(game.g.s.objects);
  const hit = all.find((o) => o.zone === 'battlefield' && uses(game.g.def(o))) ?? all.find((o) => uses(game.g.def(o)));
  return hit ? game.g.def(hit)!.name : '';
}
function recent(game: GameImpl): string {
  return game.g.s.log.slice(-60).filter((l) => l.kind === 'action').slice(-5).map((l) => l.text.replace(/\[\[(\w+)\]\]/g, (_m, id: string) => l.refs?.[id]?.name ?? id)).join('; ');
}
function diff(a: object, b: object): string {
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  return 'differs in: ' + Object.keys(y).filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k])).join(', ');
}
