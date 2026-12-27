import { expect, it } from 'vitest';
import { titleOf } from './pageTitle';

it('names the page in the browser tab', () => {
  expect(titleOf('/')).toBe('Commandery');
  expect(titleOf('/decks/import')).toBe('Decks - Commandery');
  expect(titleOf('/game/g1')).toBe('Game - Commandery');
  expect(titleOf('/player/A%20B')).toBe('A B - Commandery');
  expect(titleOf('/player/%')).toBe('% - Commandery');
  expect(titleOf('/nonsense')).toBe('Commandery');
});
