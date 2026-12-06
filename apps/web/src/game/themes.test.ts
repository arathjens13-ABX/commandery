import { describe, expect, it } from 'vitest';
import type { GameView } from '@commandery/shared';
import { commanderThemeVars } from './WarTable';

function view(colors: string[] | undefined): GameView {
  return {
    you: 'p1',
    players: [{ id: 'p1', commanders: [{ key: 'p1:c', name: 'C', objectId: 'o1', tax: 0, zone: 'command' }] }],
    objects: { o1: { id: 'o1', colors } },
  } as unknown as GameView;
}

describe('commanderThemeVars', () => {
  it('uses one accent for a mono-colored commander', () => {
    expect(commanderThemeVars(view(['R']))).toEqual({ '--wt-cmd': '#f07a50' });
  });
  it('adds a second tint for multicolor commanders', () => {
    expect(commanderThemeVars(view(['U', 'G']))).toEqual({ '--wt-cmd': '#6aa8f0', '--wt-cmd2': '#6cc68a' });
  });
  it('falls back to a neutral accent for colorless or unknown', () => {
    expect(commanderThemeVars(view(undefined))).toEqual({ '--wt-cmd': '#c9c2b0' });
  });
});
