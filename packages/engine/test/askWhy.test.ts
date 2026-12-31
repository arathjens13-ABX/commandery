import { describe, expect, it } from 'vitest';
import type { AskWhy, Decision, GameView, PlayerId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { defaultResponse } from '../src/defaults.js';
import { setup } from './boardSetup.js';
import { actions, nameOf, pend, respond } from './helpers.js';

const LANDS = ['Island', 'Forest', 'Swamp', 'Mountain', 'Plains'].flatMap((n) => Array<string>(5).fill(n));
interface Ask { why?: AskWhy; d: Decision; view: GameView; player: PlayerId }

function mine(game: GameImpl): Ask {
  const { player } = pend(game);
  const view = game.view(player);
  const d = view.pending!.mine ? view.pending!.decision : undefined;
  return { why: d!.why, d: d!, view, player };
}
const act = (game: GameImpl, label: RegExp) => {
  const a = actions(game).find((x) => label.test(x.label));
  if (!a) throw new Error(`no ${label} in ${actions(game).map((x) => x.label).join(', ')}`);
  respond(game, { kind: 'action', actionId: a.id });
};
/** Answers and passes until a question that fits, and returns it */
function until(game: GameImpl, ok: (a: Ask) => boolean, pick?: string): Ask {
  for (let i = 0; i < 60; i++) {
    const p = pend(game);
    const a = mine(game);
    if (ok(a)) return a;
    const d = p.decision;
    if (d.kind === 'priority') act(game, /^Pass/);
    else if (d.kind === 'chooseTargets' && pick) {
      const s = d.specs[0]!;
      respond(game, { kind: 'targets', targets: { [s.id]: [s.legal.find((r) => r.kind === 'object' && nameOf(game, r.id) === pick) ?? s.legal[0]!] } });
    } else if (d.kind === 'chooseOption' && d.options.some((o) => o.id === 'yes')) respond(game, { kind: 'options', ids: ['yes'] });
    else respond(game, defaultResponse(d, game.pendingAux()));
  }
  throw new Error('never asked');
}
const cards = (a: Ask) => a.d.kind === 'chooseCards';

describe('every pick says which card it is for', () => {
  it('a creature that copies as it enters, while it is on no list', () => {
    const { game } = setup([...LANDS, 'Grizzly Bears', 'Serra Angel'], ['Clone']);
    act(game, /^Cast Clone/);
    const a = until(game, cards);
    expect(a.why).toMatchObject({ name: 'Clone', stage: 'entering', by: a.player });
    expect(a.why!.text).toContain('copy of any creature');
    expect(a.why!.card).toMatchObject({ name: 'Clone' });
    expect(a.view.resolving?.name).toBe('Clone');
    expect(a.view.stack).toEqual([]);
  });

  it('targets are for the spell being cast', () => {
    const { game } = setup([...LANDS, 'Grizzly Bears', 'Serra Angel'], ['Rite of Replication']);
    act(game, /^Cast Rite of Replication/);
    const a = until(game, (x) => x.d.kind === 'chooseTargets');
    expect(a.why).toMatchObject({ name: 'Rite of Replication', stage: 'casting' });
    expect(a.why!.text).toContain('Create a token');
    expect(a.why!.card?.name).toBe('Rite of Replication');
  });

  it('a cost names the spell it pays for', () => {
    const { game } = setup([...LANDS, 'Grizzly Bears', 'Serra Angel'], ['Altar\'s Reap']);
    act(game, /^Cast Altar's Reap/);
    const a = until(game, cards);
    expect(a.why).toMatchObject({ name: "Altar's Reap", stage: 'casting' });
  });

  it('a trigger looking for a target', () => {
    const { game } = setup([...LANDS, 'Grizzly Bears', 'Serra Angel'], ['Acidic Slime']);
    act(game, /^Cast Acidic Slime/);
    const a = until(game, (x) => x.d.kind === 'chooseTargets');
    expect(a.why).toMatchObject({ name: 'Acidic Slime', stage: 'trigger' });
    expect(a.why!.text).toMatch(/destroy target artifact, enchantment, or land/);
  });

  it("an opponent's spell that makes you choose", () => {
    const { game, me, opp } = setup([...LANDS], ['Diabolic Edict'], ['Grizzly Bears', 'Serra Angel']);
    act(game, /^Cast Diabolic Edict/);
    respond(game, { kind: 'targets', targets: { [(until(game, (x) => x.d.kind === 'chooseTargets').d as Extract<Decision, { kind: 'chooseTargets' }>).specs[0]!.id]: [{ kind: 'player', id: opp }] } });
    const a = until(game, (x) => cards(x) && x.player === opp);
    expect(a.why).toMatchObject({ name: 'Diabolic Edict', stage: 'resolving', kind: 'spell', by: me });
    const other = game.view(me);
    expect(other.resolving?.name).toBe('Diabolic Edict');
    expect(JSON.stringify(other.pending)).not.toContain('why');
  });

  it('manual tools ask for no card, and nothing is left behind', () => {
    const { game, me } = setup([...LANDS, 'Grizzly Bears', 'Serra Angel'], ['Clone']);
    expect(game.manual(me, { op: 'searchLibrary' }).ok).toBe(true);
    expect(mine(game).why).toBeUndefined();
    respond(game, { kind: 'cards', cards: [] });
    act(game, /^Cast Clone/);
    respond(game, defaultResponse(until(game, cards).d, game.pendingAux()));
    until(game, (x) => x.d.kind === 'priority');
    expect(game.g.asking).toEqual([]);
    expect(game.view(me).resolving).toBeUndefined();
  });
});

describe('a copy that itself copies', () => {
  it('says which spell brought it', () => {
    const { game } = setup([...LANDS, 'Grizzly Bears', 'Serra Angel', 'Vesuvan Doppelganger', 'Glorious Anthem'], ['Rite of Replication']);
    act(game, /^Cast Rite of Replication/);
    const a = until(game, cards, 'Vesuvan Doppelganger');
    expect(a.why).toMatchObject({ name: 'Vesuvan Doppelganger', stage: 'entering', because: 'Rite of Replication' });
    expect(a.why!.card?.name).toBe('Vesuvan Doppelganger');
  });
});
