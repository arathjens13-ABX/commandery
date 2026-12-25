// Nightly "possibly does nothing" hints, hand-tested: the ones that turned out to be real.
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';

const basics = /^(Plains|Swamp|Mountain|Island|Forest)$/;
const mine = (g: Play) => g.game.g.s.battlefield.map((id) => g.game.g.s.objects[id]).filter((o) => o.controller === g.me && !basics.test(g.game.g.nameOf(o))).map((o) => g.game.g.nameOf(o));

describe('targets that depend on an earlier pick', () => {
  it('Loaming Shaman shuffles the chosen graveyard cards back', () => {
    const g = new Play({ hand: ['Loaming Shaman'], graveyard: ['Opt', 'Shock'] });
    g.cast('Loaming Shaman', { targets: ['me', 'Opt', 'Shock'] });
    expect(g.zone('graveyard')).toEqual([]);
    expect(g.zone('library')).toEqual(expect.arrayContaining(['Opt', 'Shock']));
  });
});

describe('counts that came out as zero', () => {
  it('Ferrafor makes a Saproling per counter among that player\'s creatures', () => {
    const g = new Play({ mine: ['Grizzly Bears'], hand: ['Ferrafor, Young Yew'] });
    g.counters('Grizzly Bears', { P1P1: 2 });
    g.cast('Ferrafor, Young Yew', { targets: ['me'] });
    expect(g.all('Saproling Token').length).toBe(2);
  });
  it('Herald of the Forgotten returns permanents with cycling', () => {
    const g = new Play({ hand: ['Herald of the Forgotten'], graveyard: ['Krosan Tusker', 'Architects of Will'] });
    // (Architects of Will asks for a player once it arrives)
    g.cast('Herald of the Forgotten', { targets: ['Krosan Tusker', 'Architects of Will', 'me'] });
    expect(mine(g)).toEqual(expect.arrayContaining(['Krosan Tusker', 'Architects of Will']));
  });
  it('Plagon draws for creatures with toughness above power', () => {
    const g = new Play({ mine: ['Wall of Omens'], hand: ['Plagon, Lord of the Beach'], library: ['Opt', 'Shock', 'Duress'] });
    g.cast('Plagon, Lord of the Beach');
    expect(g.zone('hand').length).toBeGreaterThanOrEqual(1);
  });
  it('Tar Fiend discards for what it devoured', () => {
    const g = new Play({ mine: ['Grizzly Bears'], hand: ['Tar Fiend'], theirHand: ['Opt', 'Shock', 'Duress'] });
    g.cast('Tar Fiend', { targets: ['opp'], cards: ['Grizzly Bears'] });
    expect(g.zone('hand', g.opp).length).toBe(2);
  });
});

describe('effects that changed nothing', () => {
  it('Reverse the Polarity can switch power and toughness', () => {
    const g = new Play({ mine: ['Craw Wurm'], hand: ['Reverse the Polarity'] });
    g.cast('Reverse the Polarity', { option: /switch/i });
    expect(g.size('Craw Wurm')).toBe('4/6');
  });
  it('Phyrexian Grimoire exiles one of the top two cards and returns the other', () => {
    const g = new Play({ mine: ['Phyrexian Grimoire'], graveyard: ['Island', 'Opt', 'Shock'] });
    g.activate('Phyrexian Grimoire', /./, { targets: ['opp'] });
    expect(g.zone('hand').length).toBe(1);
    expect(g.zone('exile').length).toBe(1);
    expect(g.zone('graveyard')).toEqual(['Island']);
  });
  it('Infinite Reflection turns the other creatures into copies', () => {
    const g = new Play({ mine: ['Serra Angel', 'Grizzly Bears', 'Hill Giant'], hand: ['Infinite Reflection'] });
    g.cast('Infinite Reflection', { targets: ['Serra Angel'] });
    expect(mine(g).filter((n) => n === 'Serra Angel').length).toBe(3);
  });
  it('a storm copy of Aeve is not legendary, so both stay', () => {
    const g = new Play({ hand: ['Shock', 'Aeve, Progenitor Ooze'] });
    g.cast('Shock', { targets: ['opp'] }).cast('Aeve, Progenitor Ooze');
    expect(g.all('Aeve, Progenitor Ooze').length).toBe(2);
  });
  it('Jennifer Walters transforms', () => {
    const g = new Play({ mine: ['Jennifer Walters'] });
    g.activate('Jennifer Walters', /transform/i);
    expect(mine(g)).toContain('The Sensational She-Hulk');
  });
});

describe('costs that were never offered or paid', () => {
  it('Phyrexian Devourer grows by the exiled card\'s mana value', () => {
    const g = new Play({ mine: ['Phyrexian Devourer'], library: ['Serra Angel'] });
    g.activate('Phyrexian Devourer');
    expect(g.find('Phyrexian Devourer').counters.P1P1).toBe(5);
  });
  it('Campsite Cuisine asks how many Foods to sacrifice', () => {
    const g = new Play({ hand: ['Campsite Cuisine'] });
    g.cast('Campsite Cuisine');
    expect(g.log().join('\n')).not.toMatch(/does nothing/);
  });
  it('Screams from Within returns itself when its creature dies', () => {
    const g = new Play({ mine: ['Hill Giant', 'Grizzly Bears'], hand: ['Screams from Within', 'Murder'] });
    g.cast('Screams from Within', { targets: ['Grizzly Bears'] }).cast('Murder', { targets: ['Grizzly Bears'] });
    expect(mine(g)).toContain('Screams from Within');
  });
});

describe('more of the same causes', () => {
  it('Nyssa sacrifices artifacts, then taps and draws that many', () => {
    const g = new Play({ mine: ['Nyssa of Traken', 'Sol Ring', 'Mind Stone'], theirs: ['Hill Giant', 'Grizzly Bears'], library: ['Opt', 'Shock', 'Duress'] });
    g.attack(['Nyssa of Traken'], undefined, { option: /X = 2|yes/i, targets: ['Hill Giant', 'Grizzly Bears'], cards: ['Sol Ring', 'Mind Stone'] });
    expect(g.zone('graveyard')).toEqual(expect.arrayContaining(['Sol Ring', 'Mind Stone']));
    expect(g.zone('hand').length).toBeGreaterThanOrEqual(2);
    expect(g.find('Hill Giant', g.opp).tapped).toBe(true);
  });
  it('Herigast can exile the whole hand to draw three', () => {
    const g = new Play({ hand: ['Herigast, Erupting Nullkite', 'Opt'], library: ['Shock', 'Duress', 'Island'] });
    g.cast('Herigast, Erupting Nullkite');
    expect(g.zone('exile')).toContain('Opt');
    expect(g.zone('hand').length).toBe(3);
  });
  it('The Creation of Avacyn turns the card up and costs its mana value', () => {
    const g = new Play({ hand: ['The Creation of Avacyn'], library: ['Island', 'Island', 'Serra Angel'] });
    g.cast('The Creation of Avacyn', { cards: ['Serra Angel'] }).toMyNextTurn();
    expect(g.life()).toBe(35);
  });
});
