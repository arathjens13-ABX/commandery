// "Let all N resolve" and "Pass until stack resolves": one answer covers the items already on the stack, and nothing else.
import { describe, it, expect } from 'vitest';
import { DEFAULT_STOPS } from '@commandery/shared';
import type { GameImpl } from '../src/index.js';
import { newGame, put, advanceTo, castSpell, pend, pass, choose, actions, life } from './helpers.js';

const ASK = { ...DEFAULT_STOPS, autoPassNoActions: false };

/** My turn, `n` Soul Wardens in play and their triggers on the stack; I hold priority. */
function wardens(n: number, extra: string[] = []): { g: GameImpl; me: string; opp: string; stack: () => string[] } {
  const g = newGame();
  const me = g.g.s.activePlayer;
  const opp = me === 'p1' ? 'p2' : 'p1';
  g.setStops(me, ASK);
  g.setStops(opp, ASK);
  for (let i = 0; i < n; i++) put(g, me, 'Soul Warden');
  for (const c of extra) put(g, me, c);
  put(g, me, 'Grizzly Bears', 'hand');
  put(g, me, 'Forest');
  put(g, me, 'Forest');
  put(g, opp, 'Mountain');
  put(g, opp, 'Lightning Bolt', 'hand');
  advanceTo(g, 'main1');
  castSpell(g, 'Grizzly Bears');
  const stack = () => g.g.s.stack.map((s) => s.sourceName);
  for (let i = 0; i < 6 && stack()[0] !== 'Soul Warden'; i++) pass(g);
  return { g, me, opp, stack };
}
const group = (g: GameImpl) => actions(g).find((a) => a.type === 'pass' && a.until === 'groupResolves');

describe('passing for a group of identical stack items', () => {
  it('offers the size of the group on top, and only when there is more than one', () => {
    const { g } = wardens(4);
    expect(group(g)).toMatchObject({ label: 'Let all 4 resolve', count: 4 });
    expect(actions(g).at(-1)).toBe(group(g)); // last, so it does not shift the ids of other actions
    expect(group(wardens(1).g)).toBeUndefined();
  });
  it('resolves them all without asking me again', () => {
    const { g, me, opp, stack } = wardens(4);
    const before = life(g, me);
    choose(g, (a) => a.type === 'pass' && a.until === 'groupResolves');
    for (let i = 4; i > 0; i--) {
      expect(stack()).toHaveLength(i);
      expect(pend(g).player).toBe(opp); // the opponent still gets their chance every time
      pass(g);
    }
    expect(life(g, me)).toBe(before + 4);
    expect(pend(g).player).toBe(me);
  });
  it('asks me again as soon as someone responds', () => {
    const { g, me, opp, stack } = wardens(4);
    choose(g, (a) => a.type === 'pass' && a.until === 'groupResolves');
    pass(g);
    expect(stack()).toHaveLength(3);
    castSpell(g, 'Lightning Bolt', { player: me });
    if (pend(g).player === opp) pass(g);
    expect(stack().at(-1)).toBe('Lightning Bolt');
    expect(pend(g).player).toBe(me);
    pass(g);
    if (pend(g).player === opp) pass(g);
    // the bolt is gone; the agreement does not come back by itself
    expect(stack()).toHaveLength(3);
    expect(pend(g).player).toBe(me);
    expect(group(g)).toMatchObject({ count: 3 });
  });
  it('stops at the end of the group when something else is under it', () => {
    const { g, me, opp } = wardens(2);
    const s = g.g.s;
    s.stack.unshift({ ...s.stack[0]!, id: 'other', sourceName: 'Other', targets: {} });
    // re-offer with the changed stack
    pass(g); pass(g);
    expect(s.stack.map((x) => x.sourceName)).toEqual(['Other', 'Soul Warden']);
    expect(group(g)).toBeUndefined();
    expect(opp).not.toBe(me);
  });
});

describe('pass until stack resolves', () => {
  it('covers the whole stack, not just its top item', () => {
    const { g, me, opp, stack } = wardens(3);
    choose(g, (a) => a.type === 'pass' && a.until === 'stackResolves');
    for (let i = 3; i > 0; i--) {
      expect(stack()).toHaveLength(i);
      expect(pend(g).player).toBe(opp);
      pass(g);
    }
    expect(stack()).toHaveLength(0);
    expect(pend(g).player).toBe(me);
  });
});
