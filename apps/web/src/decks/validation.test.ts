import { describe, expect, it } from 'vitest';
import { cardInMessage, issueKind } from './DeckPanel';

describe('validation messages', () => {
  it('groups by kind', () => {
    expect(issueKind('Unknown card: "Sol Rng"')).toBe('unknown');
    expect(issueKind('Deck has 5 cards; Commander decks must have exactly 100 cards (including commanders).')).toBe('size');
    expect(issueKind('Sol Ring: 2 copies (Commander is singleton).')).toBe('copies');
    expect(issueKind('Lightning Bolt (R) has color identity outside the commander\'s (WUBG): R.')).toBe('identity');
    expect(issueKind('Mana Crypt is banned in Commander.')).toBe('legality');
    expect(issueKind('Edgar Markov is banned as a commander in Duel Commander.')).toBe('commander');
    expect(issueKind('Sol Ring cannot be a commander.')).toBe('commander');
    expect(issueKind('No commander chosen.')).toBe('commander');
  });
  it('finds the card a message is about', () => {
    const names = ['Sol Ring', 'Sol', 'Lightning Bolt'];
    expect(cardInMessage('Sol Ring: 2 copies (Commander is singleton).', names)).toBe('Sol Ring');
    expect(cardInMessage('Lightning Bolt (R) has color identity outside', names)).toBe('Lightning Bolt');
    expect(cardInMessage('Unknown card: "Sol"', names)).toBe('Sol');
    expect(cardInMessage('No commander chosen.', names)).toBeUndefined();
  });
});
