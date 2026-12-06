import { describe, it, expect } from 'vitest';
import { defineCard } from './fixtures/cards.js';
import { newGame, put, advanceTo, castSpell, pass, pend, resolveStack, namesIn } from './helpers.js';

// Real Forge script for Carnage Tyrant (can't be countered via R:Event$ Counter | Layer$ CantHappen)
defineCard(`Name:Carnage Tyrant
ManaCost:4 G G
Types:Creature Dinosaur
PT:7/6
R:Event$ Counter | ValidCard$ Card.Self | ValidSA$ Spell | Layer$ CantHappen | Description$ This spell can't be countered.
K:Trample
K:Hexproof
Oracle:This spell can't be countered.\\nTrample, hexproof`);

describe("can't be countered (CR 614, R:Event$ Counter)", () => {
  it('Counterspell does not counter Carnage Tyrant', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    for (let i = 0; i < 6; i++) put(g, me, 'Forest');
    put(g, me, 'Carnage Tyrant', 'hand');
    put(g, opp, 'Island'); put(g, opp, 'Island');
    put(g, opp, 'Counterspell', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Carnage Tyrant');
    pass(g);
    expect(pend(g).player).toBe(opp);
    castSpell(g, 'Counterspell', { obj: g.g.s.stack[0].id });
    resolveStack(g);
    expect(namesIn(g, 'battlefield', me)).toContain('Carnage Tyrant');
    expect(namesIn(g, 'graveyard', opp)).toContain('Counterspell');
  });
  it('Counterspell still counters a normal spell', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    put(g, me, 'Forest'); put(g, me, 'Forest');
    put(g, me, 'Grizzly Bears', 'hand');
    put(g, opp, 'Island'); put(g, opp, 'Island');
    put(g, opp, 'Counterspell', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Grizzly Bears');
    pass(g);
    castSpell(g, 'Counterspell', { obj: g.g.s.stack[0].id });
    resolveStack(g);
    expect(namesIn(g, 'graveyard', me)).toContain('Grizzly Bears');
  });
});
