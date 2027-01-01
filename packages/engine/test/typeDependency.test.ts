import { expect, it } from 'vitest';
import { chars } from '../src/characteristics.js';
import { Play } from './play.js';

// CR 613.8
it('Toph, the First Metalbender: what became an artifact later is a land too', () => {
  const p = new Play({ mine: ['Toph, the First Metalbender', 'Bumi, Unleashed', 'Liquimetal Torque'] });
  const types = () => chars(p.game.g, p.find('Bumi, Unleashed')).types.join(' ');
  expect(types()).toBe('creature');
  p.activate('Liquimetal Torque', /artifact/, { targets: ['Bumi, Unleashed'] });
  expect(types()).toBe('creature artifact land');
  p.attack(['Bumi, Unleashed']);
  expect(p.find('Bumi, Unleashed').tapped).toBe(false);
});
