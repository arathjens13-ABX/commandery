/** effects on "all ..." permanents only touch the permanents of the player they name */
import { describe, expect, it } from 'vitest';
import type { PlayerId } from '@commandery/shared';
import { Play, type Board } from './play.js';
import { drive, pend } from './helpers.js';
import { botRespond } from '../src/bot.js';

const BEARS = ['Grizzly Bears', 'Hill Giant', 'Raging Goblin', 'Craw Wurm'];
const creatures = (g: Play, who: PlayerId) => BEARS.filter((n) => g.all(n, who).length);
/** Play on to the next turn; every player asked by the Archfiend keeps the named creatures. */
function endTurn(g: Play, keep: string[]): PlayerId[] {
  const asked: PlayerId[] = [];
  const turn = g.game.g.s.turn;
  drive(g.game, (p, gm) => {
    const d = p.decision;
    if (d.kind === 'priority') return gm.g.s.turn > turn && gm.g.s.step === 'main1' ? 'stop' : undefined;
    if (d.kind === 'declareAttackers') return { kind: 'attackers', attacks: [] };
    if (d.kind === 'chooseCards' && /creatures to keep/i.test(d.prompt)) {
      asked.push(p.player as PlayerId);
      return { kind: 'cards', cards: keep.map((n) => g.all(n, p.player as PlayerId)[0]?.id).filter(Boolean) };
    }
    return botRespond(gm, p.player as PlayerId) as never;
  });
  return asked;
}
const table = (b: Partial<Board> = {}) => new Play({ mine: BEARS, theirs: BEARS, others: [BEARS, BEARS], ...b });

describe('Archfiend of Depravity', () => {
  it("in an opponent's hands: my end step costs only me creatures, nobody else's turn does", () => {
    const g = table({ theirs: [...BEARS, 'Archfiend of Depravity'] });
    const seats = g.game.g.alivePlayers().map((p) => p.id);
    const [third, fourth] = seats.filter((p) => p !== g.me && p !== g.opp);
    expect(endTurn(g, ['Hill Giant', 'Craw Wurm'])).toEqual([g.me]);
    expect(creatures(g, g.me)).toEqual(['Hill Giant', 'Craw Wurm']);
    for (const p of [g.opp, third, fourth]) expect(creatures(g, p)).toEqual(BEARS);
    // its controller's own turn: nothing
    expect(endTurn(g, [])).toEqual([]);
    for (const p of [g.opp, third, fourth]) expect(creatures(g, p)).toEqual(BEARS);
    // the third player's turn: only theirs, and my two stay
    expect(endTurn(g, ['Grizzly Bears'])).toEqual([third]);
    expect(creatures(g, third)).toEqual(['Grizzly Bears']);
    expect(creatures(g, g.me)).toEqual(['Hill Giant', 'Craw Wurm']);
    expect(creatures(g, g.opp)).toEqual(BEARS);
    expect(creatures(g, fourth)).toEqual(BEARS);
    expect(g.all('Archfiend of Depravity', g.opp)).toHaveLength(1);
  });

  it('under my control: not on my turn, and mine and the Archfiend stay on theirs', () => {
    const g = table({ mine: [...BEARS, 'Archfiend of Depravity'] });
    expect(endTurn(g, [])).toEqual([]);
    expect(creatures(g, g.me)).toEqual(BEARS);
    expect(endTurn(g, [])).toEqual([g.opp]);
    expect(creatures(g, g.opp)).toEqual([]);
    expect(creatures(g, g.me)).toEqual(BEARS);
    expect(g.all('Archfiend of Depravity')).toHaveLength(1);
  });

  it('a bot keeps its two best creatures', () => {
    const g = table({ mine: ['Archfiend of Depravity'] });
    g.toOpponentsTurn().toMyNextTurn();
    expect(creatures(g, g.opp).sort()).toEqual(['Craw Wurm', 'Hill Giant']);
  });

  it('a copy (Clone) works for whoever controls it', () => {
    const g = table({ hand: ['Clone'], theirs: [...BEARS, 'Archfiend of Depravity'] });
    g.cast('Clone', { option: /yes|copy/i, cards: ['Archfiend of Depravity'] });
    expect(g.all('Archfiend of Depravity')).toHaveLength(1);
    expect(endTurn(g, ['Archfiend of Depravity', 'Craw Wurm'])).toEqual([g.me]); // theirs, on my turn
    expect(creatures(g, g.me)).toEqual(['Craw Wurm']);
    expect(endTurn(g, ['Archfiend of Depravity', 'Hill Giant'])).toEqual([g.opp]); // mine, on theirs
    expect(creatures(g, g.opp)).toEqual(['Hill Giant']);
    expect(creatures(g, g.me)).toEqual(['Craw Wurm']);
    expect(g.all('Archfiend of Depravity')).toHaveLength(1);
  });

  it('after a change of control it is the new controller whose opponents pay', () => {
    const g = table({ hand: ['Control Magic'], theirs: [...BEARS, 'Archfiend of Depravity'] });
    g.cast('Control Magic', { targets: ['Archfiend of Depravity'] });
    expect(g.all('Archfiend of Depravity')).toHaveLength(1);
    expect(endTurn(g, [])).toEqual([]);
    expect(creatures(g, g.me)).toEqual(BEARS);
    expect(endTurn(g, ['Craw Wurm'])).toEqual([g.opp]);
    expect(creatures(g, g.opp)).toEqual(['Craw Wurm']);
    expect(creatures(g, g.me)).toEqual(BEARS);
  });

  it('killed with its ability on the stack, it still spares what was chosen and everybody else', () => {
    const g = table({ mine: [...BEARS, 'Archfiend of Depravity'], hand: ['Murder'] });
    endTurn(g, []);
    drive(g.game, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'priority') return gm.g.s.stack.length ? 'stop' : undefined;
      if (d.kind === 'declareAttackers') return { kind: 'attackers', attacks: [] };
      return botRespond(gm, p.player as PlayerId) as never;
    });
    while (pend(g.game).player !== g.me) drive(g.game, (p) => (p.player === g.me ? 'stop' : undefined));
    g.cast('Murder', { targets: ['Archfiend of Depravity'], cards: ['Hill Giant', 'Craw Wurm'] });
    expect(g.all('Archfiend of Depravity')).toHaveLength(0);
    expect(creatures(g, g.opp)).toEqual(['Hill Giant', 'Craw Wurm']);
    expect(creatures(g, g.me)).toEqual(BEARS);
  });
});

