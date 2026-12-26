// Nightly test games: bots play random Commander decks and everything that breaks goes on a de-duplicated fix list.
//
//   npm run nightly -- --minutes 9 --dir /path/to/list      play for 9 minutes and update the list in that folder
//   npm run nightly -- --dir /path/to/list --repro N12      play the saved example of entry N12 and print what went wrong
//
// Runs can be repeated: state.json in the folder carries the list, the per-card counts and the examples from run to run.
// Needs the card data (npm run fetch:forge && npm run build:cards) and nothing else. See README.md next to this file.
import { fork, execFileSync, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDbSync, loadPrecons } from '../shared.js';
import { discoverySpec, focusSpec, makePool } from './decks.js';
import { playGame, type GameReport, type Problem } from './play.js';
import { absorb, emptyState, keyOf, parseIgnore, renderList, retestJobs, settle, type Finding, type Job, type State } from './store.js';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (n: string): string | undefined => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };
const DIR = arg('dir') ?? process.env.NIGHTLY_DIR ?? join(here, '../../../../../data/generated/nightly');
const MINUTES = parseFloat(arg('minutes') ?? '9');
const WORKERS = parseInt(arg('workers') ?? String(Math.max(1, availableParallelism())), 10);
/** no sign of life for this long: the engine is frozen inside one step */
const HANG_MS = parseInt(arg('hang') ?? '60', 10) * 1000;
const stateFile = join(DIR, 'state.json');
const readState = (): State => (existsSync(stateFile) ? (JSON.parse(readFileSync(stateFile, 'utf8')) as State) : emptyState());

const db = loadDbSync();
const repro = arg('repro');
if (repro) {
  const f = Object.values(readState().findings).find((x) => x.id === repro);
  if (!f) { console.error(`no entry ${repro} in ${stateFile}`); process.exit(2); }
  console.log(`${f.id} ${f.kind}: ${f.sig}\n  ${f.detail}\n  around turn ${f.turn}; playing the saved game${f.kind === 'hang' ? ' (this one froze: expect it to stop responding, Ctrl+C to leave)' : ''} ...`);
  let last = '';
  const r = playGame(db, f.spec, { beat: (w) => { if (process.argv.includes('--trace') && w !== last) console.log('   ' + w); last = w; } });
  for (const p of r.problems) console.log(`  [${p.kind}] ${p.sig}${p.card ? ` (${p.card})` : ''}, turn ${p.turn}\n     ${p.detail}`);
  for (const [k, c] of Object.entries(r.checks)) if (c.bad) console.log(`  [wrong] ${k}: ${c.detail}`);
  for (const [k, e] of Object.entries(r.effects)) if (e.nothing && !e.did) console.log(`  [nothing] ${k}: ${e.text}`);
  process.exit(0);
}

const commit = process.env.NIGHTLY_COMMIT ?? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: here, encoding: 'utf8' }).trim();
const now = { date: new Date().toISOString().slice(0, 10), commit };
mkdirSync(DIR, { recursive: true });
const st = readState();
const ignoreFile = join(DIR, 'ignore.txt');
if (!existsSync(ignoreFile)) writeFileSync(ignoreFile, '# Entries that are not bugs, one per line: N12 reason\n');
const ignore = parseIgnore(readFileSync(ignoreFile, 'utf8'));
const pool = makePool(db, loadPrecons());
const totalCards = [...db.byId.values()].filter((c) => c.legal.commander === 'legal').length;
const focus = (card: string, seed: string) => focusSpec(pool, card, seed);

const started = Date.now();
const deadline = started + MINUTES * 60_000;
const runId = `${now.date}-${started.toString(36)}`;
const cardsBefore = Object.keys(st.seen).length;
let games = 0, found = 0, fixed = 0, serial = 0;
/** new problems are confirmed at once; the backlog of older entries shares the time with new games */
const urgent: Job[] = [], backlog: Job[] = [];
const waiting = new Map<string, { left: number; runs: number }>();
const enqueue = (f: Finding, queue: Job[]) => {
  const k = keyOf(f);
  if (waiting.has(k) || ignore.has(f.id)) return;
  f.clean = 0;
  const jobs = retestJobs(f, focus, commit);
  if (!jobs.length) return;
  waiting.set(k, { left: jobs.length, runs: jobs.length });
  queue.push(...jobs);
};
// first: is what was open still broken on this code?
for (const f of Object.values(st.findings)) if (f.status === 'open' && f.tested !== commit) enqueue(f, backlog);
console.log(`nightly: ${MINUTES} min, ${WORKERS} workers, commit ${commit.slice(0, 7)}, ${backlog.length} re-tests queued, ${cardsBefore} of ${totalCards} cards played before`);

function finish(job: Job, r: GameReport): void {
  games++;
  const { fresh } = absorb(st, job, r, now);
  for (const f of fresh) { found++; console.log(`  new ${f.id} ${f.kind}: ${f.sig}`.slice(0, 220)); enqueue(f, urgent); }
  if (!job.finding) return;
  const w = waiting.get(job.finding);
  if (!w || --w.left > 0) return;
  waiting.delete(job.finding);
  const f = st.findings[job.finding];
  if (!f) return; // withdrawn: later games showed it works
  if (settle(st, f, now, w.runs)) { fixed++; console.log(`  fixed ${f.id} ${f.kind}: ${f.sig}`.slice(0, 220)); }
}

