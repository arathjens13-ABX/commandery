import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

describe('a sacrificed token counts as sacrificed', () => {
  it('Wanderwine Prophets takes an extra turn for a Merfolk token', () => {
    const p = new Play({ mine: ['Wanderwine Prophets', 'Deeproot Pilgrimage'] });
    p.attack(['Wanderwine Prophets']);
    expect(p.all('Merfolk Token')).toHaveLength(0);
    expect(p.log().some((l) => /will take an extra turn/.test(l))).toBe(true);
  });
  it('Minsc & Boo throws Boo and draws', () => {
    const p = new Play({ hand: ['Minsc & Boo, Timeless Heroes'], library: Array(20).fill('Opt') });
    p.cast('Minsc & Boo, Timeless Heroes');
    const before = p.life(p.opp);
    p.activate('Minsc & Boo, Timeless Heroes', /Sacrifice a creature/, { cards: ['Boo'], targets: ['opp'] });
    expect([before - p.life(p.opp), p.all('Boo').length]).toEqual([1, 0]);
  });
  it.each([
    ['Fireblade Artist', (p: Play) => p.life(p.opp), 38],
    ['Garruk, Veiled Butcher', (p: Play) => p.all('Beast Token').length, 1],
    ['Dreadfeast Demon', (p: Play) => p.all('Dreadfeast Demon').length, 2],
    ['Ravenous Vampire', (p: Play) => p.find('Ravenous Vampire').counters.P1P1 ?? 0, 1],
    ['Braids, Arisen Nightmare', (p: Play) => p.life(p.opp) < 40 || p.log().filter((l) => /sacrifices/.test(l)).length > 1, true],
  ] as const)('%s', (name, look, want) => {
    const p = new Play({ hand: [name, 'Raise the Alarm'] });
    const a = { cards: ['Soldier Token'], targets: ['opp'] };
    p.cast(name);
    p.cast('Raise the Alarm');
    if (/Garruk/.test(name)) p.activate(name, /Each player sacrifices/, a); else p.toMyNextTurn(a);
    expect(p.all('Soldier Token')).toHaveLength(1);
    expect(look(p)).toBe(want);
  });
});
