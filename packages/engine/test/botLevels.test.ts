// Bot difficulty: easy slips up, hard plans. No level may use cards it can't see.
import { describe, it, expect } from 'vitest';
import { BOT_LEVELS, type BotLevel, type DecisionResponse, type ObjectId, type PlayerId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { createGame } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { createCardObject } from '../src/ops.js';
import { loadDbSync, loadPrecons, seatFromPrecon } from '../src/tools/shared.js';
import { drive } from './helpers.js';
import { c, setup } from './boardSetup.js';

const names = (game: GameImpl, ids: ObjectId[]) => ids.map((id) => game.g.nameOf(game.g.s.objects[id]));
const idOf = (game: GameImpl, name: string, pid: PlayerId) => game.g.battlefieldOf(pid).find((o) => game.g.nameOf(o) === name)!.id as ObjectId;
/** Runs bots until `level`'s bot `who` gives an answer of this kind, and returns it. */
function answer<K extends DecisionResponse['kind']>(game: GameImpl, who: PlayerId, level: BotLevel, kind: K): Extract<DecisionResponse, { kind: K }> {
  let got: DecisionResponse | undefined;
  drive(game, (p, gm) => {
    if (got) return 'stop';
    const r = botRespond(gm, p.player as PlayerId, level);
    if (p.player === who && r.kind === kind) { got = r; return 'stop'; }
    return r as never;
  });
  return got as Extract<DecisionResponse, { kind: K }>;
}
/** The opponent's turn: they attack with everything named, and my bot (at `level`) answers. */
function blocksAgainst(mine: string[], theirs: string[], level: BotLevel, life = 40) {
  const { game, me, opp } = setup(mine, [], theirs);
  game.g.player(me).life = life;
  const ids = theirs.map((n) => idOf(game, n, opp));
  let blocks: [string, string][] | undefined;
  drive(game, (p, gm) => {
    if (blocks) return 'stop';
    if (gm.g.s.activePlayer === me) return (p.decision.kind === 'declareAttackers' ? { kind: 'attackers', attacks: [] } : botRespond(gm, p.player as PlayerId)) as never;
    if (p.decision.kind === 'declareAttackers') return { kind: 'attackers', attacks: ids.map((id) => ({ attacker: id, target: { kind: 'player', id: me } })) };
    const r = botRespond(gm, p.player as PlayerId, level);
    if (r.kind === 'blockers') { blocks = r.blocks.map((b) => names(gm, [b.blocker, b.attacker]) as [string, string]); return 'stop'; }
    return r as never;
  });
  return blocks!;
}

describe('hard bot', () => {
  it('sees lethal through blockers: all in when only some attackers can be stopped', () => {
    const { game, me, opp } = setup(['Hill Giant', 'Hill Giant', 'Hill Giant'], [], ['Gigantosaurus']);
    game.g.player(opp).life = 6;
    expect(answer(game, me, 'hard', 'attackers').attacks).toHaveLength(3);
    const b = setup(['Hill Giant', 'Hill Giant', 'Hill Giant'], [], ['Gigantosaurus']);
    b.game.g.player(b.opp).life = 6;
    expect(answer(b.game, b.me, 'normal', 'attackers').attacks).toHaveLength(0); // the normal bot misses it
  });
  it('keeps home the blockers it needs to survive the next attack', () => {
    const { game, me } = setup(['Hill Giant', 'Hill Giant'], [], []);
    const opp = game.g.s.players.find((p) => p.id !== me)!.id;
    for (let i = 0; i < 2; i++) { const o = createCardObject(game.g, c('Gigantosaurus').id, opp, 'battlefield'); o.tapped = true; }
    game.g.touch(); game.refreshPending();
    game.g.player(me).life = 10;
    expect(answer(game, me, 'hard', 'attackers').attacks).toHaveLength(0);
  });
  it('gang-blocks a creature none of its blockers could kill alone', () => {
    const blocks = blocksAgainst(['Hill Giant', 'Hill Giant'], ['Rumbling Baloth'], 'hard', 12);
    expect(blocks).toEqual([['Hill Giant', 'Rumbling Baloth'], ['Hill Giant', 'Rumbling Baloth']]);
  });
  it('keeps a board wipe while it is the one ahead, and casts it when behind', () => {
    const lands = ['Plains', 'Plains', 'Plains']; // four mana with this turn's land: the commander costs five
    const cast = (mine: string[], theirs: string[]) => {
      const { game, me } = setup([...lands, ...mine], ['Wrath of God'], theirs);
      const turn = game.g.s.turn;
      drive(game, (p, gm) => (gm.g.s.turn > turn ? 'stop' : (botRespond(gm, p.player as PlayerId, 'hard') as never)));
      return names(game, game.g.s.lists[me].graveyard).includes('Wrath of God');
    };
    expect(cast(['Craw Wurm', 'Craw Wurm'], ['Grizzly Bears'])).toBe(false);
    expect(cast([], ['Craw Wurm', 'Craw Wurm'])).toBe(true);
  });
  it('aims burn at something it kills, not at the biggest creature', () => {
    const { game, me, opp } = setup(['Mountain'], ['Lightning Bolt'], ['Serra Angel', 'Hypnotic Specter', 'Craw Wurm']);
    const t = answer(game, me, 'hard', 'targets').targets;
    expect(Object.values(t).flat()).toEqual([{ kind: 'object', id: idOf(game, 'Hypnotic Specter', opp) }]);
  });
});

describe('easy bot', () => {
  it('casts at most one spell a turn and never counters', () => {
    const { game, me } = setup(['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest'], ['Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears']);
    let turn = game.g.s.turn, most = 0;
    drive(game, (p, gm) => {
      if (gm.g.s.turn > turn + 5) return 'stop';
      most = Math.max(most, gm.g.s.turnInfo.cast[me]?.length ?? 0);
      return botRespond(gm, p.player as PlayerId, 'easy') as never;
    });
    expect(most).toBe(1);
  });
});

describe('every level', () => {
  // The same game twice, except for what is in the opponent's hand and library. The bot must play both the same way.
  for (const level of BOT_LEVELS) it(`${level}: plays the same whatever the opponent secretly holds`, () => {
    const play = (secret: string[]) => {
      const { game, me, opp } = setup(['Forest', 'Forest', 'Forest', 'Mountain', 'Mountain', 'Serra Angel', 'Hill Giant'], ['Lightning Bolt', 'Craw Wurm', 'Hill Giant', 'Grizzly Bears', 'Shivan Dragon'], ['Grizzly Bears', 'Craw Wurm', 'Hypnotic Specter']);
      for (const n of secret) { createCardObject(game.g, c(n).id, opp, 'hand'); createCardObject(game.g, c(n).id, opp, 'library'); }
      game.g.touch(); game.refreshPending();
      const turn = game.g.s.turn, out: string[] = [];
      drive(game, (p, gm) => {
        if (gm.g.s.turn > turn + 1) return 'stop';
        const d = p.decision;
        if (p.player === me) { const r = botRespond(gm, me, level); out.push(JSON.stringify([d.kind, gm.g.s.step, r])); return r as never; }
        if (d.kind === 'priority') return { kind: 'action', actionId: d.actions.find((a) => a.type === 'pass' && !('until' in a && a.until))!.id };
        if (d.kind === 'declareAttackers') return { kind: 'attackers', attacks: d.attackers.map((a) => ({ attacker: a.id, target: a.canAttack[0] })) };
        if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks: [] };
        return botRespond(gm, p.player as PlayerId) as never;
      });
      return out;
    };
    const a = play(['Counterspell', 'Wrath of God', 'Fog']);
    expect(a.length).toBeGreaterThan(4);
    expect(play(['Gigantosaurus', 'Sol Ring', 'Lightning Bolt'])).toEqual(a);
  });

  it('gives only legal answers through a whole 4-player game with mixed levels', () => {
    const db = loadDbSync(), precons = loadPrecons();
    const seats = [];
    for (let k = 3; seats.length < 4; k += 11) { const s = seatFromPrecon(db, precons[k], `p${seats.length + 1}`); if (s) seats.push(s); }
    const game = createGame({ gameId: 'mixed', format: 'commander', seed: 'mixed-' + 'cd'.repeat(16), rated: false, seats, cards: db }) as GameImpl;
    const level: Record<string, BotLevel> = { p1: 'easy', p2: 'normal', p3: 'hard', p4: 'hard' };
    let rejected = 0;
    for (let i = 0; i < 40000 && !game.isOver(); i++) { const p = game.pending()!; if (!game.respond(p.player, p.decision.id, botRespond(game, p.player as PlayerId, level[p.player])).ok) { rejected++; game.timeoutDefault(); } }
    expect(rejected).toBe(0);
    expect(game.isOver()).toBe(true);
  }, 60000);
});
