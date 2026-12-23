import { describe, expect, it } from 'vitest';
import { costText, readableKeywords, readablePrompt } from './forgeText';

describe('readableKeywords', () => {
  it('hides engine plumbing and reads parameters', () => {
    expect(readableKeywords(['ETBReplacement:Other:ChooseCT', 'Flying', 'Ward:2', 'Kicker:1 G', 'Bushido:2', 'etbCounter:P1P1:3'])).toEqual(['Flying', 'Ward {2}', 'Kicker {1}{G}', 'Bushido 2']);
  });
  it('turns CARDNAME sentences into plain text and drops script parameters', () => {
    expect(readableKeywords(["CARDNAME can't block.", 'Protection from red', 'Equip:Sac<1/Creature>'])).toEqual(["this can't block.", 'Protection from red', 'Equip']);
  });
  it('dedupes', () => {
    expect(readableKeywords(['Flying', 'Flying'])).toEqual(['Flying']);
  });
});

describe('cost text in prompts', () => {
  it('reads Forge cost parts', () => {
    expect(costText('Draw<X/You>')).toBe('draw X cards');
    expect(costText('Draw<1/You>')).toBe('draw a card');
    expect(costText('1GSac<1/Creature>')).toBe('{1}{G} and sacrifice a creature');
    expect(costText('PayLife<2>')).toBe('pay 2 life');
    expect(costText('Discard<1/Card>')).toBe('discard a card');
    expect(costText('Sac<1/Creature.Other/another creature>')).toBe('sacrifice another creature');
    expect(costText('SubCounter<2/CHARGE>')).toBe('remove 2 charge counters');
  });
  it('rewrites only "pay <cost>?" prompts that carry script syntax', () => {
    expect(readablePrompt('Titan of Littjara: you may pay Draw<X/You>?')).toBe('Titan of Littjara: you may pay draw X cards?');
    expect(readablePrompt("Lifecrafter's Bestiary: you may pay G?")).toBe("Lifecrafter's Bestiary: you may pay {G}?");
    expect(readablePrompt('Mana Vault: you may pay 4?')).toBe('Mana Vault: you may pay {4}?');
    expect(readablePrompt('Rhystic Study: pay {1}?')).toBe('Rhystic Study: pay {1}?');
    expect(readablePrompt('Choose a creature type')).toBe('Choose a creature type');
  });
});
