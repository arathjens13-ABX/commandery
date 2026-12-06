import { describe, it, expect } from 'vitest';
import { newGame, put, advanceTo, pend } from './helpers.js';

describe('active player concedes mid-turn (CR 800.4a)', () => {
  it('no other player keeps a decision in the aborted turn; the next turn starts cleanly', () => {
    const g = newGame({ players: 3 });
    advanceTo(g, 'main1');
    const active = g.g.s.activePlayer;
    const others = g.g.s.players.filter((p) => p.id !== active).map((p) => p.id);
    put(g, others[0], 'Island'); put(g, others[0], 'Island'); put(g, others[0], 'Counterspell', 'hand');
    const turn = g.g.s.turn;
    // hand priority to someone else in the active player's turn
    for (let i = 0; i < 10 && pend(g).player === active; i++) {
      const d = pend(g).decision;
      if (d.kind !== 'priority') break;
      const pass = d.actions.find((a) => a.type === 'pass' && !('until' in a && a.until));
      g.respond(active, d.id, { kind: 'action', actionId: pass!.id });
    }
    expect(g.concede(active).ok).toBe(true);
    // nothing left pending in the aborted turn
    expect(g.g.s.turnAborted).toBe(false);
    expect(g.g.s.turn).toBeGreaterThan(turn);
    expect(g.g.s.activePlayer).not.toBe(active);
  });
});
