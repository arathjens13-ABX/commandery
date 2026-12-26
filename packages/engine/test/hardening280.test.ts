import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

/** Casts `spell` and returns the first card choice it asks for. */
function asked(spell: string, board: ConstructorParameters<typeof Play>[0]) {
  let seen: { from: string[]; suggested?: string[] } | undefined;
  const g = new Play(board);
  // watch the questions the harness answers on the way
  const harness = g as unknown as { answer(d: { kind: string; from: string[]; suggested?: string[] }, a: unknown): unknown };
  const answer = harness.answer.bind(g);
  harness.answer = (d, a) => { if (d.kind === 'chooseCards') seen ??= d; return answer(d, a); };
  g.cast(spell);
  return { g, seen };
}

describe('the only card on offer comes already picked', () => {
  it('Ureni finding one Dragon among eight', () => {
    const { seen } = asked('Ureni of the Unwritten', { hand: ['Ureni of the Unwritten'], library: ['Scion of the Ur-Dragon', 'Island', 'Island', 'Island'] });
    expect(seen?.from).toHaveLength(1);
    expect(seen?.suggested).toEqual(seen?.from);
  });

  it('nothing is picked for you when there is a real choice', () => {
    const { seen } = asked('Ureni of the Unwritten', { hand: ['Ureni of the Unwritten'], library: ['Scion of the Ur-Dragon', 'Balefire Dragon', 'Island'] });
    expect(seen?.from).toHaveLength(2);
    expect(seen?.suggested).toBeUndefined();
  });
});
