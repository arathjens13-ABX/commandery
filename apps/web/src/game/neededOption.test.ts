import { describe, it, expect } from 'vitest';
import { neededOption } from './interaction';

const any = [['W'], ['U'], ['B'], ['R'], ['G']];
const sphere = { id: 's', ability: 0, options: any };
const combos = any.map((_, option) => ({ id: 's', ability: 0, option }));
const forest = { id: 'f', ability: 0, options: [['G']] };

describe('neededOption (Commander\'s Sphere and other any-colour sources)', () => {
  it('makes the colour the cost needs', () => {
    expect(neededOption('{2}{R}', [sphere], [], combos)?.option).toBe(3);
  });
  it('counts sources already selected', () => {
    expect(neededOption('{1}{G}{U}', [sphere, forest], [{ id: 'f', ability: 0, option: 0 }], combos)?.option).toBe(1);
  });
  it('any colour when only generic is left', () => {
    expect(neededOption('{3}', [sphere], [], combos)?.option).toBe(0);
  });
  it('leaves hybrid costs to the player', () => {
    expect(neededOption('{R/G}', [sphere], [], combos)).toBeNull();
  });
});
