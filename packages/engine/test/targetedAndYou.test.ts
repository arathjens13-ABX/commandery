// "You and target opponent each ..." (Defined$ TargetedAndYou): both players are affected, not just the target.
import { describe, it, expect } from 'vitest';
import type { PlayerId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { getEffect } from '../src/registry.js';
import { setup } from './boardSetup.js';

const run = (game: GameImpl, me: PlayerId, api: string, params: Record<string, string>, targets: { kind: 'player'; id: string }[]) => {
  const ctx = { g: game.g, controller: me, source: undefined, sourceName: 'test', svars: {}, targets, allTargets: { '': targets }, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
  const gen = getEffect(api)!.resolve(ctx, { kind: 'DB', api, params, raw: '' });
  let r = gen.next();
  while (!r.done) r = gen.next(undefined as never);
};

describe('TargetedAndYou', () => {
  it('Princess Irulan: you and target opponent each draw two cards', () => {
    const { game, me, opp } = setup([], []);
    const h = (p: PlayerId) => game.g.s.lists[p].hand.length;
    const [m0, o0] = [h(me), h(opp)];
    run(game, me, 'Draw', { ValidTgts: 'Opponent', Defined: 'TargetedAndYou', NumCards: '2' }, [{ kind: 'player', id: opp }]);
    expect(h(me)).toBe(m0 + 2);
    expect(h(opp)).toBe(o0 + 2);
  });
  it('Token with TokenOwner TargetedAndYou: both players get one', () => {
    const { game, me, opp } = setup([], []);
    run(game, me, 'Token', { ValidTgts: 'Opponent', TokenOwner: 'TargetedAndYou', TokenScript: 'c_a_food_sac' }, [{ kind: 'player', id: opp }]);
    const foods = (p: PlayerId) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].isToken && game.g.s.objects[id].controller === p).length;
    expect(foods(me)).toBe(1);
    expect(foods(opp)).toBe(1);
  });
});
