// Reveal windows in the per-viewer view: revealed library cards become visible, shuffles hide them again.
import { describe, it, expect } from 'vitest';
import { newGame, put } from './helpers.js';
import { shuffleLibrary } from '../src/ops.js';

describe('reveal windows in the view', () => {
  it('shows library cards revealed to all, and marks a known top card', () => {
    const g = newGame();
    const a = put(g, 'p1', 'Serra Angel', 'library');
    const b = put(g, 'p1', 'Island', 'library');
    const lib = g.g.s.lists.p1.library;
    expect(lib.at(-1)).toBe(b);
    expect(g.view('p2').objects[a]).toBeUndefined();
    g.g.s.revealed.push({ id: ++g.g.s.nextReveal, cards: [a, b], by: 'p1', to: 'all', reason: 'test' });
    g.g.touch();
    const v = g.view('p2');
    expect(v.objects[a]?.name).toBe('Serra Angel');
    expect(v.zones.p1.libraryTopKnown).toBe(b);
    expect(v.revealed).toHaveLength(1);
    expect(g.view(null).objects[b]?.name).toBe('Island');
  });

  it('keeps a private look private and forgets cards once the library is shuffled', () => {
    const g = newGame();
    const a = put(g, 'p1', 'Serra Angel', 'library');
    g.g.s.revealed.push({ id: ++g.g.s.nextReveal, cards: [a], by: 'p1', to: ['p2'], reason: 'test' });
    g.g.touch();
    expect(g.view('p2').objects[a]?.name).toBe('Serra Angel');
    expect(g.view('p3').objects[a]).toBeUndefined();
    shuffleLibrary(g.g, 'p1');
    expect(g.view('p2').objects[a]).toBeUndefined();
  });
});

describe('reveal windows follow cards that move', () => {
  it('keeps a revealed card visible after it moves from library to hand', async () => {
    const { moveObject } = await import('../src/ops.js');
    const g = newGame();
    const a = put(g, 'p1', 'Serra Angel', 'library');
    g.g.s.revealed.push({ id: ++g.g.s.nextReveal, cards: [a], by: 'p1', to: 'all', reason: 'test' });
    const gen = moveObject(g.g, a, 'hand');
    let r = gen.next();
    while (!r.done) r = gen.next(undefined as never);
    const moved = r.value;
    g.g.touch();
    const v = g.view('p2');
    expect(v.revealed[0]?.cards).toEqual([moved!.id]);
    expect(v.objects[moved!.id]?.name).toBe('Serra Angel');
    expect(v.zones.p1.hand).toContain(moved!.id);
  });
});
