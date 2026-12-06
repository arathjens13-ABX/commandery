import { registerEffect } from '../registry.js';
import { moveObject } from '../ops.js';
import { playersOf, num } from './util.js';
import type { Ctx } from '../registry.js';
import type { Gen } from '../util.js';
import type { PlayerId } from '@commandery/shared';

/** Reorders `ids` (top-first piles) back into the library. */
export function placeOnLibrary(ctx: Ctx, player: PlayerId, taken: string[], top: string[], bottom: string[]): void {
  const lib = ctx.g.s.lists[player].library;
  const set = new Set(taken);
  const rest = lib.filter((id) => !set.has(id));
  // lib array: index 0 = bottom, last = top
  const newLib = [...[...bottom].reverse(), ...rest, ...[...top].reverse()];
  ctx.g.s.lists[player].library = newLib;
  ctx.g.touch();
}

function* lookAtTop(ctx: Ctx, player: PlayerId, n: number): Gen<string[]> {
  const lib = ctx.g.s.lists[player].library;
  return lib.slice(-n).reverse();
}

registerEffect('Scry', {
  handledParams: ['ScryNum', 'Defined', 'ValidTgts'],
  *resolve(ctx, ab) {
    const n = num(ctx, ab, 'ScryNum', 1);
    for (const p of playersOf(ctx, ab, 'You')) {
      const cards = yield* lookAtTop(ctx, p, n);
      if (!cards.length) continue;
      const resp = yield {
        kind: 'arrange', player: p, prompt: `Scry ${cards.length}: choose the cards to keep on top (in order) and those to put on the bottom`, sourceId: ctx.source?.id, cards,
        piles: [{ id: 'top', label: 'Top of library', min: 0, max: cards.length, ordered: true }, { id: 'bottom', label: 'Bottom of library', min: 0, max: cards.length, ordered: true }],
      };
      const top = resp.kind === 'arrange' ? resp.piles['top'] ?? cards : cards;
      const bottom = resp.kind === 'arrange' ? resp.piles['bottom'] ?? [] : [];
      placeOnLibrary(ctx, p, cards, top, bottom);
      ctx.g.log(`${ctx.g.pn(p)} scries ${cards.length}.`);
    }
  },
});

registerEffect('Surveil', {
  handledParams: ['Amount', 'Defined', 'ValidTgts'],
  *resolve(ctx, ab) {
    const n = num(ctx, ab, 'Amount', 1);
    for (const p of playersOf(ctx, ab, 'You')) {
      const cards = yield* lookAtTop(ctx, p, n);
      if (!cards.length) continue;
      const resp = yield {
        kind: 'arrange', player: p, prompt: `Surveil ${cards.length}: choose the cards to keep on top (in order) and those to put into your graveyard`, sourceId: ctx.source?.id, cards,
        piles: [{ id: 'top', label: 'Top of library', min: 0, max: cards.length, ordered: true }, { id: 'graveyard', label: 'Graveyard', min: 0, max: cards.length, ordered: false }],
      };
      const top = resp.kind === 'arrange' ? resp.piles['top'] ?? cards : cards;
      const gy = resp.kind === 'arrange' ? resp.piles['graveyard'] ?? [] : [];
      placeOnLibrary(ctx, p, cards, top, []);
      for (const id of gy) yield* moveObject(ctx.g, id, 'graveyard', { cause: 'surveil' });
      ctx.g.log(`${ctx.g.pn(p)} surveils ${cards.length}.`);
    }
  },
});
