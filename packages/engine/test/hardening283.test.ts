/** durations the game read as "until end of turn", so the effect ended before it did anything */
import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

describe('effects that last past the turn', () => {
  it('Mogg Hollows stays tapped through your next untap step, then untaps', () => {
    const g = new Play({ mine: ['Mogg Hollows'] });
    g.activate('Mogg Hollows', /\{R\}|add R/i, {});
    expect(g.find('Mogg Hollows').tapped).toBe(true);
    g.toMyNextTurn();
    expect(g.find('Mogg Hollows').tapped).toBe(true);
    g.toMyNextTurn();
    expect(g.find('Mogg Hollows').tapped).toBe(false);
  });

  it("Bontu's Last Reckoning keeps your lands tapped through your next untap step", () => {
    const g = new Play({ mine: ['Swamp'], hand: ["Bontu's Last Reckoning"] });
    g.find('Swamp').tapped = true;
    g.cast("Bontu's Last Reckoning");
    g.toMyNextTurn();
    expect(g.find('Swamp').tapped).toBe(true);
    g.toMyNextTurn();
    expect(g.find('Swamp').tapped).toBe(false);
  });

  it('an imprinted Extraplanar Lens adds mana when a land of that name taps', () => {
    const g = new Play({ mine: ['Forest', 'Forest'], hand: ['Extraplanar Lens'] });
    g.cast('Extraplanar Lens', { targets: ['Forest'], option: /^yes$/i });
    const green = () => g.game.g.player(g.me).mana.G;
    const before = green();
    g.activate('Forest', /add|\{G\}/i, {});
    // the harness adds 3 green before acting; the Forest and the Lens add one each
    expect(green() - before).toBe(5);
  });
});

describe('choosing two players', () => {
  const table = () => {
    const g = new Play({ hand: ['Sower of Discord', 'Shock'], others: [[], []] });
    g.cast('Sower of Discord', { option: /^P[23]$/i });
    return g;
  };
  it('Sower of Discord passes damage from the first chosen player to the second', () => {
    const g = table();
    g.cast('Shock', { targets: [g.opp] });
    expect([g.life(g.opp), g.life('p3' as never), g.life('p4' as never)]).toEqual([38, 38, 40]);
  });
  it('and from the second to the first', () => {
    const g = table();
    g.cast('Shock', { targets: ['p3'] });
    expect([g.life(g.opp), g.life('p3' as never), g.life('p4' as never)]).toEqual([38, 38, 40]);
  });
});

describe('what a card remembers, on its printed lines', () => {
  it('Bitter Feud doubles damage between the two chosen players only', () => {
    const g = new Play({ hand: ['Bitter Feud', 'Shock'], others: [[], []] });
    g.cast('Bitter Feud', { option: /^P[12]$/i });
    g.cast('Shock', { targets: [g.opp] });
    expect(g.life(g.opp)).toBe(36);
  });
});
