// "Choose a creature type / color / player": bots answer with what suits their own deck and board, or hurts the other side most.
import { describe, expect, it } from 'vitest';
import type { PlayerId } from '@commandery/shared';
import { botRespond } from '../src/bot.js';
import { createCardObject } from '../src/ops.js';
import { c } from './boardSetup.js';
import { Play } from './play.js';
import { loadPrecons } from '../src/tools/shared.js';

const ELVES = ['Llanowar Elves', 'Elvish Mystic', 'Elvish Archdruid', 'Fyndhorn Elves'];
const GOBLINS = ['Goblin Piker', 'Raging Goblin', 'Goblin Chieftain'];
const on = (p: Play, name: string) => p.game.g.battlefieldOf(p.me).find((o) => p.game.g.nameOf(o) === name)!.chosen;
const said = (p: Play) => p.game.view(p.me).log.flatMap((e) => (e.choice ? [e.choice.type] : []));
const inPlay = (p: Play, who: PlayerId) => p.game.g.battlefieldOf(who).map((o) => p.game.g.nameOf(o));

describe('creature types', () => {
  it.each(["Vanquisher's Banner", "Urza's Incubator", 'Metallic Mimic', "Herald's Horn", 'Door of Destinies', 'Kindred Discovery', 'Patchwork Banner'])('%s: the type the deck is built on, even with nothing in play yet', (name) => {
    expect(on(new Play({ hand: [name], library: [...ELVES, 'Goblin Piker'] }).cast(name), name).type).toBe('Elf');
    expect(on(new Play({ hand: [name], library: [...GOBLINS, 'Llanowar Elves'], theirs: ELVES }).cast(name), name).type).toBe('Goblin');
  });
  it.each([['Hakbal of the Surging Soul', 'Merfolk'], ['Jirina Kudro', 'Human']])('the %s preset deck names %s for its lands and Reflections of Littjara', (leader, type) => {
    const deck = loadPrecons().find((d) => d.commanders.includes(leader))!.cards.map((x) => x.name);
    for (const land of ['Unclaimed Territory', 'Secluded Courtyard']) {
      const p = new Play({ hand: [land], library: deck });
      (p as unknown as { take(m: (a: { label: string }) => boolean, a: object): Play }).take((a) => a.label.includes(land), {});
      expect(on(p, land).type).toBe(type);
    }
    expect(on(new Play({ hand: ['Reflections of Littjara'], library: deck }).cast('Reflections of Littjara'), 'Reflections of Littjara').type).toBe(type);
  });
  it('a type the deck asks for by name counts for more than one its creatures happen to share', () => {
    const p = new Play({ hand: ["Vanquisher's Banner"], library: ['Elvish Champion', 'Elvish Warrior', 'Bramblewood Paragon', 'Imperious Perfect', 'Elvish Archdruid'] }).cast("Vanquisher's Banner");
    expect(on(p, "Vanquisher's Banner").type).toBe('Elf');
  });
  it('a spell that counts creatures in play goes by the board, not the deck', () => {
    const p = new Play({ hand: ['Distant Melody'], mine: ['Goblin Piker', 'Raging Goblin'], library: [...ELVES, ...ELVES] }).cast('Distant Melody');
    expect(said(p)).toEqual(['Goblin']);
  });
  it.each(['Engineered Plague', 'Plague Engineer', 'Extinction', 'Outbreak', "Witch's Vengeance"])("%s: the opponent's type, not my own", (name) => {
    expect(said(new Play({ hand: [name], mine: ELVES, theirs: ['Llanowar Elves', ...GOBLINS] }).cast(name))[0]).toBe('Goblin');
  });
  it('Kindred Dominance spares my creatures', () => {
    const p = new Play({ hand: ['Kindred Dominance'], mine: ['Llanowar Elves', 'Elvish Mystic'], library: ['Elvish Warrior'], theirs: [...GOBLINS, 'Colossal Dreadmaw'] }).cast('Kindred Dominance');
    expect(said(p)).toEqual(['Elf']);
    expect(inPlay(p, p.me)).toContain('Elvish Mystic');
  });
  it("Patriarch's Bidding: each bot its own graveyard", () => {
    const p = new Play({ hand: ["Patriarch's Bidding"], graveyard: ['Goblin Piker', 'Raging Goblin', 'Llanowar Elves'], library: ELVES });
    for (const n of ['Llanowar Elves', 'Elvish Warrior']) createCardObject(p.game.g, c(n).id, p.opp, 'graveyard');
    expect(said(p.cast("Patriarch's Bidding"))).toEqual(['Goblin', 'Elf']);
  });
  it('Selective Snare, picked while casting: theirs', () => {
    expect(said(new Play({ hand: ['Selective Snare'], mine: ELVES, theirs: ['Goblin Piker'] }).cast('Selective Snare', { number: 1 }))).toEqual(['Goblin']);
  });
  it('easy, normal and hard bots alike', () => {
    for (const level of ['easy', 'normal', 'hard'] as const) {
      const p = new Play({ hand: ["Vanquisher's Banner"], library: GOBLINS });
      const types: string[] = [];
      p.cast("Vanquisher's Banner", { get option() {
        const d = p.game.pending()!;
        const r = botRespond(p.game, d.player as PlayerId, level);
        if (r.kind === 'options') types.push(r.ids[0]);
        return undefined;
      } } as never);
      expect(types[0]).toBe('Goblin');
    }
  });
  it("never uses an opponent's hidden cards", () => {
    const pick = (hidden: string[]) => said(new Play({ hand: ['Engineered Plague'], theirs: ['Goblin Piker'], theirHand: hidden, theirLibrary: hidden }).cast('Engineered Plague'));
    expect(pick([...ELVES, ...ELVES])).toEqual(pick([]));
    expect(pick([])).toEqual(['Goblin']);
  });
});

