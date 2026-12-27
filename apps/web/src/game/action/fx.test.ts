import { describe, expect, it } from 'vitest';
import type { CardView } from '@commandery/shared';
import { elementOf } from './fx';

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
