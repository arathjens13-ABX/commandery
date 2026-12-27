import { describe, expect, it } from 'vitest';
import type { CardView } from '@commandery/shared';
import { moveOf, moveWords } from './brawl';

const creature = (power: number, ...keywords: string[]) => ({ power, keywords }) as unknown as CardView;
describe('how a card fights', () => {
  it('follows from what it can do', () => {
    expect(moveOf(creature(2))).toBe('charge');
    expect(moveOf(creature(7))).toBe('slam');
    expect(moveOf(creature(7, 'Flying'))).toBe('dive');
    expect(moveOf(creature(4, 'Vigilance', 'Trample'))).toBe('plough');
    expect(moveOf(creature(4, 'First strike'))).toBe('stab');
  });
  it('goes by the ability that matters most to the hit', () => {
    expect(moveOf(creature(4, 'Flying', 'Double strike'))).toBe('stab');
    expect(moveOf(creature(4, 'Flying', 'Trample'))).toBe('plough');
  });
  it('names at most two of the abilities at work, and none that play no part', () => {
    expect(moveWords(creature(4, 'Lifelink', 'Flying', 'First strike'))).toBe('First strike, Flying');
    expect(moveWords(creature(4, 'Vigilance', 'Ward:2'))).toBe('');
  });
});
