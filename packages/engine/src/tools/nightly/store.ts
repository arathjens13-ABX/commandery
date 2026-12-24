// The nightly findings list: merges problems from many games into one entry per root cause, decides when an entry is
// confirmed or fixed, and writes the list people read (fix-list.md).
import type { GameSpec } from './decks.js';
import type { GameReport, Kind, Problem } from './play.js';

export interface Finding {
  id: string; kind: Kind; sig: string;
  /** cards it was seen with -> number of games */
  cards: Record<string, number>;
  games: number; detail: string; spec: GameSpec; turn: number;
  firstSeen: string; lastSeen: string; commit: string;
  /** came back in a repeat of the same game / in a game built around the card */
  repeats?: boolean; focusHits: number; focusRuns: number;
  /** last commit it was re-tested on, and how that went since it was last seen */
  tested?: string; clean: number; cleanNights: string[];
  status: 'open' | 'fixed'; fixedOn?: string; fixedCommit?: string; reopened?: number;
}
export interface Tally { ok: number; bad: number; games: number; detail?: string }
export interface State {
  version: 1; nextId: number;
  /** games in which each card was played, over all nights */
  seen: Record<string, number>;
  /** "kind|card|what" -> how often the result was right / wrong, on the current commit's code or earlier */
  tallies: Record<string, Tally>;
  findings: Record<string, Finding>;
  nights: { date: string; commit: string; games: number; minutes: number; found: number; fixed: number; cards: number }[];
}
export const emptyState = (): State => ({ version: 1, nextId: 1, seen: {}, tallies: {}, findings: {}, nights: [] });

export interface Job { purpose: 'discover' | 'repeat' | 'focus'; spec: GameSpec; finding?: string }
export interface Now { date: string; commit: string }

const FOCUS_RUNS = 3;
/** entries that could not be reproduced at will count as gone after this many nights without them */
const QUIET_NIGHTS = 5;

export const keyOf = (p: { kind: Kind; sig: string }): string => `${p.kind}|${p.sig}`;

/** wrong / nothing: a card is reported once it has been wrong in 2 (nothing: 6) games, and in most of the games it was tested in. */
export function suspicious(kind: 'wrong' | 'nothing', t: Tally): boolean {
  return kind === 'wrong' ? t.bad >= 2 && t.bad >= 0.6 * t.games : t.bad >= 6 && t.ok === 0;
}

export function absorb(st: State, job: Job, r: GameReport, now: Now): { fresh: Finding[] } {
  const fresh: Finding[] = [];
  for (const c of r.played) st.seen[c] = (st.seen[c] ?? 0) + 1;
  const hit = new Set<string>();
  const record = (p: Problem) => {
    const k = keyOf(p);
    let f = st.findings[k];
    if (!f) {
      f = st.findings[k] = { id: `N${st.nextId++}`, kind: p.kind, sig: p.sig, cards: {}, games: 0, detail: p.detail, spec: job.spec, turn: p.turn, firstSeen: now.date, lastSeen: now.date, commit: now.commit, focusHits: 0, focusRuns: 0, clean: 0, cleanNights: [], status: 'open' };
      fresh.push(f);
    } else if (f.status === 'fixed') {
      Object.assign(f, { status: 'open', reopened: (f.reopened ?? 0) + 1, detail: p.detail, spec: job.spec, turn: p.turn, fixedOn: undefined, fixedCommit: undefined, tested: undefined, repeats: undefined, focusHits: 0, focusRuns: 0 });
      fresh.push(f);
    } else if (f.commit !== now.commit && job.purpose !== 'focus') {
      // keep an example that still happens on today's code
      Object.assign(f, { spec: job.spec, detail: p.detail, turn: p.turn });
    }
    if (p.card && !hit.has(`${k}@${p.card}`)) { f.cards[p.card] = (f.cards[p.card] ?? 0) + 1; hit.add(`${k}@${p.card}`); }
    if (!hit.has(k)) { f.games++; hit.add(k); }
    f.lastSeen = now.date; f.commit = now.commit; f.clean = 0; f.cleanNights = [];
  };
  for (const p of r.problems) record(p);
  // results that don't match the card text, and abilities that did nothing: counted per card, one vote per game
  const vote = (kind: 'wrong' | 'nothing', key: string, ok: boolean, detail: string | undefined) => {
    const t = (st.tallies[`${kind}|${key}`] ??= { ok: 0, bad: 0, games: 0 });
    t.games++;
    if (ok) t.ok++; else { t.bad++; t.detail = detail; }
    const sig = kind === 'wrong' ? key.replace('|', ': ') : `${key.replace('|', ' [')}]`;
    const known = st.findings[keyOf({ kind, sig })];
    // more games have shown that it usually works: something else on the table caused the odd results
    if (known?.status === 'open' && !suspicious(kind, t)) { delete st.findings[keyOf(known)]; return; }
    if (ok || !suspicious(kind, t)) return;
    const card = key.slice(0, key.indexOf('|'));
    record({ kind, sig, card, detail: detail ?? '', turn: r.turns });
  };
  for (const [k, c] of Object.entries(r.checks)) vote('wrong', k, c.bad <= c.ok, c.detail);
  for (const [k, e] of Object.entries(r.effects)) vote('nothing', k, e.did > 0, e.text);
  // re-tests
  const f = job.finding ? st.findings[job.finding] : undefined;
  if (f) {
    const again = hit.has(keyOf(f));
    if (job.purpose === 'repeat') { if (again) f.repeats = true; else { f.repeats ??= false; f.clean++; } }
    if (job.purpose === 'focus' && job.spec.focus && r.played.includes(job.spec.focus)) { f.focusRuns++; if (again) f.focusHits++; else f.clean++; }
  }
  return { fresh };
}

