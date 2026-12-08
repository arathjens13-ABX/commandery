// Bot heuristics (batch 3): safe attacks, sensible blocks, holding counterspells for something worth countering.
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { drive } from './helpers.js';
import { setup } from './boardSetup.js';

const botUntil = (game: GameImpl, stop: (gm: GameImpl) => boolean) => drive(game, (p, gm) => (stop(gm) ? 'stop' : (botRespond(gm, p.player as PlayerId) as never)));
const idOf = (game: GameImpl, name: string, pid: PlayerId) => game.g.battlefieldOf(pid).find((o) => game.g.nameOf(o) === name)!.id as ObjectId;

describe('bot combat', () => {
  it("doesn't attack a 2/2 into an untapped 10/10, but attacks with a flyer the opponent can't block", () => {
    const { game, me } = setup(['Grizzly Bears', 'Serra Angel'], [], ['Gigantosaurus']);
    const bears = idOf(game, 'Grizzly Bears', me);
    const angel = idOf(game, 'Serra Angel', me);
    let attackers: string[] | undefined;
    drive(game, (p, gm) => {
      if (attackers) return 'stop';
      const r = botRespond(gm, p.player as PlayerId);
      if (r.kind === 'attackers' && p.player === me) attackers = r.attacks.map((a) => a.attacker);
      return r as never;
    });
    expect(attackers).not.toContain(bears);
    expect(attackers).toContain(angel);
  });
  it('blocks a 2/2 with a 0/4 wall, and does not chump a 3/3 with a 1/1 at high life', () => {
    const { game, me, opp } = setup(['Wall of Stone', 'Llanowar Elves'], [], ['Grizzly Bears', 'Hill Giant']);
    const bears = idOf(game, 'Grizzly Bears', opp);
    const giant = idOf(game, 'Hill Giant', opp);
    const wall = idOf(game, 'Wall of Stone', me);
    const elves = idOf(game, 'Llanowar Elves', me);
    // move to the opponent's turn; force their attack, then let my bot block
    let blocks: { blocker: string; attacker: string }[] = [];
    botUntil(game, (gm) => gm.g.s.activePlayer === opp);
    drive(game, (p, gm) => {
      if (gm.g.s.activePlayer !== opp || blocks.length) return 'stop';
      if (p.decision.kind === 'declareAttackers') return { kind: 'attackers', attacks: [bears, giant].map((id) => ({ attacker: id, target: { kind: 'player', id: me } })) };
      const r = botRespond(gm, p.player as PlayerId);
      if (r.kind === 'blockers') blocks = r.blocks;
      return r as never;
    });
    expect(blocks.some((b) => b.blocker === wall)).toBe(true);
    expect(blocks.some((b) => b.blocker === elves)).toBe(false);
  });
});

describe('bot instant-speed answers', () => {
  it('keeps Counterspell in hand on its own turn instead of casting it into nothing', () => {
    const { game, me } = setup(['Island', 'Island'], ['Counterspell']);
    const t = game.g.s.turn;
    botUntil(game, (gm) => gm.g.s.turn > t);
    expect(game.g.s.lists[me].hand.some((id) => game.g.nameOf(game.g.s.objects[id]) === 'Counterspell')).toBe(true);
  });
});
