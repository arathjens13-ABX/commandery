import { describe, it, expect } from 'vitest';
import { sentences, plainText, wrongTargets, type Snap } from '../src/tools/nightly/checks.js';
import { absorb, emptyState, keyOf, parseIgnore, renderList, retestJobs, settle, suspicious, type Job } from '../src/tools/nightly/store.js';
import { errorSig, playGame, type GameReport, type Problem } from '../src/tools/nightly/play.js';
import { discoverySpec, focusSpec, makePool, type GameSpec } from '../src/tools/nightly/decks.js';
import { loadDbSync, loadPrecons } from '../src/tools/shared.js';
import type { StackItem } from '../src/state.js';

const spec: GameSpec = { seed: 's', wild: false, decks: [] };
const discover: Job = { purpose: 'discover', spec };
const report = (over: Partial<GameReport> = {}): GameReport => ({ problems: [], played: [], checks: {}, effects: {}, turns: 9, decisions: 1, ended: 'win', ms: 1, ...over });
const crash = (card = 'Opt'): Problem => ({ kind: 'crash', sig: 'boom in fn (x.ts)', card, detail: 'd', turn: 3 });
const day1 = { date: '2026-12-23', commit: 'aaaaaaaa' }, day2 = { date: '2026-12-24', commit: 'bbbbbbbb' };
const focus = (card: string, seed: string): GameSpec => ({ ...spec, seed, focus: card });

describe('nightly: reading card text', () => {
  it('reads plain sentences and skips conditional text', () => {
    expect(sentences('Draw two cards.')).toEqual(['Draw two cards']);
    expect(sentences('When ~ enters, you gain 1 life.')).toEqual(['you gain 1 life']);
    expect(sentences('{T}: ~ deals 1 damage to any target.')).toEqual(['~ deals 1 damage to any target']);
    for (const t of ['If you control a Swamp, draw a card.', 'You may draw a card.', 'Draw X cards.', 'Choose one — • Draw a card.', 'Draw a card for each Elf you control.']) expect(sentences(t)).toEqual([]);
    expect(sentences('Whenever you cast a creature spell this turn, draw a card.', true)).toEqual([]);
  });
  it('drops reminder text and the card name', () => {
    expect(plainText('Ob Nixilis enters tapped. (Really.)', 'Ob Nixilis, the Fallen')).toBe('~ enters tapped.');
  });
  it('flags a target of the wrong type, and only that', () => {
    const snap = (text: string, types: string[]) => ({ text, name: 'C', targets: [{ id: 'o1', kind: 'object', zone: 'battlefield', types, name: 'T' }] }) as unknown as Snap;
    const it0 = {} as StackItem;
    expect(wrongTargets(it0, snap('~ deals 3 damage to any target.', ['land']))).toHaveLength(1);
    expect(wrongTargets(it0, snap('~ deals 3 damage to any target.', ['land', 'creature']))).toHaveLength(0);
    expect(wrongTargets(it0, snap('Destroy target creature.', ['artifact']))).toHaveLength(1);
    expect(wrongTargets(it0, snap('Destroy target creature or land.', ['land']))).toHaveLength(0);
    expect(wrongTargets(it0, snap('Destroy target planeswalker that was activated this turn or tapped creature.', ['creature']))).toHaveLength(0);
    expect(wrongTargets(it0, snap('Destroy target artifact creature or black creature.', ['creature']))).toHaveLength(0);
    expect(wrongTargets(it0, snap('Choose one — • Target opponent discards a card. • Earthbend 2.', ['land']))).toHaveLength(0);
  });
});

