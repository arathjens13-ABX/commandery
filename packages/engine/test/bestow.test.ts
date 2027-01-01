import { expect, it } from 'vitest';
import { Play } from './play.js';

it('Celestial Archon gives +4/+4 only when bestowed', () => {
  const cast = (label: RegExp) => new Play({ mine: ['Grizzly Bears'], hand: ['Celestial Archon'] }).cast('Celestial Archon', { targets: ['Grizzly Bears'] }, label);
  const creature = cast(/Archon$/);
  expect(creature.size('Grizzly Bears')).toBe('2/2');
  expect(creature.size('Celestial Archon')).toBe('4/4');
  expect(creature.log().some((l) => /casts Celestial Archon as a creature, not bestowed\./.test(l))).toBe(true);
  const aura = cast(/bestow/i);
  expect(aura.size('Grizzly Bears')).toBe('6/6');
  expect(aura.find('Celestial Archon').attachedTo).toBe(aura.find('Grizzly Bears').id);
  expect(aura.log().some((l) => /not bestowed/.test(l))).toBe(false);
});
