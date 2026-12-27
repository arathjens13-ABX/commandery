// Ancient Silver Dragon: its combat-damage trigger rolls a d20 and draws exactly that many cards, and the roll is in
// the log for the table's dice animation ("P1 rolls a d20: N.", after "[[oX]] triggers: ...").
import { it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import { botRespond } from '../src/bot.js';
import { drive, objs } from './helpers.js';
import { setup } from './boardSetup.js';

it('Ancient Silver Dragon draws as many cards as the d20 shows, and logs the roll after its trigger', () => {
  for (const seed of [0, 1, 2]) {
    const { game, me } = setup(['Ancient Silver Dragon'], [], [], Array.from({ length: 30 }, () => 'Island'));
    for (let i = 0; i < seed; i++) game.g.int(20); // vary the roll
    const opp = (me === 'p1' ? 'p2' : 'p1') as PlayerId;
    const dragon = game.g.s.battlefield.find((id) => game.g.s.objects[id].controller === me)! as ObjectId;
    game.g.s.objects[dragon].sick = false;
    game.g.touch();
    game.refreshPending();
    const hand0 = objs(game, 'hand', me).length;
    let done = false;
    drive(game, (p, gm) => {
      if (p.decision.kind === 'priority' && gm.g.s.step === 'main2' && gm.g.s.activePlayer === me) return 'stop';
      if (p.decision.kind === 'declareAttackers') {
        if (p.player !== me || done) return { kind: 'attackers', attacks: [] };
        done = true;
        return { kind: 'attackers', attacks: [{ attacker: dragon, target: { kind: 'player', id: opp } }] };
      }
      if (p.decision.kind === 'declareBlockers') return { kind: 'blockers', blocks: [] };
      return botRespond(gm, p.player as PlayerId) as never;
    });
    const log = game.g.s.log.map((l) => l.text);
    const ri = log.findIndex((t) => /rolls a d20: \d+\.$/.test(t));
    expect(ri).toBeGreaterThan(0);
    expect(log[ri - 1]).toMatch(/^\[\[o\d+\]\] triggers: Whenever Ancient Silver Dragon deals combat damage/);
    const n = Number(/: (\d+)\.$/.exec(log[ri]!)![1]);
    // the bot policy may play a land for me afterwards, so count the draw from the log line that follows
    expect(log[ri + 1]).toBe(n === 1 ? `${game.g.pn(me)} draws a card.` : `${game.g.pn(me)} draws ${n} cards.`);
    expect(objs(game, 'hand', me).length - hand0).toBeGreaterThanOrEqual(n - 1);
  }
}, 30_000); // three games on the full card database: over 5 s on a busy CI machine