describe('nightly: the list', () => {
  it('merges the same problem from several games and cards into one entry', () => {
    const st = emptyState();
    expect(absorb(st, discover, report({ problems: [crash('Opt'), crash('Shock')] }), day1).fresh).toHaveLength(1);
    expect(absorb(st, discover, report({ problems: [crash('Opt')] }), day1).fresh).toHaveLength(0);
    const f = Object.values(st.findings);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ games: 2, cards: { Opt: 2, Shock: 1 }, status: 'open' });
  });
  it('closes an entry when re-tests on new code are clean, and reopens it when it returns', () => {
    const st = emptyState();
    const f = absorb(st, discover, report({ problems: [crash()] }), day1).fresh[0];
    const run = (now: typeof day1, broken: boolean) => {
      const jobs = retestJobs(f, focus, now.commit);
      f.clean = 0;
      for (const j of jobs) absorb(st, j, report({ problems: broken ? [crash()] : [], played: ['Opt'] }), now);
      return settle(st, f, now, jobs.length);
    };
    expect(run(day1, true)).toBe(false);
    expect(f).toMatchObject({ repeats: true, focusHits: 3 });
    expect(run(day2, false)).toBe(true);
    expect(f).toMatchObject({ status: 'fixed', fixedCommit: 'bbbbbbbb' });
    expect(absorb(st, discover, report({ problems: [crash()] }), day2).fresh).toHaveLength(1);
    expect(f).toMatchObject({ status: 'open', reopened: 1 });
  });
  it('never closes an entry on the code it was seen on, nor one that cannot be reproduced after a single clean night', () => {
    const st = emptyState();
    const f = absorb(st, discover, report({ problems: [crash()] }), day1).fresh[0];
    f.clean = 4;
    expect(settle(st, f, day1, 4)).toBe(false);
    f.clean = 4;
    expect(settle(st, f, day2, 4)).toBe(false);
    // clean on the new code: no longer listed among the open ones
    const list = renderList(st, day2, new Set(), 100);
    expect(list).toContain('## Probably fixed (1)');
    expect(list).not.toContain('## Crashes');
    for (const d of ['25', '26', '27', '28']) settle(st, f, { date: `2026-12-${d}`, commit: `c${d}` }, 4);
    expect(f.status).toBe('fixed');
  });
  it('lists a wrong result only when it happens most of the time, and withdraws it otherwise', () => {
    const st = emptyState();
    const game = (ok: boolean) => absorb(st, discover, report({ checks: { 'Opt|draw': { ok: ok ? 1 : 0, bad: ok ? 0 : 1, detail: 'x' } } }), day1);
    game(false);
    expect(Object.keys(st.findings)).toHaveLength(0);
    game(false);
    expect(Object.keys(st.findings)).toEqual([keyOf({ kind: 'wrong', sig: 'Opt: draw' })]);
    game(true); game(true);
    expect(Object.keys(st.findings)).toHaveLength(0);
    expect(suspicious('nothing', { ok: 1, bad: 20, games: 21 })).toBe(false);
  });
  it('hides ignored entries', () => {
    const st = emptyState();
    const f = absorb(st, discover, report({ problems: [crash()] }), day1).fresh[0];
    expect(renderList(st, day1, new Set(), 100)).toContain(f.sig);
    expect(renderList(st, day1, parseIgnore(`# note\n${f.id} by design`), 100)).not.toContain(f.sig);
  });
  it('gives errors a signature without line numbers or object ids', () => {
    const e = new Error('no such object o512');
    e.stack = 'Error: no such object o512\n    at G.mustObj (/r/packages/engine/src/core.ts:71:20)';
    expect(errorSig(e).sig).toBe('no such object oN in G.mustObj (core.ts)');
  });
});

describe('nightly: games', () => {
  it('builds the same game from the same seed, with a bot level per seat and mostly hard bots', () => {
    const pool = makePool(loadDbSync(), loadPrecons());
    expect(discoverySpec(pool, {}, 'x1')).toEqual(discoverySpec(pool, {}, 'x1'));
    const levels = Array.from({ length: 40 }, (_, i) => { const s = discoverySpec(pool, {}, `x${i}`); expect(s.levels).toHaveLength(s.decks.length); return s.levels!; }).flat();
    expect(new Set(levels)).toEqual(new Set(['easy', 'normal', 'hard']));
    expect(levels.filter((l) => l === 'hard').length).toBeGreaterThan(levels.length / 2);
    expect(focusSpec(pool, 'Opt', 'f')!.levels).toHaveLength(2);
  }, 60_000);
  it('plays the same game twice, at every level', () => {
    const db = loadDbSync();
    const base = focusSpec(makePool(db, loadPrecons()), 'Lightning Bolt', 'twice')!;
    for (const l of ['easy', 'normal', 'hard'] as const) {
      const once = () => { const r = playGame(db, { ...base, levels: [l, l] }); return { ...r, ms: 0 }; };
      expect(once()).toEqual(once());
    }
  }, 60_000);
});
