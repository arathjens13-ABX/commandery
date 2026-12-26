// Bot arena: how often does each difficulty level win? `npm run arena -w @commandery/engine -- hard,normal,normal,normal 200 [seed]`; FORMAT=duel-commander, brawl (two levels) or oathbreaker for another format
// Plays precon games between the given levels, one per seat. The same decks are played once per seat rotation, so every
// level gets every deck and every seat equally often. Splits the games over worker threads (ARENA_JOBS, default: all cores).
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import type { PlayerId } from '@commandery/shared';
import { BOT_LEVELS, FORMATS, type BotLevel } from '@commandery/shared';
import { createGame } from '../game.js';
import type { GameImpl } from '../game.js';
import { botRespond } from '../bot.js';
import { nextU32, seedFromString } from '../rng.js';
import { loadDbSync, loadPrecons, seatFromPrecon, toolFormat } from './shared.js';

const TURN_CAP = 100; // turns at the table, all players together
interface Job { levels: BotLevel[]; from: number; to: number; seed: string; step: number }
interface Tally { wins: Record<string, number>; ahead: Record<string, number>; seats: Record<string, number>; games: number; capped: number; rejected: number; errors: string[]; turns: number; decisions: number; thinkMs: Record<string, number>; maxMs: Record<string, number> }

function run(job: Job): Tally {
  const db = loadDbSync();
  const format = toolFormat();
  const precons = loadPrecons(format);
  const out: Tally = { wins: {}, ahead: {}, seats: {}, games: 0, capped: 0, rejected: 0, errors: [], turns: 0, decisions: 0, thinkMs: {}, maxMs: {} };
  const add = (r: Record<string, number>, k: string, n: number) => { r[k] = (r[k] ?? 0) + n; };
  const np = job.levels.length;
  for (let i = job.from; i < job.to; i += job.step) {
    const round = Math.floor(i / np), turnBy = i % np;
    const st = seedFromString(`${job.seed}:${round}`);
    const seats: NonNullable<ReturnType<typeof seatFromPrecon>>[] = [];
    while (seats.length < np) { const s = seatFromPrecon(db, precons[nextU32(st) % precons.length], `p${seats.length + 1}`); if (s) seats.push(s); }
    const level: Record<string, BotLevel> = {};
    seats.forEach((s, k) => { level[s.id] = job.levels[(k + turnBy) % np]; });
    try {
      const game = createGame({ gameId: `arena-${job.seed}-${round}`, format, seed: `${job.seed}-${round}-` + 'ab'.repeat(16), rated: false, seats, randomizeFirst: true, cards: db }) as GameImpl;
      let steps = 0;
      while (!game.isOver() && game.g.s.turn <= TURN_CAP && ++steps < 60000) {
        const p = game.pending();
        if (!p) { out.errors.push(`game ${i}: nothing pending`); break; }
        const lv = level[p.player];
        const t = performance.now();
        const r = botRespond(game, p.player as PlayerId, lv);
        const ms = performance.now() - t;
        add(out.thinkMs, lv, ms); add(out.thinkMs, `${lv}#`, 1);
        out.maxMs[lv] = Math.max(out.maxMs[lv] ?? 0, ms);
        const res = game.respond(p.player, p.decision.id, r);
        if (!res.ok) { out.rejected++; if (!game.timeoutDefault().ok) break; }
      }
      out.games++; out.turns += game.g.s.turn; out.decisions += steps;
      for (const s of seats) add(out.seats, level[s.id], 1);
      const won = game.result()?.winner;
      if (won) add(out.wins, level[won], 1);
      if (!game.isOver()) out.capped++;
      // who leads at the end counts games that hit the turn cap too (the survivor with the most life)
      const lead = won ?? game.g.s.players.filter((x) => x.status === 'playing').sort((a, b) => b.life - a.life)[0]?.id;
      if (lead) add(out.ahead, level[lead], 1);
    } catch (e) { out.errors.push(`game ${i}: ${e instanceof Error ? (e.stack ?? e.message).split('\n').slice(0, 3).join(' | ') : String(e)}`); }
  }
  return out;
}

if (!isMainThread) parentPort!.postMessage(run(workerData as Job));
else {
  const levels = (process.argv[2] ?? 'hard,normal,normal,normal').split(',') as BotLevel[];
  const max = FORMATS[toolFormat()].maxPlayers;
  const bad = levels.find((l) => !BOT_LEVELS.includes(l));
  if (bad || levels.length < 2 || levels.length > max) { console.error(`levels: 2-${max} of ${BOT_LEVELS.join(', ')}, separated by commas`); process.exit(1); }
  const games = parseInt(process.argv[3] ?? '100', 10);
  const seed = process.argv[4] ?? 'arena';
  const jobs = Math.min(games, parseInt(process.env.ARENA_JOBS ?? '', 10) || availableParallelism());
  const t0 = Date.now();
  const parts = await Promise.all(Array.from({ length: jobs }, (_, k) => new Promise<Tally>((ok, no) => {
    // tsx does not reach worker threads by itself
    const w = new Worker(`import('tsx/esm/api').then((t) => { t.register(); return import(${JSON.stringify(import.meta.url)}); })`, { eval: true, workerData: { levels, from: k, to: games, seed, step: jobs } satisfies Job });
    w.once('message', ok); w.once('error', no);
  })));
  const sum = (f: (t: Tally) => number) => parts.reduce((a, t) => a + f(t), 0);
  const n = sum((t) => t.games);
  console.log(`${n} games, ${levels.join(' vs ')}: ${((Date.now() - t0) / 1000).toFixed(0)}s, ${(sum((t) => t.turns) / n).toFixed(1)} turns a game, ${sum((t) => t.capped)} reached the turn cap, ${sum((t) => t.rejected)} rejected answers`);
  for (const l of [...new Set(levels)]) {
    const seats = sum((t) => t.seats[l] ?? 0), wins = sum((t) => t.wins[l] ?? 0), first = sum((t) => t.ahead[l] ?? 0);
    const p = wins / seats, err = 1.96 * Math.sqrt((p * (1 - p)) / seats);
    console.log(`  ${l.padEnd(6)} wins ${(100 * p).toFixed(1)}% of its seats (+/- ${(100 * err).toFixed(1)}; an even game would be ${(100 / levels.length).toFixed(0)}%), ahead at the end ${(100 * first / seats).toFixed(1)}%, thinks ${(sum((t) => t.thinkMs[l] ?? 0) / Math.max(1, sum((t) => t.thinkMs[`${l}#`] ?? 0))).toFixed(2)}ms (longest ${Math.max(...parts.map((t) => t.maxMs[l] ?? 0)).toFixed(0)}ms)`);
  }
  const errors = parts.flatMap((t) => t.errors);
  if (errors.length) { console.log(`${errors.length} errors:`); for (const e of errors.slice(0, 10)) console.log('  ' + e); process.exitCode = 1; }
}
