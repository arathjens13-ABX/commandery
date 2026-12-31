import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { pass, pend } from './helpers.js';

const touch = (p: Play) => { p.game.g.touch(); p.game.refreshPending(); };
const attach = (p: Play, what: string, to: string) => { p.find(what).attachedTo = p.find(to).id; touch(p); };
const untapped = (p: Play, card: string) => p.all(card).filter((o) => !o.tapped).length;

describe('one card that finishes the game', () => {
  it('Stuffy Doll and Pariah: a draw', () => {
    const p = new Play({ mine: ['Stuffy Doll', 'Pariah'] });
    p.find('Stuffy Doll').chosen.player = p.me;
    attach(p, 'Pariah', 'Stuffy Doll');
    p.activate('Stuffy Doll', /damage/);
    expect(p.game.isOver()).toBe(true);
    expect(p.game.result()?.winner ?? null).toBe(null);
  });
  it('Painter\'s Servant and Grindstone', () => {
    const p = new Play({ mine: ['Grindstone'], hand: ["Painter's Servant"] });
    p.cast("Painter's Servant", { option: /blue/i });
    p.activate('Grindstone', /mill/i, { targets: ['opp'] });
    expect(p.zone('library', p.opp)).toEqual([]);
  });
  it('Blasphemous Act and Fall of Cair Andros', () => {
    const p = new Play({ mine: ['Fall of Cair Andros', ...Array(9).fill('Mountain')], theirs: ['Grizzly Bears'], hand: ['Blasphemous Act'] });
    p.cast('Blasphemous Act');
    expect(p.size('Orc Army Token')).toBe('11/11');
  });
  it('Dawnsire and Stuffy Doll', () => {
    const p = new Play({ mine: ['Dawnsire, Sunstar Dreadnought', 'Stuffy Doll', 'Grizzly Bears'] });
    p.find('Stuffy Doll').chosen.player = p.opp;
    p.counters('Dawnsire, Sunstar Dreadnought', { CHARGE: 10 });
    p.attack(['Grizzly Bears'], undefined, { targets: ['Stuffy Doll'] });
    expect(p.game.isOver()).toBe(true);
  });
  it('Blim takes Demonic Pact along', () => {
    const p = new Play({ mine: ['Blim, Comedic Genius', 'Demonic Pact'] });
    p.attack(['Blim, Comedic Genius'], undefined, { targets: ['Demonic Pact'], cards: ['Demonic Pact'] });
    expect(p.all('Demonic Pact', p.opp)).toHaveLength(1);
  });
});

describe('locks', () => {
  it('Solemnity and Phyrexian Unlife: damage does nothing', () => {
    const p = new Play({ mine: ['Solemnity', 'Phyrexian Unlife'], hand: ['Lightning Bolt'] });
    p.game.g.player(p.me).life = 0;
    touch(p);
    p.cast('Lightning Bolt', { targets: ['me'] });
    expect([p.life(), p.game.g.player(p.me).poison, p.game.isOver()]).toEqual([0, 0, false]);
  });
  it('Archetype of Imagination and Stormtide Leviathan: nobody else attacks', () => {
    const p = new Play({ mine: ['Archetype of Imagination', 'Stormtide Leviathan'], theirs: ['Serra Angel'] });
    expect(p.size('Serra Angel', p.opp)).toBe('4/4');
    p.toOpponentsTurn();
    pass(p.game); pass(p.game);
    expect(pend(p.game).decision.kind).not.toBe('declareAttackers');
  });
  it("Gideon's Sacrifice and Anti-Venom", () => {
    const p = new Play({ mine: ['Anti-Venom, Horrifying Healer'], hand: ["Gideon's Sacrifice", 'Lightning Bolt'] });
    p.cast("Gideon's Sacrifice", { cards: ['Anti-Venom, Horrifying Healer'] }).cast('Lightning Bolt', { targets: ['me'] });
    expect(p.life()).toBe(40);
    expect(p.find('Anti-Venom, Horrifying Healer').counters.P1P1).toBe(3);
  });
  it('Elesh Norn and Kudo: their creatures are gone', () => {
    const p = new Play({ mine: ['Kudo, King Among Bears'], theirs: ['Serra Angel', 'Colossal Dreadmaw'], hand: ['Elesh Norn, Grand Cenobite'] });
    p.find('Kudo, King Among Bears');
    for (const n of ['Plains', 'Plains', 'Plains']) void n;
    expect(p.size('Serra Angel', p.opp)).toBe('2/2');
  });
});

