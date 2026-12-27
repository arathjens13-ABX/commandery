// Ghostly Prison and friends: every ask says which creature it is for (AGR 2026-12-27).
import { describe, expect, it } from 'vitest';
import type { Decision, ObjectId, PlayerId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { drive, nameOf } from './helpers.js';
import { setup } from './boardSetup.js';

const all = (game: GameImpl, pid: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === pid && nameOf(game, id as ObjectId) === name) as ObjectId[];
const logged = (game: GameImpl, re: RegExp) => game.g.s.log.some((l) => re.test(l.text));

/** `me` attacks with `ids`; every ask about combat costs goes through `answer` (yes / no) and is returned. */
function attack(game: GameImpl, me: PlayerId, opp: PlayerId, ids: ObjectId[], answer: (d: Decision, n: number) => boolean, blocks: { blocker: ObjectId; attacker: ObjectId }[] = []) {
  const asks: Decision[] = [];
  game.g.player(me).stops.autoPay = 'never';
  let done = false;
  drive(game, (p, gm) => {
    const d = p.decision as Decision;
    if (gm.g.s.activePlayer !== me) return 'stop';
    if (d.combatCost) {
      asks.push(d);
      if (d.kind === 'chooseOption') return { kind: 'options', ids: [answer(d, asks.length) ? 'yes' : 'no'] };
      if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
    }
    if (d.kind === 'declareAttackers') { const now = !done && p.player === me; done ||= now; return { kind: 'attackers', attacks: now ? ids.map((attacker) => ({ attacker, target: { kind: 'player' as const, id: opp } })) : [] }; }
    if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks };
    return botRespond(gm, p.player as PlayerId) as never;
  });
  return asks;
}
const states = (d: Decision) => d.combatCost!.creatures.map((x) => x.state);

describe('paying to attack', () => {
  it('names the one attacker each ask is for, and where the others stand', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Hill Giant', 'Grizzly Bears', 'Wastes', 'Wastes', 'Wastes', 'Wastes'], [], ['Ghostly Prison']);
    const [b1, b2] = all(game, me, 'Grizzly Bears'); const [giant] = all(game, me, 'Hill Giant');
    // 6 to pay and 4 lands: straight to one at a time. Bears yes, Giant no, second Bears yes
    const asks = attack(game, me, opp, [b1, giant, b2], (d) => !/Hill Giant/.test(d.prompt));
    const text = asks.map((d) => d.prompt);
    expect(text).toEqual([
      'Pay {2} for Grizzly Bears to attack P2?', 'Pay {2} for Grizzly Bears to attack P2',
      'Pay {2} for Hill Giant to attack P2?',
      'Pay {2} for Grizzly Bears to attack P2?', 'Pay {2} for Grizzly Bears to attack P2',
    ].map((t) => t.replace('P2', game.g.pn(opp))));
    expect(asks.map(states)).toEqual([['now', 'waiting', 'waiting'], ['now', 'waiting', 'waiting'], ['paid', 'now', 'waiting'], ['paid', 'unpaid', 'now'], ['paid', 'unpaid', 'now']]);
    expect(asks[3].combatCost!.creatures.map((x) => x.id)).toEqual([b1, giant, b2]);
    expect(asks[0].combatCost!.by).toEqual(['Ghostly Prison']);
    expect(logged(game, new RegExp(`doesn't pay the attack tax, so \\[\\[${giant}\\]\\] doesn't attack`))).toBe(true);
  });

  it('asks for all of them together when you can afford it, then one by one if you say no', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Hill Giant', 'Wastes', 'Wastes', 'Wastes', 'Wastes'], [], ['Ghostly Prison']);
    const ids = [...all(game, me, 'Grizzly Bears'), ...all(game, me, 'Hill Giant')];
    const asks = attack(game, me, opp, ids, (_d, n) => n > 1);
    expect(asks[0].prompt).toBe('Pay {4} for all 2 creatures to attack?');
    expect(states(asks[0])).toEqual(['now', 'now']);
    expect(asks[0].kind === 'chooseOption' && asks[0].options[1].hint).toBe('choose one by one');
    expect(asks[1].prompt).toMatch(/Pay \{2\} for Grizzly Bears/);
    expect(asks.at(-1)!.prompt).toMatch(/Pay \{2\} for Hill Giant/);
    expect(logged(game, /doesn't pay the attack tax/)).toBe(false);
  });

  it('paying for all of them at once attacks with all of them', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Hill Giant', 'Wastes', 'Wastes', 'Wastes', 'Wastes'], [], ['Ghostly Prison']);
    const asks = attack(game, me, opp, [...all(game, me, 'Grizzly Bears'), ...all(game, me, 'Hill Giant')], () => true);
    expect(asks.map((d) => d.kind)).toEqual(['chooseOption', 'payMana']);
    expect(logged(game, /attacks .* with \[\[o\d+\]\], \[\[o\d+\]\]/)).toBe(true);
  });

  it('only names the cards that tax this attack, and adds two of them up', () => {
    const { game, me, opp } = setup(['Propaganda', 'Hill Giant', 'Wastes', 'Wastes', 'Wastes', 'Wastes'], [], ['Ghostly Prison', 'Sphere of Safety']);
    const asks = attack(game, me, opp, all(game, me, 'Hill Giant'), () => true);
    expect(asks[0].combatCost!.by).toEqual(['Ghostly Prison', 'Sphere of Safety']);
    expect(asks[0].prompt).toMatch(/^Pay \{4\} for Hill Giant to attack/);
  });
});

describe('paying to block', () => {
  it('names the blocker and what it blocks', () => {
    const { game, me, opp } = setup(['Archangel of Tithes', 'Hill Giant'], [], ['Grizzly Bears', 'Wastes', 'Wastes']);
    const [angel] = all(game, me, 'Archangel of Tithes'); const [giant] = all(game, me, 'Hill Giant'); const [bear] = all(game, opp, 'Grizzly Bears');
    const asks = attack(game, me, opp, [angel, giant], () => true, [{ blocker: bear, attacker: giant }]);
    expect(asks[0].prompt).toBe('Pay {1} for Grizzly Bears to block Hill Giant?');
    expect(asks[0].combatCost).toEqual({ doing: 'block', creatures: [{ id: bear, state: 'now' }], by: ['Archangel of Tithes'] });
  });
});
