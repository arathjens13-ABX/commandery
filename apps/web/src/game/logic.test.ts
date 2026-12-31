import { describe, expect, it } from 'vitest';
import type { LogEntry, ManaSymbol, TargetRef } from '@commandery/shared';
import { linkify, mergeLog, plainLog } from './log';
import { initArrange, mustPlaceAll, moveCard, shiftCard, validateArrange, arrangeResponse, type ArrangeDecision } from './arrange';
import { distributeResponse, initDistribute, setAmount, type DistributeDecision } from './distribute';
import { toggleBlock, validateBlocks, blocksToResponse, specsSatisfied, toggleRef, pickTarget, producedMana, type BlockerDecision } from './helpers';

const e = (seq: number, text = 't'): LogEntry => ({ seq, turn: 1, text, kind: 'game' });

describe('log', () => {
  it('merges by seq, dedupes and orders', () => {
    const a = mergeLog([], [e(2), e(1)]);
    expect(a.map((x) => x.seq)).toEqual([1, 2]);
    const b = mergeLog(a, [e(2), e(3)]);
    expect(b.map((x) => x.seq)).toEqual([1, 2, 3]);
    expect(mergeLog(b, [e(3)])).toBe(b);
    expect(mergeLog(b, [e(1), e(2), e(3), e(4)], 3).map((x) => x.seq)).toEqual([2, 3, 4]);
  });

  it('linkifies object and player refs', () => {
    const toks = linkify('[[p:alice]] casts [[o12]] targeting [[p:bob]].', { o12: { name: 'Lightning Bolt', cardId: 'lightning-bolt' } });
    expect(toks.map((t) => t.type)).toEqual(['player', 'text', 'obj', 'text', 'player', 'text']);
    const obj = toks[2]!;
    expect(obj.type === 'obj' && obj.ref?.name).toBe('Lightning Bolt');
    expect(plainLog('[[p:a]] plays [[o1]]', { o1: { name: 'Forest' } }, (id) => id.toUpperCase())).toBe('A plays Forest');
  });

  it('does not linkify the escaped literal [[', () => {
    const toks = linkify('he typed [​[o1]] ok');
    expect(toks).toEqual([{ type: 'text', text: 'he typed [​[o1]] ok' }]);
  });
});

const scry: ArrangeDecision = {
  id: 1, player: 'a', prompt: 'Scry 2', kind: 'arrange', cards: ['o1', 'o2'],
  piles: [{ id: 'top', label: 'Top', min: 0, max: 2, ordered: true }, { id: 'bottom', label: 'Bottom', min: 0, max: 2, ordered: true }],
};
const mullBottom: ArrangeDecision = {
  id: 2, player: 'a', prompt: 'Bottom 2', kind: 'arrange', cards: ['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7'],
  piles: [{ id: 'bottom', label: 'Bottom', min: 2, max: 2, ordered: true }],
};

describe('arrange helpers', () => {
  it('starts with everything on the first pile when all must be placed', () => {
    expect(mustPlaceAll(scry)).toBe(true);
    const s = initArrange(scry);
    expect(s.piles.top).toEqual(['o1', 'o2']);
    expect(s.pool).toEqual([]);
    expect(validateArrange(scry, s)).toEqual([]);
  });
  it('moves cards between piles and reorders', () => {
    let s = initArrange(scry);
    s = moveCard(s, 'o1', 'bottom');
    expect(s.piles.top).toEqual(['o2']);
    expect(s.piles.bottom).toEqual(['o1']);
    s = moveCard(s, 'o2', 'bottom', 0);
    expect(s.piles.bottom).toEqual(['o2', 'o1']);
    s = shiftCard(s, 'bottom', 'o2', 1);
    expect(s.piles.bottom).toEqual(['o1', 'o2']);
    expect(arrangeResponse(scry, s)).toEqual({ top: [], bottom: ['o1', 'o2'] });
  });
  it('validates pile minimums and leftover cards', () => {
    expect(mustPlaceAll(mullBottom)).toBe(false);
    let s = initArrange(mullBottom);
    expect(s.pool).toHaveLength(7);
    expect(validateArrange(mullBottom, s)).toHaveLength(1);
    s = moveCard(s, 'o1', 'bottom');
    s = moveCard(s, 'o2', 'bottom');
    expect(validateArrange(mullBottom, s)).toEqual([]);
    s = moveCard(s, 'o3', 'bottom');
    expect(validateArrange(mullBottom, s).join()).toMatch(/at most 2/);
    s = moveCard(s, 'o3', null);
    expect(s.pool).toContain('o3');
  });
});

