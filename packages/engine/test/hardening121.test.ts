// Batch 121: an implied target belongs to the card from the start, so a replay matches the game.
import { describe, it, expect } from 'vitest';
import { c } from './boardSetup.js';

describe('batch 121', () => {
  it('Ba Sing Se carries its earthbend target in the card data', () => {
    const ab = c('Ba Sing Se').faces[0].abilities.find((a) => a.api === 'Earthbend')!;
    expect(ab.params.ValidTgts).toBe('Land.YouCtrl');
  });
});
