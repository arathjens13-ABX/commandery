// Priority control: watch list (always see a named opponent spell) and auto-yield (skip triggers from named sources).
import { describe, it, expect } from 'vitest';
import { DEFAULT_STOPS } from '@commandery/shared';
import { newGame, put, advanceTo, castSpell, pend, pass } from './helpers.js';
import { wantsPriority } from '../src/priority.js';

describe('priority control', () => {
  it('watch list: an opponent casting a watched card gives me priority even with smart auto-pass on', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    put(g, me, 'Mountain'); put(g, me, 'Lightning Bolt', 'hand');
    g.setStops(me, { ...DEFAULT_STOPS, myTurn: ['main1'], autoPay: 'never' });
    // opponent has nothing to do: without the watch list they would auto-pass
    g.setStops(opp, { ...DEFAULT_STOPS, autoPassNoActions: true, watchFor: ['lightning bolt'] });
    advanceTo(g, 'main1');
    castSpell(g, 'Lightning Bolt', { player: opp });
    // I get priority back first (holding priority), then pass
    if (pend(g).player === me && pend(g).decision.kind === 'priority') pass(g);
    const p = pend(g);
    expect(p.player).toBe(opp);
    expect(p.decision.kind).toBe('priority');
    expect(p.decision.prompt).toMatch(/Lightning Bolt was cast/);
  });
  it('auto-yield: a trigger from a named source does not stop me', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const s = g.g.s;
    s.stack.push({ id: 'trig', kind: 'triggered', sourceId: 'x', sourceName: 'Soul Warden', controller: me, ability: {} as never, svars: {}, targets: {}, x: 0, modes: [], kicked: 0, isCopy: false, text: '' } as never);
    expect(wantsPriority(g.g, me)).toBe(true);
    g.setStops(me, { ...DEFAULT_STOPS, autoYield: ['Soul Warden'] });
    expect(wantsPriority(g.g, me)).toBe(false);
    s.stack.pop();
  });
  it('rejects malformed lists', () => {
    const g = newGame();
    expect(g.setStops('p1', { ...DEFAULT_STOPS, watchFor: [''] }).ok).toBe(false);
    expect(g.setStops('p1', { ...DEFAULT_STOPS, autoYield: Array(51).fill('x') }).ok).toBe(false);
  });
});
