import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

describe('a player who is knocked out', () => {
  it("a stolen card they own is still named in the log when its trigger is waiting", () => {
    const g = new Play({ theirs: ['Ancient Copper Dragon'], others: [[]] });
    const G = g.game.g;
    const dragon = G.obj(G.s.battlefield.find((i) => G.nameOf(G.obj(i)!) === 'Ancient Copper Dragon')!)!;
    dragon.controller = g.me;
    G.touch();
    G.player(g.opp).life = 3;
    g.attack(['Ancient Copper Dragon'], /./);
    expect(g.log().find((l) => l.includes('triggers:'))).toMatch(/^Ancient Copper Dragon triggers: Whenever Ancient Copper Dragon deals/);
  });
});