const dist: DistributeDecision = {
  id: 3, player: 'a', prompt: 'Divide 3', kind: 'distribute', total: 3,
  targets: [{ ref: { kind: 'object', id: 'o10' }, min: 0 }, { ref: { kind: 'object', id: 'o11' }, min: 1, max: 2 }],
};
const ref = (id: string) => ({ kind: 'object' as const, id });
const bob = { kind: 'player' as const, id: 'b' };
const hit = (total: number, lethal: number[], plain = false): DistributeDecision => ({
  id: 4, player: 'a', prompt: '', kind: 'distribute', total,
  targets: [...lethal.map((n, i) => ({ ref: ref(`k${i}`), min: 0, lethal: n })), ...(plain ? [] : [{ ref: bob, min: 0 }])],
  ...(plain ? {} : { defender: bob }),
});
const nums = (d: DistributeDecision, a: Record<string, number>) => distributeResponse(d, a).map((x) => x.amount);
describe('distribute helpers', () => {
  it('starts within bounds and keeps the total when a target is changed', () => {
    let a = initDistribute(dist);
    expect(nums(dist, a)).toEqual([2, 1]);
    a = setAmount(dist, a, ref('o11'), 5); // capped by max 2
    expect(nums(dist, a)).toEqual([1, 2]);
    a = setAmount(dist, a, ref('o10'), 9); // the other keeps its min 1
    expect(nums(dist, a)).toEqual([2, 1]);
    a = setAmount(dist, a, ref('o10'), 0); // nowhere to put the last one
    expect(nums(dist, a)).toEqual([1, 2]);
  });
  it('counters split between chosen targets: each keeps at least one', () => {
    const d: DistributeDecision = { id: 5, player: 'a', prompt: '', kind: 'distribute', total: 5, targets: ['c0', 'c1', 'c2'].map((id) => ({ ref: ref(id), min: 1 })) };
    const a = initDistribute(d);
    expect(nums(d, a)).toEqual([3, 1, 1]);
    expect(setAmount(d, a, ref('c1'), 0)).toEqual(a);
    expect(nums(d, setAmount(d, a, ref('c1'), 2))).toEqual([2, 2, 1]);
    expect(nums(d, setAmount(d, a, ref('c2'), 5))).toEqual([1, 1, 3]);
  });
  it('trample starts with lethal damage on each blocker and the rest going through', () => {
    expect(nums(hit(9, [2]), initDistribute(hit(9, [2])))).toEqual([2, 7]);
    expect(nums(hit(9, [2, 4]), initDistribute(hit(9, [2, 4])))).toEqual([2, 4, 3]);
    expect(nums(hit(9, [0, 4]), initDistribute(hit(9, [0, 4])))).toEqual([0, 4, 5]);
    expect(nums(hit(4, [5, 3]), initDistribute(hit(4, [5, 3])))).toEqual([1, 3, 0]);
  });
  it('without trample it kills what it can', () => {
    expect(nums(hit(5, [2, 2], true), initDistribute(hit(5, [2, 2], true)))).toEqual([3, 2]);
    expect(nums(hit(3, [4, 2], true), initDistribute(hit(3, [4, 2], true)))).toEqual([1, 2]);
  });
  it('trample: a blocker cannot go under lethal while damage goes through', () => {
    const d = hit(9, [2, 4]);
    const a = initDistribute(d);
    expect(setAmount(d, a, ref('k0'), 1)).toEqual(a);
    expect(setAmount(d, a, bob, 9)).toEqual(a);
    expect(nums(d, setAmount(d, a, ref('k0'), 4))).toEqual([4, 4, 1]);
    expect(nums(d, setAmount(d, a, ref('k0'), 9))).toEqual([9, 0, 0]);
    expect(nums(d, setAmount(d, setAmount(d, a, ref('k0'), 9), bob, 9))).toEqual([2, 4, 3]);
  });
  it('every reachable split is one the engine accepts, and every legal split can be reached', () => {
    for (const d of [hit(6, [2]), hit(6, [2, 3]), hit(4, [2, 3]), hit(5, [1, 1, 2]), hit(5, [0, 2]), hit(4, [2, 3], true), dist]) {
      const legal = (v: number[]) => v.reduce((x, y) => x + y, 0) === d.total && d.targets.every((t, i) => v[i]! >= t.min && v[i]! <= (t.max ?? Infinity))
        && (!d.defender || v.at(-1) === 0 || d.targets.every((t, i) => v[i]! >= (t.lethal ?? 0)));
      const seen = new Set<string>();
      const todo = [initDistribute(d)];
      while (todo.length) {
        const a = todo.pop()!;
        const k = nums(d, a).join();
        if (seen.has(k)) continue;
        seen.add(k);
        expect(legal(nums(d, a)), k).toBe(true);
        for (const t of d.targets) for (let n = 0; n <= d.total; n++) todo.push(setAmount(d, a, t.ref, n));
      }
      const all: string[] = [];
      const walk = (v: number[]) => { if (v.length === d.targets.length) { if (legal(v)) all.push(v.join()); } else for (let n = 0; n <= d.total; n++) walk([...v, n]); };
      walk([]);
      expect([...seen].sort()).toEqual(all.sort());
    }
  });
});

