// Batch 266: a property of the remembered cards that match ("RememberedLKI$Valid ...$CardPower"), and four-player play tests.
import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

describe('Oversimplify', () => {
  it('gives each player a Fractal as big as the creatures they lost', () => {
    const p = new Play({ mine: ['Memnite'], theirs: ['Hill Giant'], hand: ['Oversimplify'] });
    p.cast('Oversimplify');
    expect(p.size('Fractal Token', p.me)).toBe('1/1');
    expect(p.size('Fractal Token', p.opp)).toBe('3/3');
  });
});

describe('four players', () => {
  const others = [['Hill Giant'], ['Memnite']];
  it('Gray Merchant drains each opponent and gains the total', () => {
    const p = new Play({ hand: ['Gray Merchant of Asphodel'], others });
    p.cast('Gray Merchant of Asphodel');
    expect(p.life(p.me)).toBe(46);
    expect(p.life(p.opp)).toBe(38);
  });
  it('myriad copies the attacker at each other opponent', () => {
    const p = new Play({ mine: ['Blade of Selves', 'Memnite'], others });
    p.activate('Blade of Selves', /equip/i, { targets: ['Memnite'] }).attack(['Memnite']);
    expect(p.game.g.alivePlayers().filter((x) => x.id !== p.me).map((x) => p.life(x.id))).toEqual([39, 39, 39]);
  });
});
