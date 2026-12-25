import { topSlice } from '../util.js';
import { staticAmount } from '../statics.js';
import { emit } from '../events.js';
import { registerEffect } from '../registry.js';
import { moveObject } from '../ops.js';
import { playersOf, num } from './util.js';
import { replaceWithAction, applyVarReplacements } from '../replacements/lifeGain.js';
import { resolveDefinedPlayers } from '../resolve.js';
import type { Ctx } from '../registry.js';
import type { Gen } from '../util.js';
import type { PlayerId } from '@commandery/shared';

/** Reorders `ids` (top-first piles) back into the library. */
export function placeOnLibrary(ctx: Ctx, player: PlayerId, taken: string[], top: string[], bottom: string[]): void {
  if (ctx.g.player(player).status !== 'playing') return; // left the game while deciding: nothing goes back into their library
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
  return topSlice(lib, n).reverse();
}

registerEffect('Scry', {
  handledParams: ['ScryNum', 'Defined', 'ValidTgts'],
  *resolve(ctx, ab) {
    const n0 = num(ctx, ab, 'ScryNum', 1);
    for (const p of playersOf(ctx, ab, 'You')) {
      const n = n0 > 0 ? applyVarReplacements(ctx.g, 'Scry', p, { Num: n0 }).Num : n0;
      if (yield* replaceWithAction(ctx.g, 'Scry', p, n)) continue;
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
      emit(ctx.g, { type: 'Scry', player: p, amount: cards.length, extra: { bottom: bottom.length } });
    }
  },
});

registerEffect('Surveil', {
  handledParams: ['Amount', 'Defined', 'ValidTgts', 'RememberKept', 'RememberMoved'],
  *resolve(ctx, ab) {
    const n = num(ctx, ab, 'Amount', 1);
    for (const p of playersOf(ctx, ab, 'You')) {
      const cards = yield* lookAtTop(ctx, p, n + staticAmount(ctx.g, 'SurveilNum', p));
      if (!cards.length) continue;
      const resp = yield {
        kind: 'arrange', player: p, prompt: `Surveil ${cards.length}: choose the cards to keep on top (in order) and those to put into your graveyard`, sourceId: ctx.source?.id, cards,
        piles: [{ id: 'top', label: 'Top of library', min: 0, max: cards.length, ordered: true }, { id: 'graveyard', label: 'Graveyard', min: 0, max: cards.length, ordered: false }],
      };
      const top = resp.kind === 'arrange' ? resp.piles['top'] ?? cards : cards;
      const gy = resp.kind === 'arrange' ? resp.piles['graveyard'] ?? [] : [];
      placeOnLibrary(ctx, p, cards, top, []);
      for (const id of gy) {
        const m = yield* moveObject(ctx.g, id, 'graveyard', { cause: 'surveil' });
        if (m && ab.params.RememberMoved === 'True') ctx.remembered.push(m.id);
      }
      if (ab.params.RememberKept === 'True') ctx.remembered.push(...top);
      ctx.g.log(`${ctx.g.pn(p)} surveils ${cards.length}.`);
      const tl = (ctx.g.s.turnInfo.tally ??= {}); tl[`surveil:${p}`] = (tl[`surveil:${p}`] ?? 0) + 1;
      emit(ctx.g, { type: 'Surveil', player: p, amount: cards.length, extra: { graveyard: gy.length } });
    }
  },
});

// "Look at the top N cards of target player's library, then put them back in any order [. You may have that player shuffle.]"
registerEffect('RearrangeTopOfLibrary', {
  handledParams: ['NumCards', 'Defined', 'ValidTgts', 'MayShuffle', 'RearrangePlayer', 'TgtPrompt'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const n = num(ctx, ab, 'NumCards', 1);
    const who = ab.params.RearrangePlayer ? resolveDefinedPlayers(ctx, ab.params.RearrangePlayer)[0] ?? ctx.controller : ctx.controller;
    for (const p of playersOf(ctx, ab, 'You')) {
      const cards = yield* lookAtTop(ctx, p, n);
      if (!cards.length) continue;
      if (ab.params.MayShuffle === 'True') {
        const resp = yield { kind: 'chooseOption', purpose: 'optional', player: who, prompt: `${ctx.sourceName}: shuffle ${g.pn(p)}'s library instead of reordering the top ${cards.length}?`, sourceId: ctx.source?.id, options: [{ id: 'no', label: 'Put them back in any order' }, { id: 'yes', label: 'Shuffle' }], min: 1, max: 1, cancellable: false };
        if (resp.kind === 'options' && resp.ids[0] === 'yes') {
          g.s.lists[p].library = g.shuffleArr([...g.s.lists[p].library]);
          g.touch();
          g.log(`${g.pn(p)} shuffles their library.`);
          continue;
        }
      }
      let order = cards;
      if (cards.length > 1) {
        const resp = yield {
          kind: 'arrange', player: who, prompt: `Put the top ${cards.length} cards of ${who === p ? 'your' : `${g.pn(p)}'s`} library back in any order`, sourceId: ctx.source?.id, cards,
          piles: [{ id: 'top', label: 'Top of library', min: cards.length, max: cards.length, ordered: true }],
        };
        if (resp.kind === 'arrange') order = resp.piles['top'] ?? cards;
      }
      placeOnLibrary(ctx, p, cards, order, []);
      g.log(`${g.pn(who)} looks at the top ${cards.length} card${cards.length > 1 ? 's' : ''} of ${who === p ? 'their' : `${g.pn(p)}'s`} library and puts them back in any order.`);
    }
  },
});