const blk: BlockerDecision = {
  id: 4, player: 'b', prompt: '', kind: 'declareBlockers', attackers: ['a1', 'a2'],
  blockers: [{ id: 'b1', canBlock: ['a1', 'a2'], maxBlocks: 1 }, { id: 'b2', canBlock: ['a1'], maxBlocks: 2 }],
  minBlockers: { a1: 2 },
};
describe('combat helpers', () => {
  it('toggles blocks respecting maxBlocks and canBlock', () => {
    let b = toggleBlock(blk, {}, 'b1', 'a1');
    expect(b).toEqual({ b1: ['a1'] });
    b = toggleBlock(blk, b, 'b1', 'a2');
    expect(b).toEqual({ b1: ['a2'] });
    b = toggleBlock(blk, b, 'b1', 'a2');
    expect(b).toEqual({});
    expect(toggleBlock(blk, {}, 'b2', 'a2')).toEqual({});
  });
  it('enforces minimum blockers (menace)', () => {
    expect(validateBlocks(blk, { b1: ['a1'] })).toHaveLength(1);
    expect(validateBlocks(blk, { b1: ['a1'], b2: ['a1'] })).toEqual([]);
    expect(blocksToResponse({ b1: ['a1'], b2: ['a1'] })).toEqual([{ blocker: 'b1', attacker: 'a1' }, { blocker: 'b2', attacker: 'a1' }]);
  });
  it('checks target specs and toggles refs', () => {
    const specs = [{ id: 't0', prompt: '', min: 1, max: 2, legal: [{ kind: 'player' as const, id: 'x' }] }];
    expect(specsSatisfied(specs, {})).toBe(false);
    expect(specsSatisfied(specs, { t0: [{ kind: 'player', id: 'x' }] })).toBe(true);
    expect(toggleRef([], { kind: 'player', id: 'x' }, 1)).toHaveLength(1);
    expect(toggleRef([{ kind: 'player', id: 'x' }], { kind: 'player', id: 'x' }, 2)).toHaveLength(0);
  });
  it('sums mana produced by chosen taps', () => {
    const d = { id: 5, player: 'a', prompt: '', kind: 'payMana' as const, cost: '{1}{G}', pool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }, phyrexian: 0, canAutoPay: true, cancellable: true, sources: [{ id: 'o2', ability: 0, options: [['G'], ['W']] as ManaSymbol[][] }, { id: 'o3', ability: 0, options: [['C', 'C']] as ManaSymbol[][] }] };
    const m = producedMana(d, [{ id: 'o2', ability: 0, option: 1 }, { id: 'o3', ability: 0, option: 0 }]);
    expect(m).toMatchObject({ W: 1, C: 2, G: 0 });
  });
});

// CR 700.2d
describe('one target for several slots', () => {
  const wurm = { kind: 'object' as const, id: 'w' };
  const face = { kind: 'player' as const, id: 'p2' };
  const spec = (id: string) => ({ id, prompt: '', min: 1, max: 1, legal: [wurm, face] });
  const specs = [spec('a'), spec('b'), spec('c')];

  it('fills each slot with the same card on repeated clicks', () => {
    let sel: Record<string, TargetRef[]> = {};
    for (let i = 0; i < 3; i++) sel = pickTarget(specs, sel, wurm);
    expect(sel).toEqual({ a: [wurm], b: [wurm], c: [wurm] });
    expect(pickTarget(specs, sel, wurm)).toEqual({ a: [wurm], b: [wurm], c: [] });
  });

  it('adds to or removes from the slot clicked in the list', () => {
    const sel = pickTarget(specs, { a: [wurm] }, wurm, 'c');
    expect(sel).toEqual({ a: [wurm], c: [wurm] });
    expect(pickTarget(specs, sel, wurm, 'a')).toEqual({ a: [], c: [wurm] });
  });

  it('keeps click-again-to-undo for a single slot', () => {
    const one = [spec('a')];
    expect(pickTarget(one, pickTarget(one, {}, face), face)).toEqual({ a: [] });
  });
});
