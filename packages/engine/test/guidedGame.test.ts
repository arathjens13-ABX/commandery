// Guided first game: doing only what the coach says teaches every lesson
import { describe, expect, it } from 'vitest';
import type { DecisionResponse, GameView, LegalAction, PlayerId } from '@commandery/shared';
import { createGame, replayGame, type GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { loadDbSync, loadPrecons, seatFromPrecon } from '../src/tools/shared.js';
import { GUIDED } from '../../../apps/server/src/guided.js';
import { LESSONS, bestBlock, coachTip, lessonsIn } from '../../../apps/web/src/game/coachTips.js';

const db = loadDbSync();
const precons = loadPrecons('commander');
const side = (precon: string, id: string) => seatFromPrecon(db, precons.find((p) => p.id === precon)!, id)!;
const config = (seed: string) => ({
  gameId: `g${seed}`, format: 'commander' as const, seed: `${seed}${'ab'.repeat(16)}`, rated: false, cards: db, randomizeFirst: false,
  seats: [side(GUIDED.you.precon, 'me'), side(GUIDED.bot.precon, 'bot')], opening: { me: GUIDED.you.top, bot: GUIDED.bot.top },
});

/** Null when the coach leaves the choice open */
function follow(v: GameView): DecisionResponse | null {
  const d = v.pending!.mine ? v.pending!.decision : null;
  const tip = coachTip(v)!;
  if (!d) return null;
  const act = (f: (a: LegalAction) => boolean): DecisionResponse => ({ kind: 'action', actionId: (d as { actions: LegalAction[] }).actions.find(f)!.id });
  switch (d.kind) {
    case 'mulligan': return { kind: 'mulligan', keep: tip.press === 'keep' };
    case 'priority':
      if (tip.cards) return act((a) => 'card' in a && a.card === tip.cards![0] && (a.type === 'cast' || a.type === 'playLand'));
      return act((a) => a.type === 'pass' && (tip.press === 'endOfTurn' ? a.until === 'endOfTurn' : !a.until));
    case 'declareAttackers': return { kind: 'attackers', attacks: (tip.cards ?? []).map((attacker) => ({ attacker, target: d.attackers.find((a) => a.id === attacker)!.canAttack[0]! })) };
    case 'declareBlockers': { const b = bestBlock(v, d); return { kind: 'blockers', blocks: b ? [{ blocker: b.blocker, attacker: b.attacker }] : [] }; }
    case 'payMana': return d.canAutoPay ? { kind: 'payMana', auto: true } : null;
    default: return null;
  }
}

function play(seed: string, turns = 40) {
  const cfg = config(seed);
  const game = createGame(cfg) as GameImpl;
  const learned = new Map<string, number>();
  for (let i = 0; i < 20_000 && !game.isOver(); i++) {
    const p = game.pending()!;
    const t = game.g.s.turn;
    if (t > turns) break;
    let r: DecisionResponse;
    if (p.player === 'me') {
      const v = game.view('me');
      const tip = coachTip(v);
      expect(tip, p.decision.kind).toBeTruthy();
      for (const id of tip!.cards ?? []) expect(v.objects[id], tip!.id).toBeTruthy();
      r = follow(v) ?? botRespond(game, 'me' as PlayerId, 'normal');
      for (const l of lessonsIn(v, p.decision, r)) if (!learned.has(l)) learned.set(l, t);
    } else r = botRespond(game, p.player as PlayerId, 'normal');
    expect(game.respond(p.player, p.decision.id, r)).toEqual({ ok: true });
  }
  return { game, cfg, learned, turn: game.g.s.turn, winner: game.result()?.winner ?? null };
}

describe('guided first game', () => {
  it('deals the same start whatever the seed, and a rebuilt game matches', () => {
    for (const seed of ['one', 'two']) {
      const { game, cfg } = play(seed, 2);
      const log = game.inputLog();
      expect(replayGame(cfg, log).digest()).toBe(game.digest());
      const start = createGame(cfg) as GameImpl;
      expect(start.g.s.startingPlayer).toBe('me');
      const v = start.view('me');
      expect(v.zones.me!.hand.map((id) => v.objects[id]!.name)).toEqual(GUIDED.you.top.slice(0, 7));
      expect(start.g.s.lists.me!.library.length + 7).toBe(99);
    }
  });

  it('the decks hold every card of the prepared start', () => {
    for (const s of [GUIDED.you, GUIDED.bot]) {
      const names = side(s.precon, 'x').library.map((c) => c.name);
      for (const n of new Set(s.top)) expect(names.filter((x) => x === n).length, n).toBeGreaterThanOrEqual(s.top.filter((x) => x === n).length);
    }
  });

  it('following the coach covers every lesson by the bot\'s fourth turn, and wins', () => {
    for (let i = 0; i < 5; i++) {
      const { learned, winner } = play(`seed${i}`, 60);
      expect([...learned.keys()].sort(), `seed${i}`).toEqual(LESSONS.map(([id]) => id).sort());
      expect(Math.max(...learned.values()), `seed${i}`).toBeLessThanOrEqual(8);
      expect(winner, `seed${i}`).toBe('me');
    }
  }, 60_000);
});
