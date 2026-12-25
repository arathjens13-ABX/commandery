// AGR's game, Dec 25: Franklin's Finality (Annie Joins Up). Doublers that name no trigger kind doubled nothing.
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';

const playLand = (g: Play) => (g as unknown as { take(m: (x: { type: string }) => boolean, a: object): void }).take((x) => x.type === 'playLand', {});
const cards = ['Opt', 'Shock', 'Duress', 'Opt', 'Shock', 'Duress'];

describe('trigger doublers that name no kind of trigger', () => {
  it('Annie Joins Up doubles my legendary creature', () => {
    const g = new Play({ mine: ['Annie Joins Up', 'Tatyova, Benthic Druid'], hand: ['Island'], library: cards });
    playLand(g);
    expect(g.life()).toBe(42);
    expect(g.zone('hand')).toHaveLength(2);
  });
  it("and leaves an opponent's legendary creature alone", () => {
    const g = new Play({ mine: ['Tatyova, Benthic Druid'], theirs: ['Annie Joins Up'], hand: ['Island'], library: cards });
    playLand(g);
    expect(g.life()).toBe(41);
  });
  it('a creature that is not legendary is not doubled', () => {
    const g = new Play({ mine: ['Annie Joins Up', "Soul's Attendant"], hand: ['Grizzly Bears'] });
    g.cast('Grizzly Bears', { option: /yes|gain/i });
    expect(g.life()).toBe(41);
  });
  it('Roaming Throne doubles a creature of the chosen type', () => {
    const g = new Play({ mine: ["Soul's Attendant"], hand: ['Roaming Throne', 'Grizzly Bears'] });
    g.cast('Roaming Throne', { option: /^Cleric$/ }).cast('Grizzly Bears');
    expect(g.life()).toBe(42 + 2);
  });
});

describe('how doublers add up, and whose triggers they touch', () => {
  const landfall = (mine: string[], theirs: string[] = []) => {
    const g = new Play({ mine: ['Tatyova, Benthic Druid', ...mine], theirs, hand: ['Island'], library: cards });
    playLand(g);
    return g.life() - 40;
  };
  it('two different doublers give three triggers, not four', () => {
    expect(landfall(['Annie Joins Up', 'Yarok, the Desecrated'])).toBe(3);
  });
  it('opponents\' doublers do nothing for my triggers', () => {
    for (const d of ['Annie Joins Up', 'Yarok, the Desecrated', 'Panharmonicon', 'Virtue of Knowledge']) expect([d, landfall([], [d])]).toEqual([d, 1]);
  });
  for (const [doubler, dying] of [['Teysa Karlov', 'Zulaport Cutthroat'], ['Drivnod, Carnage Dominus', 'Zulaport Cutthroat']] as const) {
    it(`${doubler} doubles my death triggers only`, () => {
      const g = new Play({ mine: [doubler, dying, 'Grizzly Bears'], hand: ['Murder'] });
      g.cast('Murder', { targets: ['Grizzly Bears'] });
      expect(g.life()).toBe(42);
      const o = new Play({ mine: [dying, 'Grizzly Bears'], theirs: [doubler], hand: ['Murder'] });
      o.cast('Murder', { targets: ['Grizzly Bears'] });
      expect(o.life()).toBe(41);
    });
  }
  it('Isshin doubles an attack trigger, once per copy of the doubling', () => {
    const g = new Play({ mine: ['Isshin, Two Heavens as One', 'Audacious Thief'], library: cards });
    g.attack(['Audacious Thief']);
    expect(g.zone('hand')).toHaveLength(2);
  });
  it('Panharmonicon plus Annie on a legendary creature entering gives three', () => {
    const h = new Play({ mine: ['Annie Joins Up', 'Panharmonicon'], hand: ['Atraxa, Grand Unifier'], library: cards });
    h.cast('Atraxa, Grand Unifier');
    expect(h.log().filter((l) => /^Atraxa, Grand Unifier triggers/.test(l))).toHaveLength(3);
  });
  it('a doubler with a condition waits for it', () => {
    const g = new Play({ mine: ['Delney, Streetwise Lookout', "Soul's Attendant"], hand: ['Grizzly Bears'] });
    g.cast('Grizzly Bears', { option: /yes|gain/i });
    expect(g.life()).toBe(42);
  });
  it('Harmonic Prodigy doubles a shaman', () => {
    const g = new Play({ mine: ['Harmonic Prodigy', 'Guttersnipe'], hand: ['Opt'], library: cards });
    g.cast('Opt');
    expect(g.life(g.opp)).toBe(36);
  });
});
