import { registerEffect } from '../registry.js';
import { drawCards } from '../ops.js';
import { playersOf, num } from './util.js';

registerEffect('Draw', {
  handledParams: ['NumCardsDesc', 'NumCards', 'Defined', 'Optional', 'RememberDrawn', 'Reveal', 'ValidTgts', 'Upto', 'OptionalDecider', 'Forecast', 'ManaRestriction', 'XMax', 'TapCreaturesForMana'],
  aiKind: 'draw',
  *resolve(ctx, ab) {
    const n = num(ctx, ab, 'NumCards', 1);
    for (const p of playersOf(ctx, ab, 'You')) {
      let k = n;
      if (ab.params.OptionalDecider === 'True') {
        const resp = yield { kind: 'chooseOption', purpose: 'optional', player: p, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: draw ${n === 1 ? 'a card' : n + ' cards'}?`, options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: false };
        if (!(resp.kind === 'options' && resp.ids[0] === 'yes')) continue;
      }
      if (ab.params.Upto === 'True' && n > 0) {
        const resp = yield { kind: 'chooseNumber', purpose: 'other', player: p, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: draw how many cards? (up to ${n})`, min: 0, max: n, cancellable: false };
        k = resp.kind === 'number' ? Math.max(0, Math.min(n, resp.value)) : n;
      }
      if (k <= 0) continue;
      const got = yield* drawCards(ctx.g, p, k);
      if (got.length) ctx.g.log(`${ctx.g.pn(p)} draws ${got.length} card${got.length > 1 ? 's' : ''}.`);
      // Fa'adiyah Seer, Sindbad
      if (ab.params.Reveal && got.length) {
        ctx.g.s.revealed.push({ id: ++ctx.g.s.nextReveal, cards: got.map((o) => o.id), by: p, to: 'all', reason: ctx.sourceName });
        ctx.g.log(`${ctx.g.pn(p)} reveals ${got.map((o) => ctx.g.nameOf(o)).join(', ')}.`);
      }
      if (ab.params.RememberDrawn === 'True' || ab.params.RememberDrawn === 'AllReplaced') ctx.remembered.push(...got.map((o) => o.id));
    }
  },
});
