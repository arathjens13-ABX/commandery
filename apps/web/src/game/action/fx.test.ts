import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CardView } from '@commandery/shared';
import { Fx, elementOf } from './fx';

const colored = (...colors: string[]) => ({ colors, faceDown: false }) as unknown as CardView;
describe('the colour a card fights with', () => {
  it('is its own when it has one', () => {
    expect(elementOf(colored('R'))).toBe('R');
    expect(elementOf(colored('W'))).toBe('W');
  });
  it('is one of its colours when it has more, and plain without any', () => {
    expect(['U', 'G']).toContain(elementOf(colored('U', 'G')));
    expect(elementOf(colored())).toBe('M');
    expect(elementOf(undefined)).toBe('M');
  });
});

afterEach(() => vi.unstubAllGlobals());

it('draws a frame that carries a time from before the effect began', () => {
  const radii: number[] = [];
  const g = new Proxy({}, { get: (_, k) => (k === 'ellipse' ? (_x: number, _y: number, r: number) => radii.push(r) : () => ({ addColorStop() {} })), set: () => true });
  let frame: (t: number) => void = () => {};
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => g, remove() {} }) });
  vi.stubGlobal('devicePixelRatio', 1);
  vi.stubGlobal('innerWidth', 100);
  vi.stubGlobal('innerHeight', 100);
  vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => { frame = f; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  new Fx({ appendChild() {} } as unknown as HTMLElement, () => 1).ring({ x: 1, y: 1 }, '#ffffff', 100, 300);
  frame(performance.now() - 20);
  expect(radii.length).toBeGreaterThan(0);
  expect(Math.min(...radii)).toBeGreaterThanOrEqual(0);
});
