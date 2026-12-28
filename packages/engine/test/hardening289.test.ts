import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { drive } from './helpers.js';
import { botRespond } from '../src/bot.js';
import { cardSupport } from '../src/support.js';
import { c } from './boardSetup.js';
import { chars } from '../src/characteristics.js';
import type { PlayerId } from '@commandery/shared';

const LIB = ['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest'];

/** Cast `card` at the first chance on the opponent's turn, answering X with the most allowed. */
function castOnTheirTurn(g: Play, card: string): { offered: boolean; max?: number } {
  const out: { offered: boolean; max?: number } = { offered: false };
  drive(g.game, (p, gm) => {
    const d = p.decision;
    if (d.kind === 'priority') {
      if (out.offered) return gm.g.s.stack.length ? undefined : 'stop';
      if (gm.g.s.activePlayer === g.me) return 'stop';
      const a = p.player === g.me ? d.actions.find((x) => x.type === 'cast' && x.label.includes(card)) : undefined;
      if (a) { out.offered = true; return { kind: 'action', actionId: a.id }; }
      return undefined;
    }
    if (d.kind === 'chooseNumber') { out.max = d.max; return { kind: 'number', value: d.max }; }
    if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
    return botRespond(gm, p.player as PlayerId) as never;
  });
  return out;
}

describe('cards that needed a hand', () => {
  it('Silver Scrutiny has flash while X is 3 or less', () => {
    const g = new Play({ hand: ['Silver Scrutiny'], library: LIB });
    g.toOpponentsTurn();
    expect(castOnTheirTurn(g, 'Silver Scrutiny')).toEqual({ offered: true, max: 3 });
    expect(g.log()).toContain('P1 draws 3 cards.');
  });
  it('Timely Ward has flash only onto a commander', () => {
    const plain = new Play({ mine: ['Grizzly Bears'], hand: ['Timely Ward'], library: LIB });
    plain.toOpponentsTurn();
    expect(castOnTheirTurn(plain, 'Timely Ward').offered).toBe(false);
    const g = new Play({ mine: ["Atraxa, Praetors' Voice", 'Grizzly Bears'], hand: ['Timely Ward'], library: LIB });
    g.find("Atraxa, Praetors' Voice").commanderKey = 'k';
    g.toOpponentsTurn();
    expect(castOnTheirTurn(g, 'Timely Ward').offered).toBe(true);
    expect(g.all('Timely Ward')[0].attachedTo).toBe(g.find("Atraxa, Praetors' Voice").id);
  });
  it('Omnath, Locus of All adds any mix of the revealed colours', () => {
    const g = new Play({ mine: ['Omnath, Locus of All'], library: ['Forest', 'Niv-Mizzet Reborn', 'Forest'] });
    g.toMyNextTurn({ option: /^yes|reveal/i });
    expect(g.log().join('\n')).toContain('Omnath, Locus of All');
    expect(g.zone('hand')).toContain('Niv-Mizzet Reborn');
  });
  it('Avatar Aang draws when you earthbend', () => {
    const g = new Play({ mine: ['Avatar Aang'], hand: ['Badgermole Cub'], library: LIB });
    g.cast('Badgermole Cub');
    expect(g.log().join('\n')).toContain('Avatar Aang triggers');
    expect(g.zone('hand')).toHaveLength(1);
  });
  it('all of these count as automatic', () => {
    for (const n of ['Silver Scrutiny', 'Timely Ward', 'Flash Photography', 'Omnath, Locus of All', 'Avatar Aang', 'Narset Transcendent', 'Nahiri, Forged in Fury', 'Drain Power', 'Pygmy Hippo', 'Kodama of the Center Tree', 'Brokkos, Apex of Forever', "Detective's Phoenix"]) expect([n, cardSupport(c(n)).unsupported]).toEqual([n, []]);
  });
  it('Drain Power taps their lands and gives you the mana', () => {
    const g = new Play({ hand: ['Drain Power'] });
    g.cast('Drain Power', { targets: ['opp'] });
    const G = g.game.g;
    expect(G.battlefieldOf(g.opp).every((o) => o.tapped)).toBe(true);
    expect(g.log().join('\n')).toMatch(/P2 loses 10 unspent mana, and P1 adds it/);
  });
  it('Kodama of the Center Tree has soulshift by the number of Spirits', () => {
    const g = new Play({ mine: ['Kodama of the Center Tree', 'Kami of False Hope'] });
    expect(chars(g.game.g, g.find('Kodama of the Center Tree')).keywords).toContain('Soulshift:2');
  });
  it('Brokkos can be cast from the graveyard to mutate', () => {
    const g = new Play({ mine: ['Grizzly Bears'], graveyard: ['Brokkos, Apex of Forever'] });
    g.cast('Brokkos, Apex of Forever', { targets: ['Grizzly Bears'] });
    expect(g.zone('graveyard')).toHaveLength(0);
  });
  it('Narset gives the next instant or sorcery rebound', () => {
    const g = new Play({ mine: ['Narset Transcendent'], hand: ['Opt'], library: LIB });
    g.counters('Narset Transcendent', { LOYALTY: 6 });
    g.activate('Narset Transcendent', /rebound|next instant/i);
    g.cast('Opt');
    expect(g.zone('exile')).toContain('Opt');
  });
  it('Nahiri lets you cast the exiled Equipment for free, but not other cards', () => {
    const g = new Play({ mine: ['Nahiri, Forged in Fury', 'Grizzly Bears', 'Bonesplitter'], library: ['Forest', 'Forest', 'Short Sword'] });
    g.activate('Bonesplitter', /equip/i, { targets: ['Grizzly Bears'] });
    g.attack(['Grizzly Bears']);
    g.cast('Short Sword');
    expect(g.all('Short Sword')).toHaveLength(1);
  });
});
