// Reads in-game card reports and replays them. See docs/CARD-REPORTS.md.
//   npm run reports -w @commandery/server -- pull --url https://<site> --key <private.pem> --dir <folder>
//   npm run reports -w @commandery/server -- list --dir <folder>
//   npm run reports -w @commandery/server -- show <report.json> [--end]
import fs from 'node:fs';
import path from 'node:path';
import { sign } from 'node:crypto';
import type { GameView } from '@commandery/shared';
import { loadConfig } from '../config.js';
import { CardStore } from '../cards/store.js';
import { applyRecorded, loadEngine, type EngineAdapter } from '../engine/adapter.js';
import type { Game } from '../engine/types.js';
import { scrubView, signedText, type CardReport } from '../reports.js';
import { errMsg, silentLogger } from '../util.js';

/** Downloads every report above `after`. */
export async function fetchReports(origin: string, privateKeyPem: string, after = 0): Promise<{ number: number; report: CardReport }[]> {
  const out: { number: number; report: CardReport }[] = [];
  for (let more = true; more;) {
    const p = `/api/reports?after=${out.at(-1)?.number ?? after}`;
    const ts = String(Date.now());
    const res = await fetch(new URL(p, origin), { headers: { 'x-reports-time': ts, 'x-reports-signature': sign(null, Buffer.from(signedText(p, ts)), privateKeyPem).toString('base64') } });
    if (!res.ok) throw new Error(`${origin} answered ${res.status} to ${p}${res.status === 404 ? ' (reports are not switched on there, or it runs an older version)' : ''}`);
    const page = (await res.json()) as { reports: { number: number; report: CardReport }[]; more: boolean };
    out.push(...page.reports);
    more = page.more && page.reports.length > 0;
  }
  return out;
}

export interface Replayed {
  game: Game;
  /** Inputs applied, of how many. */
  applied: number;
  total: number;
  /** Set when the replay stopped early: the engine no longer accepts what was played. */
  error?: string;
  /** Does the replayed table equal the one saved in the report? Null when there is nothing to compare. */
  matches: boolean | null;
}

/** Rebuilds the reported game: up to what was on the reporter's screen, or (`end`) to the last input. */
export function replayReport(adapter: EngineAdapter, r: CardReport, end = false): Replayed {
  const make = () => adapter.createGame({
    gameId: r.game.id, format: r.game.format as never, seed: r.game.seed, rated: r.game.rated, randomizeFirst: r.game.config.randomizeFirst,
    ...(r.game.config.variant ? { variant: r.game.config.variant } : {}), cards: adapter.cards,
    seats: r.seats.map((s) => ({ id: s.id, name: s.name, bot: s.bot, ...adapter.resolveDeck({ name: 'Reported deck', format: r.game.format as never, commanders: s.commanders, cards: s.cards }) })),
  });
  const total = r.inputs.length;
  const run = (upTo: number) => {
    const game = make();
    let applied = 0;
    let error: string | undefined;
    // the last position whose view the reporter could already have had on screen
    let seenAt = 0;
    const seen = r.seen ? r.seen.version - (r.seen.replay ? 0 : r.live?.versionOffset ?? 0) : Infinity;
    try {
      while (applied < upTo) {
        const res = applyRecorded(game, r.inputs[applied]!);
        if (!res.ok) { error = res.error; break; }
        applied++;
        if (game.version() <= seen) seenAt = applied;
      }
    } catch (e) { error = errMsg(e); }
    return { game, applied, error, seenAt };
  };
  const full = run(total);
  let matches: boolean | null = null;
  if (full.error) matches = false;
  else if (r.live?.view) {
    const label = new Map(r.seats.map((s) => [s.id, s.name]));
    const v = scrubView(full.game.view(r.reporter), label);
    matches = JSON.stringify({ ...v, version: 0 }) === JSON.stringify({ ...r.live.view, version: 0 });
  }
  const at = end || full.error || full.seenAt === total ? full : run(full.seenAt);
  return { game: at.game, applied: at.applied, total, error: full.error, matches };
}

function table(game: Game, r: CardReport): string {
  const pub = game.view(null);
  const lines = [`Turn ${pub.turn}, ${pub.step}, active: ${name(r, pub.activePlayer)}`];
  for (const p of pub.players) {
    const v: GameView = game.view(p.id);
    const z = v.zones[p.id]!;
    const cards = (ids: string[]) => ids.map((id) => {
      const o = v.objects[id];
      if (!o) return id;
      const bits = [o.tapped && 'tapped', o.power != null && `${o.power}/${o.toughness}`, ...Object.entries(o.counters ?? {}).map(([k, n]) => `${n} ${k}`)].filter(Boolean);
      return `${o.name ?? '(face down)'} [${id}${bits.length ? `; ${bits.join(', ')}` : ''}]`;
    }).join(', ') || '-';
    lines.push('', `${p.name}${p.id === r.reporter ? ' (reporter)' : ''}: ${p.life} life, ${p.status}, library ${p.libraryCount}`);
    for (const k of ['battlefield', 'hand', 'graveyard', 'exile', 'command'] as const) lines.push(`  ${k}: ${cards(z[k])}`);
  }
  lines.push('', `Stack (bottom to top): ${pub.stack.map((s) => `${s.name}: ${s.text}`).join(' | ') || '-'}`);
  const w = game.pending();
  lines.push(`Waiting for: ${w ? `${name(r, w.player)} ${JSON.stringify(w.decision).slice(0, 1500)}` : 'nobody'}`);
  return lines.join('\n');
}
const name = (r: CardReport, id: string) => r.seats.find((s) => s.id === id)?.name ?? id;

