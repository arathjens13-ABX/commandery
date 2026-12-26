// Bugs found by the overnight bot games of 2026-12-26.
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';

describe('cards sacrificed as a cost can be copied', () => {
  it('Cleaver Skaab makes two copies of the zombie it ate', () => {
    const g = new Play({ mine: ['Cleaver Skaab', 'Walking Corpse'] }).activate('Cleaver Skaab', /./, { cards: ['Walking Corpse'] });
    expect(g.all('Walking Corpse')).toHaveLength(2);
  });
});

describe('"exile it instead" is exiled with the card that did it', () => {
  it('Gisa gets back what she exiled', () => {
    const g = new Play({ mine: ['Gisa, Glorious Resurrector'], theirs: ['Grizzly Bears'], hand: ['Lightning Bolt'] }).cast('Lightning Bolt', { targets: ['Grizzly Bears'] });
    expect(g.zone('exile', g.opp)).toEqual(['Grizzly Bears']);
    g.toMyNextTurn();
    expect(g.all('Grizzly Bears')).toHaveLength(1);
  });
});

describe('words about players', () => {
  it('Curse of Thirst counts the Curses on the enchanted player', () => {
    const g = new Play({ hand: ['Curse of Thirst'] }).cast('Curse of Thirst', { targets: ['opp'] }).toOpponentsTurn();
    expect(g.life(g.opp)).toBe(39);
  });

  it('Azra Bladeseeker lets your team discard and draw', () => {
    const g = new Play({ hand: ['Azra Bladeseeker', 'Opt'] }).cast('Azra Bladeseeker', { option: /yes|pay|discard/i, cards: ['Opt'] });
    expect(g.zone('graveyard')).toEqual(['Opt']);
    expect(g.zone('hand')).toHaveLength(1);
  });
});

describe('control after a player has left', () => {
  it('a creature goes to its owner, not to a previous controller who is out', () => {
    const g = new Play({ mine: ['Grizzly Bears'], others: [[]] });
    const bears = g.find('Grizzly Bears');
    const third = g.game.g.s.seatOrder.find((p) => p !== g.me && p !== g.opp)!;
    bears.special = { ...bears.special, ctrlBeforeStatic: third };
    bears.controller = g.opp;
    g.game.g.player(third).status = 'lost';
    g.game.g.touch();
    g.toOpponentsTurn();
    expect(g.game.g.s.objects[bears.id].controller).toBe(g.me);
  });
});