describe('colors and card types', () => {
  const RED = ['Goblin Piker', 'Raging Goblin', 'Hill Giant', 'Lightning Bolt'];
  it("a deck's own color for a boost", () => {
    for (const name of ['Caged Sun', 'Gauntlet of Power']) expect(on(new Play({ hand: [name], library: RED, theirs: ELVES }).cast(name), name).color).toBe('R');
  });
  it('mana from a rock: a color the deck needs', () => {
    expect(on(new Play({ hand: ['Coldsteel Heart'], library: [...RED, ...RED] }).cast('Coldsteel Heart'), 'Coldsteel Heart').color).toBe('R');
  });
  it('Nykthos with no devotion to anything still names a color of the deck', () => {
    const p = new Play({ mine: ['Nykthos, Shrine to Nyx'], library: [...RED, ...RED] });
    p.activate('Nykthos, Shrine to Nyx', /devotion|choose a color/i);
    expect(p.game.view(p.me).log.some((e) => /chooses Red/.test(e.text))).toBe(true);
  });
  it('protection: from what the opponent plays', () => {
    for (const name of ['Voice of All', 'Iona, Shield of Emeria']) expect(on(new Play({ hand: [name], mine: ELVES, theirs: RED.slice(0, 3) }).cast(name), name).color).toBe('R');
  });
  it('Wash Out returns their color, not mine', () => {
    const p = new Play({ hand: ['Wash Out'], mine: ELVES, theirs: GOBLINS }).cast('Wash Out');
    expect(inPlay(p, p.opp)).not.toContain('Goblin Piker');
    expect(inPlay(p, p.me)).toContain('Elvish Mystic');
  });
  it('Cloud Key: the card type the deck is full of', () => {
    expect(on(new Play({ hand: ['Cloud Key'], library: [...ELVES, 'Sol Ring'] }).cast('Cloud Key'), 'Cloud Key').type).toBe('Creature');
  });
  it('Creeping Renaissance: the card type my graveyard is full of', () => {
    const p = new Play({ hand: ['Creeping Renaissance'], graveyard: ['Sol Ring', 'Goblin Piker', 'Hill Giant'] }).cast('Creeping Renaissance');
    expect(p.game.g.s.lists[p.me].hand.length).toBe(2);
  });
  it("Convincing Mirage: their land gets a type they can't use", () => {
    const p = new Play({ hand: ['Convincing Mirage'], theirs: ['Kird Ape', 'Goblin Piker'] }).cast('Convincing Mirage', { targets: ['Mountain'] });
    const aura = on(p, 'Convincing Mirage');
    expect(['Mountain', 'Forest']).not.toContain(aura.type);
  });
});

it('Forest and Equipment are not creature types, Dryad is', () => {
  const p = new Play({ hand: ["Vanquisher's Banner"] });
  let offered: string[] = [];
  p.cast("Vanquisher's Banner", { get option() { const d = p.game.pending()!.decision; if (d.kind === 'chooseOption') offered = d.options.map((o) => o.id); return undefined; } } as never);
  expect(offered).toEqual(expect.arrayContaining(['Dryad', 'Elf', 'Shapeshifter']));
  for (const t of ['Forest', 'Island', 'Equipment', 'Food', 'Saga', 'Shrine']) expect(offered).not.toContain(t);
});

it('Turnabout on my own lands untaps them', () => {
  const p = new Play({ hand: ['Turnabout'] });
  for (const o of p.game.g.battlefieldOf(p.me)) o.tapped = true;
  p.game.g.touch();
  p.cast('Turnabout', { targets: ['me'] });
  expect(said(p)).toEqual(['Land']);
  expect(p.game.g.battlefieldOf(p.me).filter((o) => o.tapped)).toHaveLength(0);
});

describe('players', () => {
  it('harm goes to the opponent who worries the bot most, not the first in the list', () => {
    const p = new Play({ hand: ['Black Vise'], others: [[]] });
    const last = p.game.g.alivePlayers().map((x) => x.id).filter((x) => x !== p.me && x !== p.opp)[0];
    for (let i = 0; i < 5; i++) createCardObject(p.game.g, c('Island').id, last, 'hand');
    expect(on(p.cast('Black Vise'), 'Black Vise').player).toBe(last);
  });
  it('a present goes to me when it can', () => {
    const p = new Play({ mine: ['Stadium Vendors'], hand: ['Stadium Vendors'], others: [[]] }).cast('Stadium Vendors');
    expect(p.game.g.battlefieldOf(p.me).filter((o) => o.chosen.player).map((o) => o.chosen.player)).toEqual([p.me]);
  });
});
