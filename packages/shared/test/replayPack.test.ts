import { describe, expect, it } from 'vitest';
import type { GameView } from '../src/index.js';
import { diffJson, packStep, patchJson, unpackSteps } from '../src/index.js';

const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const same = (a: unknown, b: unknown) => {
  const d = diffJson(a, b);
  expect(d ? patchJson(a, wire(d)) : a).toEqual(wire(b));
  return d;
};

describe('replay packing', () => {
  it('says nothing when nothing changed', () => {
    expect(same({ a: [1, { b: 2 }], c: null }, { a: [1, { b: 2 }], c: null })).toBeNull();
    expect(same({ a: 1 }, { a: 1, b: undefined })).toBeNull();
  });
  it('changes, adds and removes keys', () => {
    same({ a: 1, b: { c: 1, d: 2 }, e: 5 }, { a: 2, b: { c: 1 }, f: null });
    same({ a: 1 }, { a: undefined });
    same({ a: [1] }, { a: { 0: 1 } });
    same({ a: null }, { a: { b: 1 } });
    same({ a: { b: 1 } }, { a: null });
  });
  it('handles arrays: in place, scrolled, reordered, shorter, longer, with repeats', () => {
    same([1, 2, 3, 4], [1, 2, 9, 4]);
    same([1, 2, 3], [3, 2, 1]);
    same([1, 1, 2], [1, 2, 1, 1, 1]);
    same([1, 2, 3], []);
    same([], [1, 2]);
    same([{ a: 1, b: [1] }, 2, 3], [{ a: 1, b: [2] }, 2, 3]);
  });
  it('keeps a scrolling log small', () => {
    const log = Array.from({ length: 200 }, (_, i) => ({ id: i, text: `line ${i}` }));
    const d = same(log.slice(0, 150), log.slice(2, 152));
    expect(JSON.stringify(d).length).toBeLessThan(100);
  });
  it('round-trips frames, in chunks, without touching earlier frames', () => {
    const frames = [
      { turn: 0, objects: { a: { name: 'A' } }, log: [1] },
      { turn: 1, objects: { a: { name: 'A' }, b: { name: 'B' } }, log: [1, 2] },
      { turn: 1, objects: { a: { name: 'A' }, b: { name: 'B' } }, log: [1, 2] },
      { turn: 2, objects: { b: { name: 'B', tapped: true } }, log: [2, 3] },
    ] as unknown as GameView[];
    const steps = wire(frames.map((f, i) => packStep(frames[i - 1] ?? null, f)));
    expect(steps[2]).toBeNull();
    const first = unpackSteps(null, steps.slice(0, 2));
    expect([...first, ...unpackSteps(first[1]!, steps.slice(2))]).toEqual(frames);
  });
});
