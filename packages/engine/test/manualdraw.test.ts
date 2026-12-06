// StopSettings.manualDraw: the draw step waits for the player to draw.
import { describe, it, expect } from 'vitest';
import { DEFAULT_STOPS } from '@commandery/shared';
import { newGame, drive, respond } from './helpers.js';

describe('manual draw', () => {
  it('asks the active player to draw in their draw step, then draws one card', () => {
    const g = newGame({ players: 3 });
    for (const p of ['p1', 'p2', 'p3']) g.setStops(p, { ...DEFAULT_STOPS, autoPassNoActions: false, manualDraw: true });
    let seen: { player: string; hand: number } | null = null;
    drive(g, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'chooseOption' && d.purpose === 'turnDraw') {
        seen = { player: p.player, hand: gm.g.s.lists[p.player].hand.length };
        return 'stop';
      }
      return undefined;
    });
    expect(seen).not.toBeNull();
    const s = seen!;
    expect(g.g.s.step).toBe('draw');
    expect(s.player).toBe(g.g.s.activePlayer);
    respond(g, { kind: 'options', ids: ['draw'] });
    expect(g.g.s.lists[s.player].hand.length).toBe(s.hand + 1);
  });

  it('is off by default', () => {
    const g = newGame({ players: 3 });
    let asked = false;
    drive(g, (p, gm) => {
      if (p.decision.kind === 'chooseOption' && p.decision.purpose === 'turnDraw') asked = true;
      return gm.g.s.turn >= 3 ? 'stop' : undefined;
    });
    expect(asked).toBe(false);
  });
});
