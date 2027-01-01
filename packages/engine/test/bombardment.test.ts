import { expect, it } from 'vitest';
import { Play } from './play.js';

const held = (p: Play, seat: string) => Object.values(p.game.view(seat).objects).find((o) => o.name === 'Arcane Bombardment')?.exiledWith;

it('Arcane Bombardment says what it exiled, copied and with which X', () => {
  const p = new Play({ mine: ['Arcane Bombardment'], hand: ['Shock', 'Shock'], graveyard: ['Finale of Revelation'] });
  const before = p.zone('hand').length;
  p.cast('Shock', { targets: ['opp'] });
  expect(p.log().some((l) => /exiles .*Finale of Revelation.* at random/.test(l))).toBe(true);
  expect(p.log().some((l) => /casts .*Finale of Revelation.* without paying its mana cost as a copy with X = 0/.test(l))).toBe(true);
  expect(p.zone('hand')).toHaveLength(before - 1);
  expect(p.zone('exile')).toEqual(['Finale of Revelation']);
  expect(held(p, p.me)).toEqual(['Finale of Revelation']);
  expect(held(p, p.opp)).toEqual(['Finale of Revelation']);
  p.toMyNextTurn();
  p.cast('Shock', { targets: ['opp'] });
  expect(held(p, p.me)).toEqual(['Finale of Revelation', 'Shock']);
  // Shock twice, one copy
  expect(p.life(p.opp)).toBe(34);
});

it('Rousing Refrain says how much mana it made', () => {
  const p = new Play({ hand: ['Rousing Refrain'], theirHand: ['Shock', 'Shock', 'Shock'] });
  p.cast('Rousing Refrain', { targets: ['opp'] });
  expect(p.log().some((l) => /adds \{R\}\{R\}\{R\}\./.test(l))).toBe(true);
});