function logTail(game: Game, r: CardReport, n: number): string {
  // refs read "[[o12]]" / "[[p:id]]": show names instead, and keep the object id so it can be found on the table
  return game.log(r.reporter).slice(-n).map((e) => `  T${e.turn} ${e.text.replace(/\[\[p:([^\]]+)\]\]/g, (_, id: string) => name(r, id)).replace(/\[\[([^\]]+)\]\]/g, (_, id: string) => `${e.refs?.[id]?.name ?? '?'} [${id}]`)}`).join('\n');
}

export const headline = (r: CardReport) => `${new Date(r.at).toISOString().slice(0, 16)} | ${r.card?.name ?? '(no card)'}${r.seen ? ` | turn ${r.seen.turn}, ${r.seen.step}` : ''}${r.live?.abortReason ? ' | GAME CRASHED' : ''}${r.note ? ` | "${r.note.replace(/\s+/g, ' ')}"` : ''}`;

async function main(argv: string[]): Promise<void> {
  const flags = new Map<string, string>();
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--end') flags.set('end', '1');
    else if (a.startsWith('--')) flags.set(a.slice(2), argv[++i] ?? '');
    else rest.push(a);
  }
  // npm runs this in apps/server: relative paths are meant from where the person typed the command
  const at = (p: string) => path.resolve(process.env.INIT_CWD ?? process.cwd(), p);
  const need = (k: string) => { const v = flags.get(k); if (!v) throw new Error(`--${k} is needed`); return v; };
  const files = (dir: string) => fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^report-\d+\.json$/.test(f)).sort() : [];
  const load = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8')) as CardReport;
  switch (rest[0]) {
    case 'pull': {
      const dir = at(need('dir'));
      fs.mkdirSync(dir, { recursive: true });
      const last = Math.max(0, ...files(dir).map((f) => Number(f.match(/\d+/)![0])));
      const got = await fetchReports(need('url'), fs.readFileSync(at(need('key')), 'utf8'), last);
      for (const g of got) {
        const f = path.join(dir, `report-${String(g.number).padStart(5, '0')}.json`);
        fs.writeFileSync(f, JSON.stringify(g.report));
        console.log(`${f}\n  ${headline(g.report)}`);
      }
      console.log(`${got.length} new report${got.length === 1 ? '' : 's'}`);
      return;
    }
    case 'list': {
      const dir = at(need('dir'));
      for (const f of files(dir)) console.log(`${f}  ${headline(load(path.join(dir, f)))}`);
      return;
    }
    case 'show': {
      if (!rest[1]) throw new Error('show needs a report file');
      const r = load(at(rest[1]));
      const cfg = loadConfig();
      const store = await CardStore.load(cfg.dataDir, silentLogger);
      const adapter = await loadEngine(cfg, store, silentLogger);
      const p = replayReport(adapter, r, flags.has('end'));
      console.log(headline(r));
      console.log(`Card: ${JSON.stringify(r.card)}\nGame ${r.game.id}: ${r.game.format}${r.game.config.variant ? `, ${r.game.config.variant.kind}` : ''}, built from ${r.build || 'an unknown commit'}`);
      if (r.live?.abortReason) console.log(`The game was aborted: ${r.live.abortReason}`);
      if (p.error) console.log(`REPLAY STOPPED at input ${p.applied + 1} of ${p.total}: ${p.error}\n${r.live?.abortReason ? 'This may be the reported crash itself.' : `The engine has probably changed since. Check out ${r.build || 'the reported version'} to replay it exactly.`}`);
      else console.log(p.matches === false ? `Replayed all ${p.total} inputs, but the table differs from the saved one: the engine has changed since (${r.build || 'unknown commit'}).` : `Replay is faithful${p.matches === null ? ' as far as can be checked (no saved table)' : ''}: showing input ${p.applied} of ${p.total}${p.applied < p.total ? ' (what the reporter saw; add --end for the last input)' : ''}.`);
      for (const u of r.live?.undone ?? []) console.log(`Undone earlier at input ${u.at}: ${JSON.stringify(u.inputs).slice(0, 2000)}`);
      console.log(`\n${table(p.game, r)}\n\nRecent plays:\n${logTail(p.game, r, 40)}`);
      return;
    }
    default:
      throw new Error('Use: pull --url <site> --key <private.pem> --dir <folder> | list --dir <folder> | show <report.json> [--end]');
  }
}

if (/reports\.(ts|js)$/.test(process.argv[1] ?? '')) main(process.argv.slice(2)).catch((e) => { console.error(errMsg(e), e instanceof Error && e.cause ? `(${errMsg(e.cause)})` : ''); process.exit(1); });
