// The last unchecked "does nothing" hints from the overnight bot games (2026-12-26).
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';

describe('cards the hints led to', () => {
  it('Golgothian Sylex sacrifices what was first printed in Antiquities, and nothing else', () => {
    const g = new Play({ mine: ['Golgothian Sylex', 'Atog'], theirs: ['Ornithopter', 'Grizzly Bears'] }).activate('Golgothian Sylex');
    expect(g.zone('graveyard').sort()).toEqual(['Atog', 'Golgothian Sylex']);
    expect(g.zone('graveyard', g.opp)).toEqual(['Ornithopter']);
    expect(g.all('Grizzly Bears', g.opp)).toHaveLength(1);
  });

  it('Dauthi Voidwalker gives the exiled card a void counter and can play it', () => {
    const g = new Play({ mine: ['Dauthi Voidwalker'], hand: ['Lightning Bolt'], theirs: ['Grizzly Bears'] }).cast('Lightning Bolt', { targets: ['Grizzly Bears'] });
    const bears = g.game.g.s.lists[g.opp].exile.map((id) => g.game.g.s.objects[id])[0];
    expect(bears.counters.VOID).toBe(1);
    g.toMyNextTurn().activate('Dauthi Voidwalker', /./, { cards: ['Grizzly Bears'] });
    expect(g.log().some((l) => /may play that card without paying/.test(l))).toBe(true);
  });

  it('U.S.S. Prometheus hits each other opponent for as much', () => {
    const g = new Play({ mine: ['U.S.S. Prometheus, Prototype'], others: [[]] }).counters('U.S.S. Prometheus, Prototype', { CHARGE: 8 }).attack(['U.S.S. Prometheus, Prototype']);
    expect(g.game.g.alivePlayers().filter((p) => p.id !== g.me).map((p) => p.life).sort()).toEqual([34, 34]);
  });

  it('Yotia Declares War lets you choose how many artifacts to tap', () => {
    const g = new Play({ hand: ['Yotia Declares War'], mine: ['Ornithopter', 'Ornithopter'], theirs: ['Hill Giant'] })
      .cast('Yotia Declares War', { option: /Chapter 2|X = 2|^yes/i, cards: ['Ornithopter', 'Ornithopter'], targets: ['Hill Giant'] });
    expect(g.all('Ornithopter').filter((o) => o.tapped)).toHaveLength(2);
    expect(g.find('Hill Giant', g.opp).damage).toBe(2);
  });
});
