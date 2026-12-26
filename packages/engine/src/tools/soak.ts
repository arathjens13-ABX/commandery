// Seeded bot-vs-bot soak test: `npm run soak -w @commandery/engine -- 50 [seed]`; FORMAT=duel-commander, brawl or oathbreaker plays another format
import type { PlayerId } from '@commandery/shared';
import { FORMATS, DEFAULT_STOPS } from '@commandery/shared';
import { createGame, replayGame } from '../game.js';
import type { GameImpl } from '../game.js';
import { botRespond } from '../bot.js';
import { nextU32, seedFromString } from '../rng.js';
import { probeCancel, checkInvariants, loadDbSync, loadPrecons, seatFromPrecon, toolFormat } from './shared.js';

const N = parseInt(process.argv[2] ?? '50', 10);
const BASE = process.argv[3] ?? 'soak';
const TURN_CAP = 40;
const TOP = parseInt(process.env.SOAK_TOP ?? '0', 10); // SOAK_TOP=40 lists more no-ops / manual fallbacks

const db = loadDbSync();
const format = toolFormat();
const precons = loadPrecons(format);
const rngState = seedFromString(BASE);
function pick(n: number): number { return nextU32(rngState) % n; }

let exceptions = 0, finished = 0, capped = 0, invariantFails = 0, replayMismatch = 0;
const errors = new Map<string, number>();
const resultKinds = new Map<string, number>();
let totalInputs = 0;
const decisionsByKind = new Map<string, number>();
let totalDecisions = 0, forcedPasses = 0;
let spellsCast = 0, activations = 0, attacks = 0, combatDamageEvents = 0, playerTurns = 0, endedByDamage = 0;
const noopByCard = new Map<string, number>();
const manualByReason = new Map<string, number>();
let noopTotal = 0, manualTotal = 0, resolutions = 0;
const t0 = Date.now();

const probeStats = { attempted: 0, rolledBack: 0, mismatches: 0 };
function probeCancelHere(game: GameImpl, player: PlayerId, depth: number): boolean {
  const r = probeCancel(game, player, depth, pick, botRespond);
  if (r.attempted) probeStats.attempted++;
  if (r.rolledBack) probeStats.rolledBack++;
  if (r.problem) { probeStats.mismatches++; errors.set(`cancel: ${r.problem}`, (errors.get(`cancel: ${r.problem}`) ?? 0) + 1); if (process.env.SOAK_VERBOSE) console.error('  cancel problem:', r.problem, r.detail ?? ''); }
  return r.rolledBack;
}

