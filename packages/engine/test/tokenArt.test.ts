// Token copies carry the picture of what they copy, so the table never has to draw them as text.
import { expect, it } from 'vitest';
import { newGame, put } from './helpers.js';
import { createToken } from '../src/ops.js';

function make(gen: Generator<unknown, unknown, never>) { let r = gen.next(); while (!r.done) r = gen.next(undefined as never); return r.value as { id: string }; }

it('a token copy shows the copied card, and a copy of that copy does too', () => {
  const game = newGame();
  const srcId = put(game, 'p1', 'Grizzly Bears');
  const g = game.g;
  const src = g.obj(srcId)!;
  const one = make(createToken(g, g.face(src), 'copy', 'p1', { like: src }) as never);
  const two = make(createToken(g, g.face(g.obj(one.id)!), 'copy', 'p1', { like: g.obj(one.id)! }) as never);
  for (const t of [one, two]) expect(game.view('p2').objects[t.id]).toMatchObject({ isToken: true, artCardId: src.cardId });
});
