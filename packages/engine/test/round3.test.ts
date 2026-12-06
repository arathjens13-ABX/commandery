import { describe, expect, it } from 'vitest';
import { chooseCardsPrompt, describeFilter } from '../src/text.js';

describe('choose-cards prompt wording', () => {
  it('drops the parenthesis when it would only repeat "card" (Brainstorm: "Choose up to 2 cards")', () => {
    expect(chooseCardsPrompt(2, describeFilter('Card'))).toBe('Choose up to 2 cards');
    expect(chooseCardsPrompt(1, describeFilter(undefined))).toBe('Choose a card');
    expect(chooseCardsPrompt(2, 'cards')).not.toMatch(/\(/);
  });
  it('keeps a real description', () => {
    expect(chooseCardsPrompt(1, describeFilter('Creature.YouCtrl'))).toMatch(/^Choose a card \(.*creature.*\)$/);
    expect(chooseCardsPrompt(3, 'basic land')).toBe('Choose up to 3 cards (basic land)');
  });
});