/** Games that show whether a finding is still there on this commit: the same game again, then games built around its card. */
export function retestJobs(f: Finding, focus: (card: string, seed: string) => GameSpec | null, commit: string): Job[] {
  // too uncertain to spend games on: one game in which it works withdraws the entry
  if (f.kind === 'nothing') return [];
  const k = keyOf(f);
  const jobs: Job[] = f.kind === 'wrong' ? [] : [{ purpose: 'repeat', spec: f.spec, finding: k }];
  const card = Object.entries(f.cards).sort((a, b) => b[1] - a[1])[0]?.[0];
  if (card) for (let i = 0; i < FOCUS_RUNS; i++) { const spec = focus(card, `${f.id}-${commit.slice(0, 8)}-${i}`); if (spec) jobs.push({ purpose: 'focus', spec, finding: k }); }
  return jobs;
}

/** After all re-tests of `f` on this commit are in. Returns true when the entry is now considered fixed. */
export function settle(st: State, f: Finding, now: Now, runs: number): boolean {
  f.tested = now.commit;
  if (f.status !== 'open' || f.commit === now.commit) return false;
  if (!f.cleanNights.includes(now.date) && f.clean > 0) f.cleanNights.push(now.date);
  const atWill = f.repeats === true || f.focusHits > 0;
  // came back when built around the card before, and now the saved game and at least two such games are clean
  const gone = (atWill && f.focusHits > 0 && f.clean >= Math.min(runs, 3)) || f.cleanNights.length >= QUIET_NIGHTS;
  if (!gone) return false;
  close(st, f, now);
  return true;
}
function close(st: State, f: Finding, now: Now): void {
  Object.assign(f, { status: 'fixed', fixedOn: now.date, fixedCommit: now.commit });
  // old votes were cast on the broken code
  for (const c of Object.keys(f.cards)) for (const k of Object.keys(st.tallies)) if (k.startsWith(`${f.kind}|${c}|`)) delete st.tallies[k];
}

/** Clean in every re-test on the newest code, but not (yet) proven fixed. */
const quiet = (f: Finding): boolean => f.clean > 0 && f.cleanNights.length > 0;

const GROUPS: [string, Kind[], string][] = [
  ['Crashes and frozen games', ['crash', 'hang', 'loop', 'stuck'], 'The game stops with an error, freezes, or nobody can go on.'],
  ['Rules and state problems', ['rules', 'replay', 'undo'], 'The table is in a state the rules do not allow, or undo / replay does not restore it.'],
  ['Handed to the player', ['manual'], 'Cards marked fully automated that still ask the player to resolve something by hand.'],
  ['Result does not match the card', ['wrong'], 'The outcome differs from the printed text in most games.'],
  ['Possibly does nothing', ['nothing'], 'An ability that has never done anything in any test game. Some are right (no legal object); check the card first.'],
];

