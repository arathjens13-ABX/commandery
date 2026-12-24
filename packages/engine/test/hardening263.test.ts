// Batch 263: what playing popular commanders with their usual cards turned up.
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';

describe('tokens enter like any other permanent', () => {
  it('Giada gives an Angel token its counters', () => {
    const p = new Play({ mine: ['Giada, Font of Hope'], hand: ['Serra the Benevolent'] });
    p.cast('Serra the Benevolent').counters('Serra the Benevolent', { LOYALTY: 6 }).activate('Serra the Benevolent', /4\/4/);
    expect(p.size('Angel Token')).toBe('5/5');
  });
  it('Blind Obedience makes the opponent\'s creature tokens enter tapped', () => {
    const p = new Play({ mine: ['Blind Obedience'], theirs: ['Grave Titan'], hand: ['Beast Within'] });
    p.cast('Beast Within', { targets: ['Grave Titan'] });
    expect(p.find('Beast Token', p.opp).tapped).toBe(true);
  });
  it('a token copy of Triskelion enters with its counters, doubled by Doubling Season', () => {
    const p = new Play({ mine: ['Doubling Season', 'Triskelion'], hand: ['Quasiduplicate'] });
    p.cast('Quasiduplicate', { targets: ['Triskelion'] });
    expect(p.all('Triskelion').filter((o) => o.isToken).map((o) => o.counters.P1P1)).toEqual([6, 6]);
  });
});

describe('replacements that stack', () => {
  it('"plus that many" comes before doubling: Chatterfang with Parallel Lives', () => {
    const p = new Play({ mine: ['Chatterfang, Squirrel General', 'Parallel Lives'], hand: ['Raise the Alarm'] });
    p.cast('Raise the Alarm');
    expect([p.all('Soldier Token').length, p.all('Squirrel Token').length]).toEqual([4, 4]);
  });
  it('damage is tripled before Torbran adds 2', () => {
    const p = new Play({ mine: ['Torbran, Thane of Red Fell', 'Fiery Emancipation'], hand: ['Shock'] });
    p.cast('Shock', { targets: ['opp'] });
    expect(p.life(p.opp)).toBe(32);
  });
  it('proliferating twice triggers "whenever you proliferate" twice', () => {
    const p = new Play({ mine: ['Ezuri, Stalker of Spheres', 'Contagion Engine', 'Walking Ballista'] }).counters('Walking Ballista', { P1P1: 1 });
    p.activate('Contagion Engine');
    expect(p.find('Walking Ballista').counters.P1P1).toBe(3);
    expect(p.zone('hand')).toHaveLength(2);
  });
});

describe('sacrifices made at the same time', () => {
  it('Mayhem Devil sees its own sacrifice and the other player\'s', () => {
    const p = new Play({ mine: ['Mayhem Devil'], theirs: ['Hill Giant'], hand: ['Innocent Blood'] });
    p.cast('Innocent Blood', { targets: ['opp'] });
    expect(p.life(p.opp)).toBe(38);
  });
  it('Tergrid takes what was sacrificed along with it', () => {
    const p = new Play({ mine: ['Tergrid, God of Fright'], theirs: ['Hill Giant'], hand: ['Innocent Blood'] });
    p.cast('Innocent Blood');
    expect(p.all('Hill Giant')).toHaveLength(1);
  });
});

describe('"dealt damage this turn by a ... you controlled"', () => {
  it('Shelob copies what it killed as a Food', () => {
    const p = new Play({ mine: ['Shelob, Child of Ungoliant'], theirs: ['Hill Giant'], hand: ['Prey Upon'] });
    p.cast('Prey Upon', { targets: ['Shelob, Child of Ungoliant', 'Hill Giant'] });
    expect(p.find('Hill Giant').isToken).toBe(true);
  });
  it('Shelob ignores damage from something that is not a Spider', () => {
    const p = new Play({ mine: ['Shelob, Child of Ungoliant'], theirs: ['Hill Giant'], hand: ['Lightning Bolt'] });
    p.cast('Lightning Bolt', { targets: ['Hill Giant'] });
    expect(p.all('Hill Giant')).toHaveLength(0);
  });
  it('Aegar draws for excess damage from a spell', () => {
    const p = new Play({ mine: ['Aegar, the Freezing Flame'], theirs: ['Grizzly Bears'], hand: ['Lightning Bolt'] });
    p.cast('Lightning Bolt', { targets: ['Grizzly Bears'] });
    expect(p.zone('hand')).toHaveLength(1);
  });
});

describe('shuffled into a library', () => {
  it('Chaos Warp does not leave the permanent on top', () => {
    const p = new Play({ theirs: ['Grave Titan'], hand: ['Chaos Warp'] });
    p.cast('Chaos Warp', { targets: ['Grave Titan'] });
    expect(p.all('Grave Titan', p.opp)).toHaveLength(0);
    expect(p.zone('library', p.opp)).toContain('Grave Titan');
  });
  it('Blightsteel Colossus is shuffled in instead of dying', () => {
    const p = new Play({ mine: ['Blightsteel Colossus', "Ashnod's Altar"] });
    p.activate("Ashnod's Altar", /./, { cards: ['Blightsteel Colossus'] });
    expect(p.zone('library')).toContain('Blightsteel Colossus');
    expect(p.zone('library').at(-1)).not.toBe('Blightsteel Colossus');
  });
});

