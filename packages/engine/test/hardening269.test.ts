// Nightly run, Dec 25: cards that resolved and did nothing.
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';

const names = (g: Play, who: string, zone: 'hand' | 'graveyard' | 'library' | 'battlefield' | 'exile') =>
  Object.values(g.game.g.s.objects).filter((o) => o.zone === zone && o.owner === who).map((o) => g.game.g.nameOf(o));

describe('"dealt damage this turn" on a creature', () => {
  it('Fatal Blow can destroy the creature that was just damaged', () => {
    const g = new Play({ mine: ['Hill Giant'], hand: ['Shock', 'Fatal Blow'] });
    g.cast('Shock', { targets: ['Hill Giant'] }).cast('Fatal Blow', { targets: ['Hill Giant'] });
    expect(names(g, g.me, 'graveyard')).toContain('Hill Giant');
  });
});

describe('put into a graveyard from anywhere', () => {
  for (const card of ['Serra Avatar', 'Vigor', 'Worldspine Wurm', 'Dread', 'Guile']) {
    it(`${card} is shuffled back after dying`, () => {
      const g = new Play({ mine: [card], hand: ['Murder'], library: ['Island'] });
      g.cast('Murder', { targets: [card] });
      expect(names(g, g.me, 'library')).toContain(card);
    });
  }
  it('works when the card is milled', () => {
    const g = new Play({ library: ['Island', 'Serra Avatar'], hand: ["Stitcher's Supplier"] });
    g.cast("Stitcher's Supplier");
    expect(names(g, g.me, 'library')).toContain('Serra Avatar');
  });
  it('Narcomoeba comes back when milled', () => {
    const g = new Play({ library: ['Island', 'Narcomoeba'], hand: ["Stitcher's Supplier"] });
    g.cast("Stitcher's Supplier");
    expect(names(g, g.me, 'battlefield')).toContain('Narcomoeba');
  });
  it('Planar Void exiles what goes to the graveyard', () => {
    const g = new Play({ mine: ['Planar Void', 'Grizzly Bears'], hand: ['Murder'] });
    g.cast('Murder', { targets: ['Grizzly Bears'] });
    expect(names(g, g.me, 'exile').sort()).toEqual(['Grizzly Bears', 'Murder']);
  });
});

describe('a player with shroud or hexproof', () => {
  it('Gilded Light stops the player being targeted', () => {
    const g = new Play({ hand: ['Gilded Light', 'Lava Spike'] });
    g.cast('Gilded Light');
    g.cast('Lava Spike', { targets: ['me'] });
    expect(g.game.g.player(g.me).life).toBe(40);
  });
});

describe('Cloudstone Curio', () => {
  it('returns another permanent of yours that shares a type, and no other', () => {
    const g = new Play({ mine: ['Cloudstone Curio', 'Sol Ring', 'Grizzly Bears'], theirs: ['Hill Giant'], hand: ['Gray Ogre'] });
    g.cast('Gray Ogre', { cards: ['Sol Ring', 'Grizzly Bears'] });
    expect(names(g, g.me, 'hand')).toContain('Grizzly Bears');
    expect(names(g, g.me, 'battlefield')).toEqual(expect.arrayContaining(['Sol Ring', 'Gray Ogre']));
    expect(names(g, g.opp, 'battlefield')).toContain('Hill Giant');
  });
  it('does not offer an opposing creature', () => {
    const g = new Play({ mine: ['Cloudstone Curio'], theirs: ['Hill Giant'], hand: ['Gray Ogre'] });
    g.cast('Gray Ogre', { cards: ['Hill Giant'] });
    expect(names(g, g.opp, 'battlefield')).toContain('Hill Giant');
    expect(names(g, g.me, 'battlefield')).toContain('Gray Ogre');
  });
});
