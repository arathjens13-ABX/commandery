// Batch 265: "instead" effects, counters removed as a cost of an effect, card settings the engine used to skip, and
// "reveal cards until you reveal ...", played through real turns (test/play.ts).
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';

describe('instead of gaining, losing or taking damage', () => {
  it('Soul-Scar Mage turns noncombat damage into -1/-1 counters', () => {
    const p = new Play({ mine: ['Soul-Scar Mage'], theirs: ['Hill Giant'], hand: ['Shock'] }).cast('Shock', { targets: ['Hill Giant'] });
    expect(p.size('Hill Giant', p.opp)).toBe('1/1');
    expect(p.find('Hill Giant', p.opp).counters.M1M1).toBe(2);
  });
  it('Phytohydra grows instead of taking damage', () => {
    const p = new Play({ mine: ['Phytohydra'], hand: ['Shock'] }).cast('Shock', { targets: ['Phytohydra'] });
    expect(p.find('Phytohydra').counters.P1P1).toBe(2);
    expect(p.find('Phytohydra').damage).toBe(0);
  });
  it('Tainted Remedy turns an opponent\'s life gain into loss', () => {
    const p = new Play({ mine: ['Tainted Remedy'], hand: ['Healing Salve'] }).cast('Healing Salve', { targets: ['opp'], option: /gain/i });
    expect(p.life(p.opp)).toBe(37);
  });
  it('Exquisite Archangel saves you once', () => {
    const p = new Play({ mine: ['Exquisite Archangel'], hand: ['Lava Spike'] });
    p.game.g.player(p.me).life = 2;
    p.cast('Lava Spike', { targets: ['me'] });
    expect(p.life()).toBe(40);
    expect(p.zone('exile')).toContain('Exquisite Archangel');
  });
});

describe('reveal cards until you reveal', () => {
  it('Goblin Charbelcher sees the land it stopped at', () => {
    const board = (land: string) => new Play({ mine: ['Goblin Charbelcher'], library: [land, 'Hill Giant', 'Memnite'] }).activate('Goblin Charbelcher', /./, { targets: ['opp'] });
    const plain = board('Island'), doubled = board('Mountain');
    expect(plain.life(plain.opp)).toBe(38);
    expect(doubled.life(doubled.opp)).toBe(36);
  });
  it('Mind Funeral puts the lands into the graveyard too', () => {
    const p = new Play({ hand: ['Mind Funeral'], theirLibrary: ['Island', 'Forest', 'Forest', 'Memnite', 'Swamp', 'Shock'] }).cast('Mind Funeral', { targets: ['opp'] });
    expect([...p.zone('graveyard', p.opp)].sort()).toEqual(['Forest', 'Forest', 'Island', 'Memnite', 'Shock', 'Swamp']);
  });
  it('Madcap Experiment counts the artifact, Spoils of the Vault not the named card', () => {
    const mad = new Play({ hand: ['Madcap Experiment'], library: ['Sol Ring', 'Island', 'Hill Giant'] }).cast('Madcap Experiment');
    expect(mad.life()).toBe(37);
    const spoils = new Play({ hand: ['Spoils of the Vault'], library: ['Island', 'Memnite'] }).cast('Spoils of the Vault', { option: /^Island$/ });
    expect(spoils.life()).toBe(39);
    expect(spoils.zone('hand')).toEqual(['Island']);
  });
  it('Codie still lets you cast the card it found', () => {
    const p = new Play({ mine: ['Codie, Vociferous Codex'], hand: ['Concentrate'], library: ['Forest', 'Forest', 'Forest', 'Lightning Bolt', 'Island', 'Hill Giant'] });
    p.activate('Codie, Vociferous Codex', /add/i).cast('Concentrate').cast('Lightning Bolt', { targets: ['opp'] });
    expect(p.life(p.opp)).toBe(37);
  });
  it('Guff Rewrites History gives each player a new card to cast', () => {
    const p = new Play({ mine: ['Hill Giant'], theirs: ['Memnite'], hand: ['Guff Rewrites History'] }).cast('Guff Rewrites History', { targets: ['Hill Giant', 'Memnite'] });
    expect(p.log().filter((l) => /is put into exile/.test(l))).toHaveLength(2);
  });
});

describe('card settings that used to be skipped', () => {
  it('Saproling Burst\'s token counts the counters on Saproling Burst', () => {
    const p = new Play({ hand: ['Saproling Burst'] }).cast('Saproling Burst').activate('Saproling Burst');
    expect(p.size('Saproling Token')).toBe('6/6');
  });
  it('Gutter Grime\'s Ooze is as big as its slime counters', () => {
    const p = new Play({ mine: ['Gutter Grime', 'Hill Giant'], hand: ['Doom Blade'] }).cast('Doom Blade', { targets: ['Hill Giant'] });
    expect(p.size('Ooze Token')).toBe('1/1');
  });
  it('Wall of Stolen Identity keeps the copied creature tapped', () => {
    const p = new Play({ hand: ['Wall of Stolen Identity'], theirs: ['Hill Giant'] }).cast('Wall of Stolen Identity', { option: /yes|copy/i, cards: ['Hill Giant'] });
    expect(p.find('Hill Giant', p.opp).tapped).toBe(true);
    p.toOpponentsTurn();
    expect(p.find('Hill Giant', p.opp).tapped).toBe(true);
  });
  it('Arena makes the two creatures fight', () => {
    const p = new Play({ mine: ['Arena', 'Hill Giant'], theirs: ['Memnite'] }).activate('Arena', /tap target/i, { targets: ['Hill Giant', 'Memnite'] });
    expect(p.zone('graveyard', p.opp)).toEqual(['Memnite']);
    expect(p.find('Hill Giant').damage).toBe(1);
  });
  it('Yennett draws only when the card wasn\'t cast', () => {
    const odd = new Play({ mine: ['Yennett, Cryptic Sovereign'], library: ['Forest', 'Forest', 'Divination'] }).attack(['Yennett, Cryptic Sovereign'], undefined, { option: /yes|cast/i });
    expect(odd.zone('graveyard')).toContain('Divination');
    expect(odd.zone('hand')).toHaveLength(2);
    const even = new Play({ mine: ['Yennett, Cryptic Sovereign'], library: ['Grizzly Bears'] }).attack(['Yennett, Cryptic Sovereign']);
    expect(even.zone('hand')).toEqual(['Grizzly Bears']);
  });
  it('Living Lore keeps the exiled card in mind', () => {
    const p = new Play({ hand: ['Living Lore'], graveyard: ['Divination'] }).cast('Living Lore', { cards: ['Divination'] });
    expect(p.size('Living Lore')).toBe('3/3');
  });
  it('Grimdancer gets two different counters', () => {
    const p = new Play({ hand: ['Grimdancer'] }).cast('Grimdancer');
    expect(Object.values(p.find('Grimdancer').counters)).toEqual([1, 1]);
  });
  it('Forgotten Ancient moves its counters onto other creatures', () => {
    const p = new Play({ mine: ['Forgotten Ancient', 'Hill Giant', 'Memnite'] }).counters('Forgotten Ancient', { P1P1: 3 });
    p.toMyNextTurn({ cards: ['Hill Giant'], option: /yes|^2$/i });
    expect(p.find('Hill Giant').counters.P1P1).toBe(2);
    expect(p.find('Forgotten Ancient').counters.P1P1).toBe(1);
  });
});
