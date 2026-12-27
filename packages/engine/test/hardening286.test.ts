import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

describe('finds from the overnight games', () => {
  it('Wedding Ring gives the chosen opponent a copy', () => {
    const g = new Play({ hand: ['Wedding Ring'], others: [[]] });
    g.cast('Wedding Ring', { targets: [g.opp] });
    expect(g.all('Wedding Ring')).toHaveLength(1);
    expect(g.all('Wedding Ring', g.opp)).toHaveLength(1);
  });
  it('Dewdrop Cure returns two without the gift', () => {
    const g = new Play({ hand: ['Dewdrop Cure'], graveyard: ['Grizzly Bears', 'Elite Vanguard', 'Llanowar Elves'] });
    g.cast('Dewdrop Cure', { option: /no gift/i, targets: ['Grizzly Bears', 'Elite Vanguard', 'Llanowar Elves'] });
    expect(g.zone('graveyard').filter((n) => n !== 'Dewdrop Cure')).toHaveLength(1);
  });
  it('Dewdrop Cure returns three with the gift', () => {
    const g = new Play({ hand: ['Dewdrop Cure'], graveyard: ['Grizzly Bears', 'Elite Vanguard', 'Llanowar Elves'] });
    g.cast('Dewdrop Cure', { option: /promise/i, targets: ['Grizzly Bears', 'Elite Vanguard', 'Llanowar Elves'] });
    expect(g.zone('graveyard').filter((n) => n !== 'Dewdrop Cure')).toHaveLength(0);
  });
  it('Loxodon Peacekeeper goes to the player with the least life', () => {
    const g = new Play({ mine: ['Loxodon Peacekeeper'] });
    g.game.g.player(g.opp).life = 38;
    g.toMyNextTurn();
    expect(g.all('Loxodon Peacekeeper', g.opp)).toHaveLength(1);
  });
  it('Dermotaxi becomes the card it exiled', () => {
    const g = new Play({ mine: ['Elite Vanguard', 'Llanowar Elves'], hand: ['Dermotaxi'], graveyard: ['Serra Angel'] });
    g.cast('Dermotaxi');
    g.activate('Dermotaxi', /copy/i);
    expect(g.all('Serra Angel')).toHaveLength(1);
  });
  it('Nahiri\'s Sacrifice asks for X and deals that much', () => {
    const g = new Play({ mine: ['Hill Giant'], hand: ["Nahiri's Sacrifice"], theirs: ['Serra Angel'] });
    g.cast("Nahiri's Sacrifice", { number: 4, targets: ['Serra Angel'], cards: ['Hill Giant'] });
    expect(g.all('Hill Giant')).toHaveLength(0);
    expect(g.all('Serra Angel', g.opp)).toHaveLength(0);
  });
});
