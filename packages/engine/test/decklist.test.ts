// The owner's view lists the cards their deck started with; nobody else gets it.
import { describe, it, expect } from 'vitest';
import { newGame } from './helpers.js';

describe('deck list in the player view', () => {
  it("counts the owner's cards by name and hides them from others", () => {
    const g = newGame({ players: 2 });
    const [a, b] = g.g.s.players.map((p) => p.id);
    const v = g.view(a!);
    const me = v.players.find((p) => p.id === a)!;
    const total = me.deckList!.reduce((n, e) => n + e.count, 0);
    const owned = Object.values(g.g.s.objects).filter((o) => o.owner === a && !o.isToken && !o.commanderKey).length;
    expect(total).toBe(owned);
    expect(me.deckList!.every((e) => e.types.length > 0)).toBe(true);
    expect(v.players.find((p) => p.id === b)!.deckList).toBeUndefined();
    expect(g.view(null).players.every((p) => p.deckList === undefined)).toBe(true);
  });
});
