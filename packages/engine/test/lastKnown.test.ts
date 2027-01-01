import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

const grown = (spell: string, extra: string[] = []) => {
  const p = new Play({ theirs: ['Grizzly Bears'], mine: extra, hand: ['Eldrazi Conscription', spell] });
  p.cast('Eldrazi Conscription', { targets: ['Grizzly Bears'] });
  expect(p.size('Grizzly Bears', p.opp)).toBe('12/12');
  return p;
};

describe('values use the creature as it last was on the battlefield', () => {
  it('Noxious Gearhulk gains life for Auras too', () => {
    const p = grown('Noxious Gearhulk');
    const life = p.life();
    p.cast('Noxious Gearhulk', { targets: ['Grizzly Bears'] });
    expect(p.zone('graveyard', p.opp)).toEqual(['Grizzly Bears']);
    expect(p.life() - life).toBe(12);
  });

  it('Noxious Gearhulk gains nothing from an indestructible creature', () => {
    const p = new Play({ theirs: ['Darksteel Myr'], hand: ['Noxious Gearhulk'] });
    const life = p.life();
    p.cast('Noxious Gearhulk', { targets: ['Darksteel Myr'] });
    expect(p.life() - life).toBe(0);
  });

  it("Kaervek's Purge deals damage for the full power", () => {
    const p = grown("Kaervek's Purge");
    const life = p.life(p.opp);
    p.cast("Kaervek's Purge", { targets: ['Grizzly Bears'], number: 2 });
    expect(life - p.life(p.opp)).toBe(12);
  });

  it('Devour Flesh gains the full toughness', () => {
    const p = grown('Devour Flesh');
    const life = p.life(p.opp);
    p.cast('Devour Flesh', { targets: ['opp'] });
    expect(p.life(p.opp) - life).toBe(12);
  });

  it('Parting Thoughts counts the counters', () => {
    const p = new Play({ theirs: ['Grizzly Bears'], hand: ['Parting Thoughts'] });
    Object.assign(p.find('Grizzly Bears', p.opp).counters, { P1P1: 3 });
    const life = p.life(), hand = p.zone('hand').length;
    p.cast('Parting Thoughts', { targets: ['Grizzly Bears'] });
    expect(life - p.life()).toBe(3);
    expect(p.zone('hand').length - hand).toBe(2);
  });

  it('Swords to Plowshares and Fling use the full power', () => {
    const p = grown('Swords to Plowshares');
    const life = p.life(p.opp);
    p.cast('Swords to Plowshares', { targets: ['Grizzly Bears'] });
    expect(p.life(p.opp) - life).toBe(12);
    const q = new Play({ mine: ['Grizzly Bears'], hand: ['Eldrazi Conscription', 'Fling'] });
    q.cast('Eldrazi Conscription', { targets: ['Grizzly Bears'] });
    const theirs = q.life(q.opp);
    q.cast('Fling', { targets: ['opp'], cards: ['Grizzly Bears'] });
    expect(theirs - q.life(q.opp)).toBe(12);
  });
});
