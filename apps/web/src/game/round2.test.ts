import { describe, expect, it, vi } from 'vitest';
import type { CardView, GameView, LogEntry } from '@commandery/shared';
import { advanceMark, buildRecap, diffViews, initMark, maxSeq } from './recap';
import { attackedBy, attackedByText, buildCombatLines, seatFlows } from './combat';
import { ViewPacer, bypassesPacing, MAX_QUEUED } from '../net/pacing';
import { opAllowed, RATED_OK_OPS } from './manualRules';

const L = (seq: number, text: string, extra: Partial<LogEntry> = {}): LogEntry => ({ seq, turn: 3, text, kind: 'game', ...extra });
const name = (id: string) => ({ me: 'Me', b1: 'Bot 1', b2: 'Bot 2' } as Record<string, string>)[id] ?? id;

describe('recap builder', () => {
  const log: LogEntry[] = [
    L(1, 'Turn 3: Bot 1'),
    L(2, '[[p:b1]] casts [[o1]].', { refs: { o1: { name: 'Sol Ring' } }, player: 'b1' }),
    L(3, 'Auto: passed priority'),
    L(4, '[[o1]] resolves.', { refs: { o1: { name: 'Sol Ring' } } }),
    L(5, '[[p:b1]] attacks [[p:b2]] with [[o2]].', { refs: { o2: { name: 'Goblin' } }, player: 'b1' }),
    L(6, 'Combat damage: [[o2]] deals 3 to [[p:b2]]. Life: Bot 2 40 -> 37.', { refs: { o2: { name: 'Goblin' } } }),
    L(7, '[[p:b2]] says hi', { kind: 'chat' }),
    L(8, '[[o2]] dies.', { refs: { o2: { name: 'Goblin' } } }),
    L(9, '[[o2]] dies.', { refs: { o2: { name: 'Goblin' } } }),
    L(10, 'Secret tutor', { kind: 'private' }),
  ];
  it('keeps meaningful events, drops chat / private / auto noise and collapses repeats', () => {
    const r = buildRecap(log, 0, name, 'me');
    expect(r.map((x) => x.kind)).toEqual(['turn', 'cast', 'resolve', 'attack', 'damage', 'death']);
    expect(r[1]!.text).toBe('Bot 1 casts Sol Ring.');
    expect(r[4]!.text).toContain('Life: Bot 2 40 -> 37');
    expect(r[5]!.count).toBe(2);
  });
  it('only returns entries after the base seq and caps the length', () => {
    expect(buildRecap(log, 5, name, 'me').map((x) => x.seq)).toEqual([6, 8]);
    expect(buildRecap(log, 0, name, 'me', 2)).toHaveLength(2);
  });
  it('flags lines about me', () => {
    const r = buildRecap([L(1, '[[p:me]] casts [[o1]].', { refs: { o1: { name: 'X' } } })], 0, name, 'me');
    expect(r[0]!.mine).toBe(true);
  });
  it('window: a new decision of mine closes the previous window, waiting keeps it', () => {
    let m = initMark(10);
    expect(m).toEqual({ shownBase: 10, latest: 10, lastId: null });
    m = advanceMark(m, 1, 12); // first decision: window starts at the initial mark
    expect(m).toEqual({ shownBase: 10, latest: 12, lastId: 1 });
    expect(advanceMark(m, 1, 13)).toBe(m); // same decision: unchanged
    const waiting = advanceMark(m, null, 20); // opponents act: window now starts at my last decision
    expect(waiting.shownBase).toBe(12);
    const next = advanceMark(waiting, 2, 30);
    expect(next).toEqual({ shownBase: 12, latest: 30, lastId: 2 });
    expect(maxSeq(log)).toBe(10);
  });
});

function obj(id: string, controller: string, extra: Partial<CardView> = {}): CardView {
  return { id, name: id, owner: controller, controller, zone: 'battlefield', faceIndex: 0, faceDown: false, tapped: false, summoningSick: false, isToken: false, isCommander: false, damage: 0, counters: {}, keywords: [], attachments: [], types: ['creature'], power: 2, toughness: 2, ...extra };
}
function view(objects: CardView[], over: Partial<GameView> = {}): GameView {
  return {
    gameId: 'g', format: 'commander', you: 'me', status: 'playing', turn: 3, activePlayer: 'b1', step: 'declareAttackers', priorityPlayer: null,
    players: ['me', 'b1', 'b2'].map((id, i) => ({ id, name: name(id), seat: i, life: 40, poison: 0, commanderDamageTaken: {}, counters: {}, handCount: 7, libraryCount: 80, manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }, commanders: [], landsPlayedThisTurn: 0, status: 'playing' as const })),
    objects: Object.fromEntries(objects.map((o) => [o.id, o])), zones: {}, stack: [], combat: null, revealed: [], pending: null, log: [], version: 1, ...over,
  } as GameView;
}

describe('view diff', () => {
  it('reports new / changed permanents and life deltas, ignores land taps', () => {
    const a = view([obj('o1', 'b1'), obj('l1', 'b1', { types: ['land'] })]);
    const b = view([obj('o1', 'b1', { power: 4 }), obj('o2', 'b1'), obj('l1', 'b1', { types: ['land'], tapped: true })]);
    b.players[0]!.life = 37;
    const d = diffViews(a, b);
    expect(d.changed.sort()).toEqual(['o1', 'o2']);
    expect(d.life).toEqual({ me: -3 });
    expect(diffViews(null, b).changed).toEqual([]);
  });
});

