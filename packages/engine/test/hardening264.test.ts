// Batch 264: more popular commanders, played through real turns (test/play.ts).
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';

describe('copies', () => {
  it('Arna copies the Equipment on an attacking creature', () => {
    const p = new Play({ mine: ['Arna Kennerüd, Skycaptain', 'Bonesplitter'] });
    p.activate('Bonesplitter', /./, { targets: ['Arna Kennerüd, Skycaptain'] }).attack(['Arna Kennerüd, Skycaptain']);
    expect(p.all('Bonesplitter')).toHaveLength(2);
    expect(p.size('Arna Kennerüd, Skycaptain')).toBe('8/4');
  });
  it('Tawnos copies nothing when no token is chosen', () => {
    const p = new Play({ mine: ['Tawnos, Solemn Survivor'] });
    p.activate('Tawnos, Solemn Survivor', /mill/i);
    expect(p.all('Tawnos, Solemn Survivor')).toHaveLength(1);
    expect(p.log().some((l) => /token copy/.test(l))).toBe(false);
    expect(p.zone('graveyard')).toHaveLength(2);
  });
});

describe('goad', () => {
  it('Rendmaw goads every Bird, its own controller\'s too', () => {
    const p = new Play({ mine: ['Rendmaw, Creaking Nest'], hand: ['Ornithopter'] });
    p.cast('Ornithopter');
    const goaded = p.game.g.s.effects.filter((e) => e.mods.goadedBy).flatMap((e) => e.objs ?? []);
    expect(goaded).toEqual(expect.arrayContaining([p.find('Bird Token').id, p.find('Bird Token', p.opp).id]));
  });
});

describe('values and replacements', () => {
  it('Toxrill shrinks creatures by their own slime counters', () => {
    const p = new Play({ mine: ['Toxrill, the Corrosive'], theirs: ['Hill Giant', 'Memnite'] });
    p.toOpponentsTurn();
    expect(p.size('Hill Giant', p.opp)).toBe('2/2');
    expect(p.all('Memnite', p.opp)).toHaveLength(0);
    expect(p.all('Slug Token')).toHaveLength(1);
  });
  it('Jinnie Fay offers Cats or Dogs instead', () => {
    const cats = new Play({ mine: ["Jinnie Fay, Jetmir's Second"], hand: ['Raise the Alarm'] }).cast('Raise the Alarm', { option: /cat/i });
    expect(cats.all('Cat Token')).toHaveLength(2);
    const plain = new Play({ mine: ["Jinnie Fay, Jetmir's Second"], hand: ['Raise the Alarm'] }).cast('Raise the Alarm', { option: /original/i });
    expect(plain.all('Soldier Token')).toHaveLength(2);
  });
  it('Farideh looks at the highest die', () => {
    const p = new Play({ mine: ["Farideh, Devil's Chosen"], hand: ['Contact Other Plane'] });
    p.cast('Contact Other Plane');
    expect(p.log().some((l) => /manually/.test(l))).toBe(false);
  });
});

describe('dice, cascade and trigger order', () => {
  it('a die without a printed number of sides has six', () => {
    for (let i = 0; i < 6; i++) {
      const p = new Play({ mine: ['Mr. House, President and CEO'], library: Array(i + 1).fill('Opt') });
      p.activate('Mr. House, President and CEO', /six-sided/i);
      const roll = p.log().find((l) => /rolls a d/.test(l));
      expect(roll).toMatch(/rolls a d6: [1-6]\b/);
    }
  });
  it('Averna puts an exiled land onto the battlefield tapped', () => {
    const p = new Play({ mine: ['Averna, the Chaos Bloom'], hand: ['Shardless Agent'], library: ['Opt', 'Tundra'] });
    p.cast('Shardless Agent', { option: /yes/i, cards: ['Tundra'] });
    expect(p.find('Tundra').tapped).toBe(true);
    expect(p.zone('graveyard')).toContain('Opt');
  });
  it("Hero of Bladehold's battle cry counts the new Soldiers", () => {
    const p = new Play({ mine: ['Hero of Bladehold'] }).attack(['Hero of Bladehold']);
    expect(p.life(p.opp)).toBe(40 - 3 - 4);
  });
});

describe('Auras that enter without being cast', () => {
  it('Zur: the player chooses what the found Aura enchants', () => {
    const p = new Play({ mine: ['Zur the Enchanter', 'Hill Giant'], library: ['Rancor'] });
    p.attack(['Zur the Enchanter'], undefined, { option: /yes/i, cards: ['Rancor', 'Hill Giant'] });
    expect(p.size('Hill Giant')).toBe('5/3');
  });
  it('Replenish: a curse goes on a player, and an Aura with nothing to enchant stays in the graveyard', () => {
    const p = new Play({ mine: [], hand: ['Replenish'], graveyard: ['Curse of Opulence', 'Rancor'] }).cast('Replenish', { option: /P2/ });
    expect(p.find('Curse of Opulence').attachedTo).toBe(p.opp);
    expect(p.zone('graveyard').sort()).toEqual(['Rancor', 'Replenish']);
  });
  it('Copy Enchantment copying an Aura enchants something', () => {
    const p = new Play({ mine: ['Hill Giant', 'Memnite'], hand: ['Rancor', 'Copy Enchantment'] });
    p.cast('Rancor', { targets: ['Hill Giant'] }).cast('Copy Enchantment', { option: /yes/i, cards: ['Rancor', 'Memnite'] });
    expect(p.size('Memnite')).toBe('3/1');
    expect(p.size('Hill Giant')).toBe('5/3');
  });
});