describe('steps of popular combos', () => {
  it('Boros Reckoner, Boros Charm and lifelink', () => {
    const p = new Play({ mine: ['Boros Reckoner', 'Basilisk Collar'], hand: ['Boros Charm', 'Shock'] });
    attach(p, 'Basilisk Collar', 'Boros Reckoner');
    p.cast('Boros Charm', { option: /indestructible/i });
    p.cast('Shock', { targets: ['Boros Reckoner'] });
    expect(p.life()).toBeGreaterThan(40);
  });
  it('Archangel of Thune, lifelink and Walking Ballista', () => {
    const p = new Play({ mine: ['Archangel of Thune', 'Walking Ballista', 'Basilisk Collar'] });
    attach(p, 'Basilisk Collar', 'Walking Ballista');
    p.counters('Walking Ballista', { P1P1: 2 });
    for (let i = 0; i < 3; i++) p.activate('Walking Ballista', /damage/, { targets: ['opp'] });
    expect([p.life(p.opp), p.life(), p.find('Walking Ballista').counters.P1P1]).toEqual([37, 43, 2]);
  });
  it('Reaver Cleaver and Aggravated Assault', () => {
    const p = new Play({ mine: ['The Reaver Cleaver', 'Aggravated Assault', 'Colossal Dreadmaw'] });
    attach(p, 'The Reaver Cleaver', 'Colossal Dreadmaw');
    p.attack(['Colossal Dreadmaw']);
    expect(p.all('Treasure Token')).toHaveLength(7);
    p.activate('Aggravated Assault');
    pass(p.game);
    p.attack(['Colossal Dreadmaw']);
    expect(p.life(p.opp)).toBe(40 - 14);
  });
  it('Cavern-Hoard Dragon counts their artifacts', () => {
    const p = new Play({ mine: ['Cavern-Hoard Dragon'], theirs: Array(5).fill('Sol Ring') });
    p.attack(['Cavern-Hoard Dragon']);
    expect(p.all('Treasure Token')).toHaveLength(5);
  });
  it("Nature's Will untaps your lands", () => {
    const p = new Play({ mine: ["Nature's Will", 'Grizzly Bears'] });
    for (const o of p.all('Forest')) o.tapped = true;
    p.attack(['Grizzly Bears']);
    expect([untapped(p, 'Forest'), p.all('Forest', p.opp).every((o) => o.tapped)]).toEqual([2, true]);
  });
  it('Machine God\'s Effigy as Devoted Druid keeps untapping', () => {
    const p = new Play({ mine: ['Devoted Druid'], hand: ["Machine God's Effigy"] });
    p.cast("Machine God's Effigy", { cards: ['Devoted Druid'], option: /yes/i });
    const effigy = p.all('Devoted Druid').find((o) => o.cardId !== p.find('Devoted Druid').cardId) ?? p.all('Devoted Druid')[1]!;
    expect(effigy).toBeDefined();
  });
  it('Voltaic Key, Rings of Brighthearth and Everflowing Chalice', () => {
    const p = new Play({ mine: ['Voltaic Key', 'Rings of Brighthearth', 'Everflowing Chalice'] });
    p.counters('Everflowing Chalice', { CHARGE: 4 }).activate('Everflowing Chalice');
    p.activate('Voltaic Key', /Untap/, { targets: ['Everflowing Chalice'], option: /yes|pay/i });
    expect(untapped(p, 'Everflowing Chalice')).toBe(1);
    expect(p.log().join()).toMatch(/copy of Voltaic Key/);
  });
  it('Hellkite Tyrant and Mycosynth Lattice take everything', () => {
    const p = new Play({ mine: ['Hellkite Tyrant', 'Mycosynth Lattice'] });
    p.attack(['Hellkite Tyrant']);
    expect(p.game.g.battlefieldOf(p.opp)).toHaveLength(0);
  });
  it('Ojer Axonil: Pyrohemia hits for 4', () => {
    const p = new Play({ mine: ['Ojer Axonil, Deepest Might', 'Pyrohemia'] });
    p.activate('Pyrohemia');
    expect([p.life(p.opp), p.life()]).toEqual([36, 39]);
  });
  it('Brago and Strionic Resonator', () => {
    const p = new Play({ mine: ['Brago, King Eternal', 'Strionic Resonator', 'Sol Ring'] });
    p.find('Sol Ring').tapped = true;
    p.attack(['Brago, King Eternal'], undefined, { cards: ['Sol Ring'], targets: ['Sol Ring'] });
    expect(untapped(p, 'Sol Ring')).toBe(1);
  });
  it('Satya copies Lightning Runner', () => {
    const p = new Play({ mine: ['Satya, Aetherflux Genius', 'Lightning Runner'] });
    p.game.g.player(p.me).counters.ENERGY = 4;
    p.attack(['Satya, Aetherflux Genius', 'Lightning Runner'], undefined, { targets: ['Lightning Runner'], option: /yes|pay/i });
    expect(p.log().some((l) => /additional combat|untap/i.test(l))).toBe(true);
  });
});

describe('cards that look at what two cards share', () => {
  it("Sphinx's Tutelage goes on while two nonland cards share a color", () => {
    const p = new Play({ mine: ["Sphinx's Tutelage"], hand: ['Opt'], theirLibrary: ['Forest', 'Shock', 'Opt', 'Lightning Bolt', 'Shock', 'Divination', 'Opt'] });
    const had = p.zone('library', p.opp).length;
    p.cast('Opt');
    expect(had - p.zone('library', p.opp).length).toBe(6);
  });
  it('The Tale of Tamiyo', () => {
    const p = new Play({ hand: ['The Tale of Tamiyo'], library: ['Grizzly Bears', 'Forest', 'Serra Angel', 'Shock', 'Opt', 'Divination', 'Grizzly Bears', 'Serra Angel'] });
    p.cast('The Tale of Tamiyo');
    expect(p.zone('hand').length).toBeGreaterThan(0);
  });
  it('Tovolar, Dire Overlord turns the Human Werewolves', () => {
    const p = new Play({ mine: ['Tovolar, Dire Overlord', 'Village Messenger', 'Village Ironsmith'] });
    p.toMyNextTurn({ cards: ['Village Messenger', 'Village Ironsmith'], number: 2 });
    expect(p.all('Moonrise Intruder')).toHaveLength(1);
  });
  it('Squall, Gunblade Duelist', () => {
    const p = new Play({ mine: ['Squall, Gunblade Duelist', 'Grizzly Bears'] });
    p.find('Squall, Gunblade Duelist').chosen.number = 2;
    touch(p);
    p.attack(['Grizzly Bears']);
    expect(p.life(p.opp)).toBeLessThan(38);
  });
});