for (let i = 0; i < N; i++) {
  const np = 2 + pick(FORMATS[format].maxPlayers - 1);
  const seats = [] as NonNullable<ReturnType<typeof seatFromPrecon>>[];
  while (seats.length < np) {
    const s = seatFromPrecon(db, precons[pick(precons.length)], `p${seats.length + 1}`);
    if (s) seats.push(s);
  }
  const cfg = {
    gameId: `soak-${i}`, format, seed: `${BASE}-${i}-` + 'ab'.repeat(16), rated: false, seats, randomizeFirst: true, cards: db,
  };
  let game: GameImpl | null = null;
  try {
    game = createGame(cfg) as GameImpl;
    // SOAK_LEGACY=1: pre-round-1 behaviour (no auto-pass / auto-pay / auto-pick) for before/after decision counts
    if (process.env.SOAK_LEGACY) for (const s of cfg.seats) game.setStops(s.id, { ...DEFAULT_STOPS, autoPassNoActions: false, autoPay: 'never', autoPick: false });
    let steps = 0;
    while (!game.isOver()) {
      const p = game.pending();
      if (!p) { errors.set('no pending', (errors.get('no pending') ?? 0) + 1); invariantFails++; break; }
      if (game.g.s.turn > TURN_CAP) { capped++; break; }
      if (process.env.SOAK_TRACE && steps % 20000 === 0) console.error(`game ${i} step ${steps} turn ${game.g.s.turn} ${game.g.s.step} ${p.decision.kind} ${p.decision.prompt}`);
      if (++steps > 200000) { errors.set('step cap', 1); break; }
      // occasionally a player concedes (the pending player, or another one) to exercise elimination paths
      if (np > 2 && pick(1500) === 0) {
        const alive = game.g.s.players.filter((x) => x.status === 'playing').map((x) => x.id);
        if (alive.length > 2) {
          const victim = alive[pick(alive.length)];
          const cr = game.concede(victim);
          if (!cr.ok) { errors.set('concede rejected: ' + cr.error, 1); invariantFails++; }
          if (game.isOver()) break;
          continue;
        }
      }
      totalDecisions++;
      decisionsByKind.set(p.decision.kind, (decisionsByKind.get(p.decision.kind) ?? 0) + 1);
      if (p.decision.kind === 'priority' && !p.decision.actions.some((a) => a.type !== 'pass' && !a.isManaAbility)) forcedPasses++;
      if (!process.env.SOAK_NOCANCEL && p.decision.kind === 'priority' && pick(6) === 0) {
        if (probeCancelHere(game, p.player as PlayerId, pick(3))) { if (game.isOver()) break; continue; }
        if (game.isOver()) break;
        if (!game.pending() || game.pending()!.decision.id !== p.decision.id || game.pending()!.player !== p.player) continue;
      }
      const lifeBefore = game.g.s.players.reduce((a, x) => a + x.life, 0);
      const stepBefore = game.g.s.step;
      const r = botRespond(game, p.player as PlayerId);
      const res = game.respond(p.player, p.decision.id, r);
      if (!res.ok) {
        const k = `rejected: ${p.decision.kind}: ${res.error}`;
        errors.set(k, (errors.get(k) ?? 0) + 1);
        invariantFails++;
        const d = game.timeoutDefault();
        if (!d.ok) break;
      }
      if ((stepBefore === 'combatDamage' || stepBefore === 'firstStrikeDamage' || game.g.s.step === 'combatDamage') && game.g.s.players.reduce((a, x) => a + x.life, 0) < lifeBefore) combatDamageEvents++;
      const inv = checkInvariants(game);
      if (inv.length) { invariantFails++; if (process.env.SOAK_VERBOSE) { console.error(`game ${i} turn ${game.g.s.turn}:`, inv.slice(0, 3)); if (process.env.SOAK_VERBOSE === '2') console.error(game.g.s.log.slice(-8).map((l) => l.text).join('\n'), JSON.stringify(game.g.s.lists)); } for (const e of inv.slice(0, 3)) { const k = 'invariant: ' + e.replace(/\d+/g, 'N'); errors.set(k, (errors.get(k) ?? 0) + 1); } break; }
    }
    totalInputs += game.inputLog().length;
    // silent no-op audit: abilities that resolved with zero state change and zero log of their own (see G.noops), and manual fallbacks by cause
    for (const n of game.g.noops) { noopTotal++; const k = `${n.source} [${n.api}]`; noopByCard.set(k, (noopByCard.get(k) ?? 0) + 1); }
    for (const m of game.g.manualReasons) { manualTotal++; const k = `${m.api}: ${m.why.replace(/\d+/g, 'N').slice(0, 60)}`; manualByReason.set(k, (manualByReason.get(k) ?? 0) + 1); }
    for (const l of game.g.s.log) if (/ resolves[:,]/.test(l.text)) resolutions++;
    for (const l of game.g.s.log) { if (l.kind === 'action') { if (/ casts /.test(l.text)) spellsCast++; else if (/ activates /.test(l.text)) activations++; else if (/ attacks .+ with /.test(l.text)) attacks++; } }
    for (const v of Object.values(game.g.s.turnsTaken)) playerTurns += v;
    if (game.isOver()) {
      finished++;
      const r = game.result();
      if (r && !/turn|draw|conced/i.test(r.reason ?? '')) endedByDamage++;
      const rk = (r?.reason ?? "unknown").slice(0, 30); resultKinds.set(rk, (resultKinds.get(rk) ?? 0) + 1);
    }
    // determinism: replaying the recorded inputs must give an identical state
    if (process.env.SOAK_TIME) console.error(`game ${i} played in ${((Date.now() - t0) / 1000).toFixed(1)}s turn=${game.g.s.turn} inputs=${game.inputLog().length}; replaying`);
    const rep = replayGame(cfg, game.inputLog()) as GameImpl;
    if (process.env.SOAK_TIME) console.error(`game ${i} replayed at ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    if (JSON.stringify(rep.g.s) !== JSON.stringify(game.g.s)) { replayMismatch++; errors.set('replay mismatch', (errors.get('replay mismatch') ?? 0) + 1); }
  } catch (e) {
    exceptions++;
    const msg = (e instanceof Error ? (e.stack ?? e.message).split('\n').slice(0, 4).join(' | ') : String(e));
    errors.set(msg, (errors.get(msg) ?? 0) + 1);
    if (process.env.SOAK_VERBOSE) console.error(`game ${i} (${np}p) threw`, e);
  }
}
console.log(`soak: ${N} games, ${((Date.now() - t0) / 1000).toFixed(1)}s, inputs=${totalInputs}`);
console.log(`  finished=${finished} turnCapped=${capped} exceptions=${exceptions} invariantFails=${invariantFails} replayMismatch=${replayMismatch}`);
console.log('  results:', Object.fromEntries(resultKinds));
for (const [k, v] of [...errors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`  ${v}x ${k}`);
console.log(`  decisions: total=${totalDecisions} perPlayerTurn=${(totalDecisions / Math.max(1, playerTurns)).toFixed(2)} forcedPasses=${forcedPasses} (${(forcedPasses / Math.max(1, playerTurns)).toFixed(2)}/playerTurn) byKind=${JSON.stringify(Object.fromEntries(decisionsByKind))}`);
console.log(`  resolution lines: ${resolutions}; silent no-op resolutions: ${noopTotal} (${noopByCard.size} distinct); manual fallbacks: ${manualTotal}`);
for (const [k, v] of [...noopByCard.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP || 12)) console.log(`    no-op ${v}x ${k}`);
for (const [k, v] of [...manualByReason.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP || 8)) console.log(`    manual ${v}x ${k}`);
const spt = playerTurns ? spellsCast / playerTurns : 0;
console.log(`  cancel probes: attempted=${probeStats.attempted} rolledBack=${probeStats.rolledBack} stateMismatch=${probeStats.mismatches}`);
console.log(`  activity: spellsCast=${spellsCast} activations=${activations} attacks=${attacks} combatDamageEvents=${combatDamageEvents} gamesEndedByPlay=${endedByDamage} playerTurns=${playerTurns} spells/playerTurn=${spt.toFixed(2)}`);
const dead = spt < 0.05;
if (dead) console.log('  FAIL: bots essentially never cast spells (average spells per player-turn ~0); mana payment is probably broken');
process.exit(exceptions || invariantFails || replayMismatch || probeStats.mismatches || dead ? 1 : 0);