const tmp = mkdtempSync(join(tmpdir(), 'nightly-'));
let live = 0;
function startWorker(slot: number): void {
  live++;
  const status = join(tmp, `w${slot}.txt`);
  writeFileSync(status, '');
  const child: ChildProcess = fork(join(here, 'worker.ts'), [status], { execArgv: [...process.execArgv, '--max-old-space-size=3000'], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  let err = '';
  child.stderr!.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-3000); });
  let job: Job | null = null, last = '', lastChange = Date.now(), jobStart = 0, frozen = false;
  const doing = () => { try { return readFileSync(status, 'utf8').split('\n')[0].trim(); } catch { return ''; } };
  const next = () => {
    const late = Date.now() >= deadline;
    if (late) { child.kill(); return; }
    job = urgent.shift() ?? (serial % 2 === 0 || !backlog.length ? undefined : backlog.shift()) ?? { purpose: 'discover', spec: discoverySpec(pool, st.seen, `${runId}-${serial}`) };
    serial++;
    last = ''; lastChange = jobStart = Date.now();
    child.send({ spec: job.spec });
  };
  const watch = setInterval(() => {
    if (!job) return;
    const d = doing();
    if (d !== last) { last = d; lastChange = Date.now(); }
    // a replay is one long step with no sign of life: a long game needs minutes
    if (Date.now() - lastChange > (d.includes('replaying the recorded') ? HANG_MS * 10 : HANG_MS)) { frozen = true; child.kill('SIGKILL'); }
    // the run is over: a game that is merely slow is dropped without a finding
    else if (Date.now() > deadline + 25_000) child.kill('SIGKILL');
  }, 1000);
  child.on('message', (m: { ready?: true; report?: GameReport }) => {
    if (m.report && job) { const j = job; job = null; finish(j, m.report); }
    next();
  });
  child.on('exit', (_code, signal) => {
    clearInterval(watch);
    live--;
    const outOfMemory = /heap out of memory/i.test(err);
    if (job && (frozen || outOfMemory || signal === null)) {
      const what = doing().replace(/^\d+ /, '');
      const m = /^turn (\d+): (.*)$/.exec(what);
      const step = m?.[2] ?? what;
      const card = /^resolving (.+?)(?: \(|$)/.exec(step)?.[1] ?? /^(?:cast|playLand|activate|special) (.+)$/.exec(step)?.[1] ?? /^\w+ for ([^:]+):/.exec(step)?.[1] ?? '';
      const p: Problem = { kind: frozen ? 'hang' : 'crash', sig: `${frozen ? 'freezes' : outOfMemory ? 'runs out of memory' : 'the process died'} while ${card ? step.split(' ')[0] + ' ' + card : step.replace(/\d+/g, 'N').slice(0, 80)}`, card, detail: `${step}${frozen ? ` (no progress for ${HANG_MS / 1000}s)` : ''}${!frozen && !outOfMemory ? ' ' + err.slice(-300) : ''}`, turn: m ? +m[1] : 0 };
      finish(job, { problems: [p], played: [], checks: {}, effects: {}, turns: p.turn, decisions: 0, ended: 'broken', ms: Date.now() - jobStart });
    }
    if (Date.now() < deadline) startWorker(slot);
    else if (live === 0) done();
  });
}

function save(): void {
  // written locally first: the folder can be a network mount, and a half-written state would lose the history
  const put = (name: string, text: string) => { const f = join(tmp, name); writeFileSync(f, text); copyFileSync(f, join(DIR, name)); };
  put('state.json', JSON.stringify(st));
  put('fix-list.md', renderList(st, now, ignore, totalCards));
}
function done(): void {
  const minutes = Math.round((Date.now() - started) / 6000) / 10;
  const n = st.nights[st.nights.length - 1];
  const cards = Object.keys(st.seen).length;
  if (n && n.date === now.date && n.commit === commit) { n.games += games; n.minutes = Math.round((n.minutes + minutes) * 10) / 10; n.found += found; n.fixed += fixed; n.cards = cards; } else st.nights.push({ date: now.date, commit, games, minutes, found, fixed, cards });
  save();
  const open = Object.values(st.findings).filter((f) => f.status === 'open' && !ignore.has(f.id));
  const by: Record<string, number> = {};
  for (const f of open) by[f.kind] = (by[f.kind] ?? 0) + 1;
  console.log(`done: ${games} games in ${minutes} min, ${found} new, ${fixed} fixed, ${open.length} open ${JSON.stringify(by)}, ${cards - cardsBefore} cards played for the first time (${cards} of ${totalCards}); ${urgent.length + backlog.length} re-tests left for the next run`);
  console.log(`list: ${join(DIR, 'fix-list.md')}`);
}
process.on('SIGINT', () => { save(); process.exit(130); });
for (let i = 0; i < WORKERS; i++) startWorker(i);
