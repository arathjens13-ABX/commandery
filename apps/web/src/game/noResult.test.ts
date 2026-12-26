import { describe, expect, it } from 'vitest';
import { noResultText } from './noResult';

const ended = (reason: string, turns = 0) => ({ winner: null, placements: [], turns, reason });

describe('why a game has no result', () => {
  // the reasons are the ones apps/server stores (db.ts abortOrphans, gameRoom.ts finish)
  it('a server restart is not blamed on the players', () => {
    const t = noResultText(ended('Server restarted'));
    expect(t).toContain('The server restarted');
    expect(noResultText(ended('Server restarted: this game stopped the server twice'))).toMatch(/stop twice.*Report a problem/);
    expect(t).not.toMatch(/nobody was left|turn 0/);
  });
  it('a crash asks for a report', () => expect(noResultText(ended('Game aborted due to an internal error; unrated', 7))).toMatch(/ran into a problem.*turn 7.*Report a problem/));
  it('everybody left', () => {
    expect(noResultText(ended('Game ended: no players left; unrated', 3))).toBe('It ended without a result (turn 3): nobody was left at the table. Nothing was rated.');
    expect(noResultText(null)).toBe('It ended without a result: nobody was left at the table. Nothing was rated.');
  });
});