describe('moments and messages', () => {
  it('ninjutsu is offered after blocks without setting a stop', () => {
    const p = new Play({ mine: ['Ornithopter'], hand: ['Ingenious Infiltrator'] });
    p.attack(['Ornithopter'], /ninjutsu/i);
    expect(p.all('Ingenious Infiltrator')).toHaveLength(1);
    expect(p.zone('hand')).toContain('Ornithopter');
  });
  it('a delayed trigger keeps the name of a source that was sacrificed', () => {
    const p = new Play({ mine: ["Mishra's Bauble"] });
    p.activate("Mishra's Bauble", /./, { targets: ['opp'] }).toOpponentsTurn();
    expect(p.log().some((l) => /^Mishra's Bauble triggers: Draw a card/.test(l))).toBe(true);
    expect(p.zone('hand')).toHaveLength(1);
  });
  it('a modal trigger says which mode was chosen', () => {
    const p = new Play({ hand: ['Deceiver Exarch'] });
    p.cast('Deceiver Exarch', { option: /untap/i, targets: ['Forest'] });
    expect(p.log().some((l) => /When Deceiver Exarch enters, untap target permanent you control/.test(l))).toBe(true);
  });
});

describe('Auras on a card in a graveyard', () => {
  it('Animate Dead brings the creature back, shrinks it, and takes it along when it leaves', () => {
    const p = new Play({ hand: ['Animate Dead', 'Disenchant'], graveyard: ['Grave Titan'] });
    p.cast('Animate Dead', { targets: ['Grave Titan'] });
    expect(p.size('Grave Titan')).toBe('5/6');
    expect(p.find('Animate Dead').attachedTo).toBe(p.find('Grave Titan').id);
    p.cast('Disenchant', { targets: ['Animate Dead'] });
    expect(p.all('Grave Titan')).toHaveLength(0);
    expect(p.zone('graveyard')).toEqual(expect.arrayContaining(['Grave Titan', 'Animate Dead']));
  });
  it("Animate Dead takes a creature from the opponent's graveyard", () => {
    const p = new Play({ hand: ['Animate Dead', 'Doom Blade'], theirs: ['Serra Angel'] });
    p.cast('Doom Blade', { targets: ['Serra Angel'] }).cast('Animate Dead', { targets: ['Serra Angel'] });
    expect(p.size('Serra Angel')).toBe('3/4');
  });
  it('Dance of the Dead returns it tapped with +1/+1', () => {
    const p = new Play({ hand: ['Dance of the Dead'], graveyard: ['Serra Angel'] });
    p.cast('Dance of the Dead', { targets: ['Serra Angel'] });
    expect(p.size('Serra Angel')).toBe('5/5');
    expect(p.find('Serra Angel').tapped).toBe(true);
  });
  it('Spellweaver Volute stays on an instant card in a graveyard', () => {
    const p = new Play({ hand: ['Spellweaver Volute'], graveyard: ['Lightning Bolt'] });
    p.cast('Spellweaver Volute', { targets: ['Lightning Bolt'] });
    expect(p.all('Spellweaver Volute')).toHaveLength(1);
  });
});

describe('what players are told', () => {
  it('a search for a kind of card shows what was found; a search for any card does not', () => {
    const shown = (card: string) => {
      const p = new Play({ hand: [card], library: ['Serra Angel', 'Grizzly Bears'] });
      return p.cast(card, { cards: ['Serra Angel'] }).log().some((l) => /reveals Serra Angel/.test(l));
    };
    expect(shown("Eladamri's Call")).toBe(true);
    expect(shown('Worldly Tutor')).toBe(true);
    expect(shown('Demonic Tutor')).toBe(false);
  });
  it('a modal ability is named by its modes', () => {
    const p = new Play({ mine: ["Umezawa's Jitte"] });
    p.counters("Umezawa's Jitte", { CHARGE: 1 }).activate("Umezawa's Jitte", /gain 2 life/i, { option: /gain 2 life/i });
    expect(p.life()).toBe(42);
    expect(p.log().some((l) => /activates Umezawa's Jitte: You gain 2 life/i.test(l))).toBe(true);
  });
  it('Sneak Attack says what will happen at the end step', () => {
    const p = new Play({ mine: ['Sneak Attack'], hand: ['Serra Angel'] });
    p.activate('Sneak Attack', /./, { cards: ['Serra Angel'] }).toOpponentsTurn();
    expect(p.log().some((l) => /Sneak Attack triggers: At the beginning of the next end step, sacrifice Serra Angel/.test(l))).toBe(true);
    expect(p.zone('graveyard')).toContain('Serra Angel');
  });
});
