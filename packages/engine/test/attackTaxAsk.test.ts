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
function attack(game: GameImpl, me: PlayerId, opp: PlayerId, ids: ObjectId[], answer: (d: Decision, n: number) => boolean, blocks: { blocker: ObjectId; attacker: ObjectId }[] = [], pick: (d: Decision & { kind: 'chooseCards' }, n: number) => ObjectId[] = (d) => d.from) {
  const asks: Decision[] = [];
  game.g.player(me).stops.autoPay = 'never';
  let done = false;
  drive(game, (p, gm) => {
    const d = p.decision as Decision;
    if (gm.g.s.activePlayer !== me) return 'stop';
    if (d.combatCost) {
      asks.push(d);
      if (d.kind === 'chooseOption') return { kind: 'options', ids: [answer(d, asks.length) ? 'yes' : 'no'] };
      if (d.kind === 'chooseCards') return { kind: 'cards', cards: pick(d, asks.length) };
      if (d.kind === 'payMana') return answer(d, asks.length) ? { kind: 'payMana', auto: true } : { kind: 'cancel' };
    }
    if (d.kind === 'declareAttackers') { const now = !done && p.player === me; done ||= now; return { kind: 'attackers', attacks: now ? ids.map((attacker) => ({ attacker, target: { kind: 'player' as const, id: opp } })) : [] }; }
    if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks };
    return botRespond(gm, p.player as PlayerId) as never;
  });
  return asks;
}
const states = (d: Decision) => d.combatCost!.creatures.map((x) => x.state);

describe('paying to attack', () => {
  const five = () => {
    const x = setup(['Grizzly Bears', 'Hill Giant', 'Grizzly Bears', 'Wastes', 'Wastes', 'Wastes', 'Wastes'], [], ['Ghostly Prison']);
    const [b1, b2] = all(x.game, x.me, 'Grizzly Bears'); const [giant] = all(x.game, x.me, 'Hill Giant');
    return { ...x, b1, b2, giant };
  };
  const attackers = (game: GameImpl) => game.g.s.log.find((l) => / attacks .* with /.test(l.text))?.text.match(/o\d+/g) ?? [];

  it('several attackers: one choice of which to pay for, then one payment', () => {
    const { game, me, opp, b1, b2, giant } = five();
    const asks = attack(game, me, opp, [b1, giant, b2], () => true, [], () => [b2, b1]);
    expect(asks.map((d) => d.prompt)).toEqual(['Which attackers do you pay for?', 'Pay {4} for 2 creatures to attack']);
    const [ask] = asks;
    expect(ask).toMatchObject({ kind: 'chooseCards', from: [b1, giant, b2], min: 0, max: 3, rule: { total: { max: 5, value: { [b1]: 2, [giant]: 2, [b2]: 2 } } }, combatCost: { by: ['Ghostly Prison'] } });
    expect(ask.kind === 'chooseCards' && ask.suggested).toBeUndefined(); // 6 to pay, 5 lands (one played this turn)
    expect(states(asks[1])).toEqual(['now', 'unpaid', 'now']);
    expect(attackers(game)).toEqual([b1, b2]);
    expect(logged(game, new RegExp(`doesn't pay the attack tax, so \\[\\[${giant}\\]\\] doesn't attack`))).toBe(true);
  });

  it('offers all of them ticked when you can afford all, and one pick names the creature', () => {
    const { game, me, opp, b1, giant } = five();
    const asks = attack(game, me, opp, [b1, giant], () => true, [], () => [giant]);
    expect(asks[0].kind === 'chooseCards' && asks[0].suggested).toEqual([b1, giant]);
    expect(asks[1].prompt).toBe(`Pay {2} for Hill Giant to attack ${game.g.pn(opp)}`);
    expect(attackers(game)).toEqual([giant]);
  });

  it('taking the payment back returns to the choice', () => {
    const { game, me, opp, b1, giant } = five();
    const asks = attack(game, me, opp, [b1, giant], (_d, n) => n > 2, [], (_d, n) => (n === 1 ? [b1, giant] : [giant]));
    expect(asks.map((d) => d.kind)).toEqual(['chooseCards', 'payMana', 'chooseCards', 'payMana']);
    expect(attackers(game)).toEqual([giant]);
  });

  it('paying for none, or having no mana at all, attacks with none of them', () => {
    const { game, me, opp, b1, giant } = five();
    expect(attack(game, me, opp, [b1, giant], () => true, [], () => [])).toHaveLength(1);
    expect(attackers(game)).toEqual([]);
    const poor = setup(['Grizzly Bears', 'Hill Giant'], [], ['Ghostly Prison']);
    const ids = [...all(poor.game, poor.me, 'Grizzly Bears'), ...all(poor.game, poor.me, 'Hill Giant')];
    expect(attack(poor.game, poor.me, poor.opp, ids, () => true)).toHaveLength(0);
    expect(logged(poor.game, /can't pay for any of the attackers \(Ghostly Prison\)/)).toBe(true);
  });

  it('a creature nobody taxes is not in the choice and still attacks', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Hill Giant', 'Wastes', 'Wastes'], [], ['Ghostly Prison'], [], 3);
    const third = game.g.s.seatOrder.find((p) => p !== me && p !== opp)!;
    const [bear] = all(game, me, 'Grizzly Bears'); const [giant] = all(game, me, 'Hill Giant');
    let done = false; const asks: Decision[] = [];
    drive(game, (p, gm) => {
      const d = p.decision as Decision;
      if (gm.g.s.activePlayer !== me) return 'stop';
      if (d.combatCost) asks.push(d);
      if (d.kind === 'declareAttackers') { const now = !done && p.player === me; done ||= now; return { kind: 'attackers', attacks: now ? [{ attacker: bear, target: { kind: 'player', id: opp } }, { attacker: giant, target: { kind: 'player', id: third } }] : [] }; }
      if (d.combatCost && d.kind === 'chooseOption') return { kind: 'options', ids: ['no'] };
      return botRespond(gm, p.player as PlayerId) as never;
    });
    expect(asks.map((d) => d.combatCost!.creatures.map((x) => x.id))).toEqual([[bear]]);
    expect(attackers(game)).toEqual([giant]);
  });

  it.each(['easy', 'normal', 'hard'] as const)('a %s bot pays for its strongest attackers', (level) => {
    const { game, me, opp, b1, b2, giant } = five();
    attack(game, me, opp, [b1, giant, b2], () => true, [], (d) => { const r = botRespond(game, me, level as never) as { cards: ObjectId[] }; expect(r.cards).toHaveLength(2); void d; return r.cards; });
    expect(attackers(game)).toContain(giant);
    expect(attackers(game)).toHaveLength(2);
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
