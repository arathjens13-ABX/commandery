// Call the Spirit Dragons did nothing at all: its "for each color" was never read (AGR, 2026-12-26).
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';
const DRAGONS = ['Yosei, the Morning Star', 'Keiga, the Tide Star', 'Kokusho, the Evening Star', 'Ryusei, the Falling Star', 'Jugan, the Rising Star'];
const board = (mine: string[]) => new Play({ mine: ['Call the Spirit Dragons', ...mine] }).toMyNextTurn();
const counters = (g: Play, name: string) => g.find(name).counters.P1P1 ?? 0;

describe('Call the Spirit Dragons', () => {
  it('wins with a counter on five different Dragons', () => {
    const g = board(DRAGONS);
    for (const d of DRAGONS) expect(counters(g, d)).toBe(1);
    expect(g.game.g.player(g.opp).status).toBe('lost');
  });

  it('four Dragons get counters and nobody wins', () => {
    const g = board(DRAGONS.slice(0, 4));
    for (const d of DRAGONS.slice(0, 4)) expect(counters(g, d)).toBe(1);
    expect(g.game.g.player(g.opp).status).toBe('playing');
  });

  it('one five-color Dragon gets five counters, which is not five Dragons', () => {
    const g = board(['Scion of the Ur-Dragon']);
    expect(counters(g, 'Scion of the Ur-Dragon')).toBe(5);
    expect(g.game.g.player(g.opp).status).toBe('playing');
  });

  it('a two-color Dragon gets one for each of its colors, and others none', () => {
    const g = board(['Dromoka, the Eternal', 'Grizzly Bears']);
    expect(counters(g, 'Dromoka, the Eternal')).toBe(2);
    expect(counters(g, 'Grizzly Bears')).toBe(0);
  });

  it('gives your Dragons indestructible, and the log does not count them as destroyed', () => {
    const g = new Play({ mine: ['Call the Spirit Dragons', 'Ryusei, the Falling Star'], theirs: ['Grizzly Bears'], hand: ['Wrath of God'] }).cast('Wrath of God');
    expect(g.all('Ryusei, the Falling Star')).toHaveLength(1);
    expect(g.log()).toContain('Wrath of God destroys 1 permanent.');
  });
});
