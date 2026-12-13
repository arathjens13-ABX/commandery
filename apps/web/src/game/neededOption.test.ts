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

describe('neededOption with a charge land (Vivid Crag: {R}, or any colour for a counter)', () => {
  const vivid = [{ id: 'v', ability: 0, options: [['R']] }, { id: 'v', ability: 1, options: any }];
  const vc = [{ id: 'v', ability: 0, option: 0 }, ...any.map((_, option) => ({ id: 'v', ability: 1, option }))];
  it('uses its own colour without spending a counter', () => {
    expect(neededOption('{1}{R}', vivid, [], vc)).toEqual({ id: 'v', ability: 0, option: 0 });
  });
  it('spends a counter for another colour', () => {
    expect(neededOption('{G}', vivid, [], vc)).toEqual({ id: 'v', ability: 1, option: 4 });
  });
  it('keeps counters for generic mana', () => {
    expect(neededOption('{2}', vivid, [], vc)).toEqual({ id: 'v', ability: 0, option: 0 });
  });
});
