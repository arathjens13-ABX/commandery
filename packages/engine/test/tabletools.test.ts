// Table tools: dice, coin, random player, reveal the top card. Seeded, logged for everyone, allowed in rated games.
import { describe, it, expect } from 'vitest';
import { newGame, put, must, advanceToTurn } from './helpers.js';

const texts = (g: ReturnType<typeof newGame>) => g.log(null).map((l) => l.text);

describe('table tools: dice, coin, random player, reveal top', () => {
  it('rolls a die and flips a coin with results in the log', () => {
    const g = newGame({ rated: true });
    const me = g.g.s.activePlayer;
    expect(g.manual(me, { op: 'roll', sides: 20 }).ok).toBe(true);
    expect(g.manual(me, { op: 'roll', sides: 2 }).ok).toBe(true);
    const t = texts(g);
    expect(t.some((x) => /rolls a d20: ([1-9]|1\d|20)\./.test(x))).toBe(true);
    expect(t.some((x) => /flips a coin: (heads|tails)\./.test(x))).toBe(true);
  });
  it('rejects bad die sizes', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    expect(g.manual(me, { op: 'roll', sides: 1 }).ok).toBe(false);
    expect(g.manual(me, { op: 'roll', sides: 5000 }).ok).toBe(false);
  });
  it('picks a random player who is still in the game', () => {
    const g = newGame({ players: 4 });
    const me = g.g.s.activePlayer;
    expect(g.manual(me, { op: 'randomPlayer' }).ok).toBe(true);
    const line = texts(g).find((x) => x.includes('picks a random player'))!;
    expect(g.g.s.players.some((p) => line.includes(g.g.pn(p.id)))).toBe(true);
  });
  it('reveals the top card of the library to everyone', () => {
    const g = newGame({ players: 3 });
    const me = g.g.s.activePlayer;
    const top = g.g.s.lists[me].library.at(-1)!;
    expect(g.manual(me, { op: 'revealTop' }).ok).toBe(true);
    const other = g.g.s.players.find((p) => p.id !== me)!.id;
    const v = g.view(other);
    expect(v.zones[me]!.libraryTopKnown).toBe(top);
    expect(v.objects[top]?.name).toBeTruthy();
  });
  it('replays to the same rolls', () => {
    const a = newGame({ seed: 'abc' } as never);
    const b = newGame({ seed: 'abc' } as never);
    for (const g of [a, b]) for (let i = 0; i < 5; i++) g.manual(g.g.s.activePlayer, { op: 'roll', sides: 6 });
    expect(texts(a).filter((x) => x.includes('d6'))).toEqual(texts(b).filter((x) => x.includes('d6')));
  });
});

describe('table tools: give or take a keyword', () => {
  const chars = (g: ReturnType<typeof newGame>, id: string) => g.view(g.g.s.activePlayer).objects[id]!.keywords;
  it('gives a keyword until end of turn, then it wears off', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const id = put(g, me, 'Grizzly Bears');
    expect(g.manual(me, { op: 'keyword', card: id, keyword: 'Double Strike', until: 'eot' }).ok).toBe(true);
    expect(chars(g, id)).toContain('Double Strike');
    expect(texts(g).some((x) => /gives Double Strike to .* until end of turn/.test(x))).toBe(true);
    advanceToTurn(g, g.g.s.turn + 1);
    expect(chars(g, id)).not.toContain('Double Strike');
  });
  it('a permanent grant lasts across turns and can be taken away', () => {
    const g = newGame({ players: 2 });
    const me = g.g.s.activePlayer;
    const id = put(g, me, 'Grizzly Bears');
    must(g.manual(me, { op: 'keyword', card: id, keyword: 'Trample', until: 'permanent' }));
    advanceToTurn(g, g.g.s.turn + 2);
    expect(g.g.s.activePlayer).toBe(me);
    expect(chars(g, id)).toContain('Trample');
    must(g.manual(me, { op: 'keyword', card: id, keyword: 'Trample', until: 'permanent', remove: true }));
    expect(chars(g, id)).not.toContain('Trample');
  });
});
