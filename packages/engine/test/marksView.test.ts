// What sits on players and cards besides life and counters (the Ring, speed, suspected) reaches the view of the table.
import { describe, expect, it } from 'vitest';
import type { ObjectId, PlayerId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { getEffect } from '../src/registry.js';
import { buildView } from '../src/view.js';
import { setup } from './boardSetup.js';

const run = (game: GameImpl, me: PlayerId, src: ObjectId | undefined, api: string, params: Record<string, string>, svars: Record<string, string> = {}) => {
  const ctx = { g: game.g, controller: me, source: src ? game.g.s.objects[src] : undefined, sourceName: 'test', svars, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
  const gen = getEffect(api)!.resolve(ctx, { kind: 'DB', api, params, raw: '' });
  let r = gen.next();
  while (!r.done) { const d = r.value as { kind: string; from?: string[]; options?: { id: string }[] }; r = gen.next((d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from } : d.kind === 'chooseOption' ? { kind: 'options', ids: [d.options![0].id] } : undefined) as never); }
  return ctx as { remembered: string[]; scratch: Record<string, unknown> };
};

describe('marks in the view', () => {
  it('shows the Ring, up to four abilities, speed, and a suspected creature', () => {
    const { game, me } = setup(['Hill Giant'], [], []);
    const giant = Object.values(game.g.s.objects).find((o) => o.zone === 'battlefield' && game.g.nameOf(o) === 'Hill Giant')!.id;
    const seen = () => { const v = buildView(game.g, null); const p = v.players.find((x) => x.id === me)!; return [p.ringLevel, p.speed, v.objects[giant]!.suspected]; };
    expect(seen()).toEqual([undefined, undefined, undefined]);
    run(game, me, giant, 'RingTemptsYou', {});
    run(game, me, giant, 'AlterAttribute', { Attributes: 'Suspected', Defined: 'Self' });
    game.g.player(me).speed = 1;
    expect(seen()).toEqual([1, 1, true]);
    for (let i = 0; i < 4; i++) run(game, me, giant, 'RingTemptsYou', {});
    expect(seen()[0]).toBe(4);
  });
});
