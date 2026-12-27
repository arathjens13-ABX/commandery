/** "you may cast it": one question, asked of the player who casts, and saying no still does what comes next */
import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

/** every question asked, so a test can count them and see who was asked */
function watch(g: Play): { player: string; prompt: string }[] {
  const asked: { player: string; prompt: string }[] = [];
  const h = g as unknown as { answer(d: { player: string; prompt?: string }, a: unknown): unknown };
  const answer = h.answer.bind(g);
  h.answer = (d, a) => {
    asked.push({ player: d.player, prompt: String(d.prompt) });
    return answer(d, a);
  };
  return asked;
}

describe('Transforming Flourish at a four-player table', () => {
  const table = () => new Play({ hand: ['Transforming Flourish'], library: ['Craw Wurm'], theirs: ['Grizzly Bears'], theirLibrary: ['Hill Giant'], others: [['Elite Vanguard'], ['Hill Giant']] });

  it('asks the owner of the destroyed permanent once, only whether to cast the card', () => {
    const g = table();
    const asked = watch(g);
    g.cast('Transforming Flourish', { targets: ['Grizzly Bears'], option: /^(no)$/i });
    expect(g.all('Grizzly Bears')).toHaveLength(0);
    expect(asked.filter((q) => /do you want to do this/i.test(q.prompt))).toHaveLength(0);
    const casts = asked.filter((q) => /cast Hill Giant/.test(q.prompt));
    expect(casts.map((q) => q.player)).toEqual([g.opp]);
  });
});

describe('saying no to a free cast', () => {
  it('Chandra deals 2 damage to each opponent', () => {
    const g = new Play({ mine: ['Chandra, Torch of Defiance'], library: ['Shock'] });
    g.activate('Chandra, Torch of Defiance', /exile the top card/i, { option: /^no$/i });
    expect(g.life(g.opp)).toBe(38);
  });

  it('Breaching Dragonstorm puts the card into your hand', () => {
    const g = new Play({ hand: ['Breaching Dragonstorm'], library: ['Hill Giant'] });
    g.cast('Breaching Dragonstorm', { option: /^no$/i });
    const hand = g.game.g.s.lists[g.me].hand.map((i) => g.game.g.nameOf(g.game.g.obj(i)!));
    expect(hand).toContain('Hill Giant');
  });

  it('and saying yes casts it instead', () => {
    const g = new Play({ hand: ['Breaching Dragonstorm'], library: ['Hill Giant'] });
    const asked = watch(g);
    g.cast('Breaching Dragonstorm', { option: /^yes$/i });
    expect(g.all('Hill Giant')).toHaveLength(1);
    expect(asked.filter((q) => /do you want to do this/i.test(q.prompt))).toHaveLength(0);
  });
});