export function parseIgnore(text: string): Set<string> {
  return new Set(text.split('\n').map((l) => /^\s*(N\d+)\b/.exec(l)?.[1]).filter((x): x is string => !!x));
}

export function renderList(st: State, now: Now, ignore: Set<string>, totalCards: number): string {
  const all = Object.values(st.findings).filter((f) => !ignore.has(f.id));
  const open = all.filter((f) => f.status === 'open');
  const L: string[] = ['# Nightly test games: fix list', ''];
  const tested = Object.keys(st.seen).length;
  const night = st.nights[st.nights.length - 1];
  L.push(`Last run ${now.date} on commit ${now.commit.slice(0, 7)}${night ? `: ${night.games} games` : ''}. ${open.filter((f) => !quiet(f)).length} open, ${open.filter(quiet).length} probably fixed, ${all.length - open.length} fixed. ${tested} of ${totalCards} Commander cards have been played at least once.`, '');
  L.push('Rebuilt after every run, so do not edit it. Entries are re-tested when the code changes and close themselves. To drop an entry that is not a bug, add its id and a reason to `ignore.txt` in this folder.', '');
  L.push('Replay an entry, from `packages/engine`: `npm run nightly -- --repro N12`', '');
  for (const [title, kinds, what] of GROUPS) {
    const fs = open.filter((f) => kinds.includes(f.kind) && !quiet(f)).sort((a, b) => +(b.repeats === true || b.focusHits > 0) - +(a.repeats === true || a.focusHits > 0) || Object.keys(b.cards).length - Object.keys(a.cards).length || b.games - a.games);
    if (!fs.length) continue;
    L.push(`## ${title} (${fs.length})`, '', what, '');
    if (kinds[0] === 'nothing') { for (const f of fs) L.push(`- ${f.id} ${f.sig}: ${f.detail.replace(/\s+/g, ' ').slice(0, 160)}`); L.push(''); continue; }
    for (const f of fs) {
      const cards = Object.entries(f.cards).sort((a, b) => b[1] - a[1]).map(([n]) => n);
      const sure = f.repeats || f.focusHits > 0 ? 'comes back every time it was retried' : f.focusRuns || f.repeats === false ? 'did not come back when retried' : 'not retried yet';
      const back = f.focusHits > 0 && !f.repeats ? `came back in ${f.focusHits} of ${f.focusRuns} games built around the card` : sure;
      L.push(`- **${f.id}** ${f.sig}${f.firstSeen === now.date ? ' _(new)_' : ''}${f.reopened ? ' _(came back after being fixed)_' : ''}`);
      if (cards.length && !(cards.length === 1 && f.sig.includes(cards[0]))) L.push(`  - Cards (${cards.length}): ${cards.slice(0, 15).join(', ')}${cards.length > 15 ? ', ...' : ''}`);
      L.push(`  - Seen in ${f.games} game${f.games === 1 ? '' : 's'}, ${back}. First seen ${f.firstSeen}, last ${f.lastSeen}.`);
      L.push(`  - ${f.detail.replace(/\n/g, ' / ').slice(0, 420)}`);
    }
    L.push('');
  }
  const maybe = open.filter(quiet);
  if (maybe.length) { L.push(`## Probably fixed (${maybe.length})`, '', `Not seen in any re-test since the code changed, but it was hard to trigger before too. Closes after ${QUIET_NIGHTS} clean nights.`, ''); for (const f of maybe) L.push(`- ${f.id} ${f.sig} (${Object.keys(f.cards).slice(0, 3).join(', ') || 'no card named'}; clean on ${f.cleanNights.length} night${f.cleanNights.length === 1 ? '' : 's'})`); L.push(''); }
  const fixed = all.filter((f) => f.status === 'fixed').sort((a, b) => (b.fixedOn ?? '').localeCompare(a.fixedOn ?? '')).slice(0, 40);
  if (fixed.length) { L.push('## Recently fixed', ''); for (const f of fixed) L.push(`- ${f.id} ${f.sig} (${f.fixedOn}, ${f.fixedCommit?.slice(0, 7)})`); L.push(''); }
  return L.join('\n');
}