describe('the same for others', () => {
  const frozen = (g: Play, who: PlayerId) => creatures(g, who).filter((n) => g.find(n, who).special?.skipNextUntap);
  it('Sleep only keeps the target player\'s creatures from untapping', () => {
    const g = table({ hand: ['Sleep'] });
    g.cast('Sleep', { targets: ['opp'] });
    expect(frozen(g, g.opp)).toEqual(BEARS);
    for (const p of g.game.g.alivePlayers().map((x) => x.id).filter((x) => x !== g.opp)) expect(frozen(g, p)).toEqual([]);
  });

  it('Concussive Bolt only stops the target player\'s creatures from blocking', () => {
    const g = table({ mine: [...BEARS, 'Ornithopter', 'Memnite', 'Phyrexian Walker'], hand: ['Concussive Bolt'] });
    g.cast('Concussive Bolt', { targets: ['opp'] });
    const effects = g.game.g.s.effects.filter((e) => e.mods.addKeywords?.some((k) => /can't block/.test(k)));
    const hit = effects.flatMap((e) => (e.objs ?? []).map((id) => g.game.g.s.objects[id].controller));
    expect(new Set(hit)).toEqual(new Set([g.opp]));
    expect(hit).toHaveLength(BEARS.length);
  });

  it('Winds of Change shuffles hands and draws as many', () => {
    const g = table({ hand: ['Winds of Change', 'Craw Wurm'], theirHand: ['Hill Giant', 'Hill Giant'] });
    g.cast('Winds of Change');
    expect(g.zone('hand')).toHaveLength(1);
    expect(g.zone('hand', g.opp)).toHaveLength(2);
  });

  it('Wheel of Potential leaves the hands of players who keep them', () => {
    const g = new Play({ hand: ['Wheel of Potential', 'Craw Wurm'], theirHand: ['Hill Giant', 'Hill Giant'] });
    g.cast('Wheel of Potential', { option: /^(No|Keep)/i, number: 3 });
    expect(g.zone('hand')).toEqual(['Craw Wurm']);
    expect(g.zone('hand', g.opp)).toEqual(['Hill Giant', 'Hill Giant']);
  });
});