describe('combat model', () => {
  const v = view(
    [obj('a1', 'b1'), obj('a2', 'b1'), obj('a3', 'b2'), obj('pw', 'me', { types: ['planeswalker'], name: 'Teferi' })],
    {
      combat: {
        attackers: [
          { id: 'a1', target: { kind: 'player', id: 'b2' }, blockedBy: [] },
          { id: 'a2', target: { kind: 'object', id: 'pw' }, blockedBy: ['x'] },
          { id: 'a3', target: { kind: 'player', id: 'me' }, blockedBy: [] },
        ],
      },
    },
  );
  it('maps every attack including opponent vs opponent and planeswalker targets', () => {
    const lines = buildCombatLines(v);
    expect(lines.map((l) => [l.from, l.to])).toEqual([['b1', 'b2'], ['b1', 'me'], ['b2', 'me']]);
    expect(lines[1]!.targetLabel).toBe('Teferi (Me)');
  });
  it('aggregates per seat pair and per defender', () => {
    const lines = buildCombatLines(v);
    const flows = seatFlows(lines);
    expect(flows).toHaveLength(3);
    expect(flows.find((f) => f.from === 'b1' && f.to === 'me')!.blocked).toBe(1);
    const ab = attackedBy(lines);
    expect(ab.me!.count).toBe(2);
    expect(attackedByText(ab.me!, name)).toBe('Attacked by 2 (Bot 1, Bot 2)');
    expect(ab.b2!.count).toBe(1);
  });
  it('falls back to object attack flags when combat is null', () => {
    const f = view([obj('a1', 'b1', { attacking: { kind: 'player', id: 'b2' } })]);
    expect(buildCombatLines(f).map((l) => l.to)).toEqual(['b2']);
    expect(buildCombatLines(view([]))).toEqual([]);
  });
});

describe('view pacing queue', () => {
  const mk = (version: number, mine = false): GameView =>
    view([], { version, pending: mine ? ({ player: 'me', mine: true, decision: { id: version, kind: 'priority', actions: [], manualAllowed: true } } as never) : ({ player: 'b1', mine: false, kind: 'priority', prompt: 'x' } as never) });
  function setup(delay = 500) {
    let t = 1000;
    const applied: number[] = [];
    const timers: { at: number; fn: () => void }[] = [];
    const p = new ViewPacer({
      apply: (_g, v) => applied.push(v.version),
      delayMs: () => delay,
      now: () => t,
      setTimer: (fn, ms) => { const h = { at: t + ms, fn }; timers.push(h); return h; },
      clearTimer: (h) => { const i = timers.indexOf(h as never); if (i >= 0) timers.splice(i, 1); },
    });
    const advance = (ms: number) => {
      t += ms;
      for (const h of [...timers].filter((x) => x.at <= t)) { timers.splice(timers.indexOf(h), 1); h.fn(); }
    };
    return { p, applied, advance };
  }
  it('applies the first view at once and spaces opponent views, never dropping any', () => {
    const { p, applied, advance } = setup();
    p.push('g', mk(1), null);
    p.push('g', mk(2), null);
    p.push('g', mk(3), null);
    expect(applied).toEqual([1]);
    advance(500);
    expect(applied).toEqual([1, 2]);
    advance(500);
    expect(applied).toEqual([1, 2, 3]);
    expect(p.pending('g')).toBe(0);
  });
  it('a decision for me flushes everything in order', () => {
    const { p, applied } = setup();
    p.push('g', mk(1), null);
    p.push('g', mk(2), null);
    p.push('g', mk(3), null);
    p.push('g', mk(4, true), null);
    expect(applied).toEqual([1, 2, 3, 4]);
    expect(bypassesPacing(mk(4, true))).toBe(true);
  });
  it('is off at 0 and flushes when the queue grows too long', () => {
    const off = setup(0);
    off.p.push('g', mk(1), null);
    off.p.push('g', mk(2), null);
    expect(off.applied).toEqual([1, 2]);
    const on = setup();
    for (let i = 1; i <= MAX_QUEUED + 3; i++) on.p.push('g', mk(i), null);
    expect(on.applied.length).toBeGreaterThan(MAX_QUEUED);
    on.p.flush();
    expect(on.applied).toEqual(Array.from({ length: MAX_QUEUED + 3 }, (_, i) => i + 1));
  });
  it('forget drops pending timers', () => {
    const { p, applied, advance } = setup();
    p.push('g', mk(1), null);
    p.push('g', mk(2), null);
    p.forget('g');
    advance(2000);
    expect(applied).toEqual([1]);
    void vi;
  });
});

describe('rated table tool rules', () => {
  it('allows only note / reveal / tap / attach / transform / turnFaceUp in rated games, everything while resolving manually', () => {
    for (const op of RATED_OK_OPS) expect(opAllowed({ manualAllowed: true, rated: true, resolving: false }, op).ok).toBe(true);
    const r = opAllowed({ manualAllowed: true, rated: true, resolving: false }, 'untapAll');
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/rated/i);
    expect(opAllowed({ manualAllowed: true, rated: true, resolving: true }, 'untapAll').ok).toBe(true);
    expect(opAllowed({ manualAllowed: true, rated: false, resolving: false }, 'untapAll').ok).toBe(true);
    expect(opAllowed({ manualAllowed: false, rated: false, resolving: false }, 'tap').ok).toBe(false);
  });
});
