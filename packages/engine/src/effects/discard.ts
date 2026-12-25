import { queryStatic } from '../statics.js';
import { registerEffect } from '../registry.js';
import { moveObject } from '../ops.js';
import { emit, emitDiscardedAll } from '../events.js';
import { playersOf, num, chooseCards } from './util.js';
import { matchesFilter, filterCtxFor } from '../filters.js';
import { resolveDefined } from '../defined.js';

registerEffect('Discard', {
  handledParams: ['RevealNumber', 'NumCards', 'Mode', 'Defined', 'ValidTgts', 'DiscardValid', 'RememberDiscarded', 'Optional', 'AnyNumber', 'UnlessType', 'Chooser', 'DiscardValidDesc', 'DefinedCards', 'RememberDiscardingPlayers'],
  aiKind: 'discard',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const mode = ab.params.Mode ?? 'TgtChoose';
    for (const p of playersOf(ctx, ab, 'You')) {
      if (queryStatic(g, 'CantDiscard', p, { causeController: ctx.controller })) continue;
      const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
      fc.x = ctx.x; fc.scratch = ctx.scratch;
      if (!fc.targets) fc.targets = ctx.targets;
      fc.imprinted ??= ctx.imprinted;
      if (!fc.remembered) fc.remembered = ctx.remembered;
      let hand = g.inZone('hand', p);
      if (ab.params.DiscardValid) hand = hand.filter((o) => matchesFilter(fc, ab.params.DiscardValid, o));
      let n = num(ctx, ab, 'NumCards', 1);
      let chosen;
      // who picks: "target player reveals their hand. You choose a nonland card from it" (Duress, Thoughtseize: RevealYouChoose)
      const youChoose = mode === 'RevealYouChoose' || mode === 'LookYouChoose' || mode === 'YouChoose';
      const chooser = ab.params.Chooser ? (playersOf(ctx, ab, 'You', 'Chooser')[0] ?? ctx.controller) : youChoose ? ctx.controller : p;
      // "Target player reveals three cards from their hand and you choose one of them" (RevealNumber$): that player picks what to reveal
      let revealOnly: typeof hand | null = null;
      if (ab.params.RevealNumber && mode.startsWith('Reveal')) {
        const rn = num(ctx, ab, 'RevealNumber', 1);
        const all = g.inZone('hand', p);
        revealOnly = all.length <= rn ? all : yield* chooseCards(ctx, p, all, rn, rn, `${ctx.sourceName}: choose ${rn} card${rn === 1 ? '' : 's'} to reveal`);
        const ids = new Set(revealOnly.map((o) => o.id));
        hand = hand.filter((o) => ids.has(o.id));
        if (revealOnly.length) g.s.revealed.push({ id: ++g.s.nextReveal, cards: revealOnly.map((o) => o.id), by: p, to: 'all', reason: ctx.sourceName });
        g.log(`${g.pn(p)} reveals ${revealOnly.length ? revealOnly.map((o) => g.r(o)).join(', ') : 'no cards'}.`);
      } else if (mode.startsWith('Reveal') || mode === 'LookYouChoose') {
        const all = g.inZone('hand', p);
        if (all.length) g.s.revealed.push({ id: ++g.s.nextReveal, cards: all.map((o) => o.id), by: p, to: mode.startsWith('Reveal') ? 'all' : [chooser], reason: ctx.sourceName });
        if (mode.startsWith('Reveal')) g.log(`${g.pn(p)} reveals their hand${all.length ? ': ' + all.map((o) => g.r(o)).join(', ') : ' (empty)'}.`);
      }
      if (mode === 'Hand') chosen = hand;
      else if (mode === 'RevealDiscardAll') chosen = hand;
      else if (mode === 'Defined') {
        const ids = new Set(resolveDefined(ctx, ab.params.DefinedCards ?? 'Remembered').objects.map((o) => o.id));
        chosen = g.inZone('hand', p).filter((o) => ids.has(o.id));
      } else if (mode === 'Random') {
        const pool = [...hand];
        chosen = [];
        for (let i = 0; i < n && pool.length; i++) chosen.push(pool.splice(g.int(pool.length), 1)[0]);
      } else if (ab.params.UnlessType && !youChoose) {
        // "discard two cards unless you discard a creature card": one matching card, or N cards
        const fcU = filterCtxFor(g, p, ctx.source, ctx.svars); fcU.event = ctx.event;
        const typed = hand.filter((o) => matchesFilter(fcU, ab.params.UnlessType!, o));
        let one = false;
        if (typed.length && hand.length > 1) {
          const resp = yield { kind: 'chooseOption', purpose: 'other', player: p, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: discard one matching card instead of ${n}?`, options: [{ id: 'one', label: 'Discard one matching card' }, { id: 'n', label: `Discard ${n} cards` }], min: 1, max: 1, cancellable: false };
          one = resp.kind === 'options' && resp.ids[0] === 'one';
        } else one = typed.length > 0 && hand.length <= 1;
        if (one) chosen = yield* chooseCards(ctx, p, typed, 1, 1, `Discard a matching card`);
        else { n = Math.min(n, hand.length); chosen = yield* chooseCards(ctx, p, hand, n, n, `Discard ${n} card${n === 1 ? '' : 's'}`); }
      } else {
        // "discard any number of cards": all of them may go
        n = ab.params.AnyNumber === 'True' && ab.params.NumCards === undefined ? hand.length : Math.min(n, hand.length);
        chosen = yield* chooseCards(ctx, chooser, hand, ab.params.AnyNumber === 'True' ? 0 : n, n, chooser === p ? `Discard ${n} card${n === 1 ? '' : 's'}` : `${ctx.sourceName}: choose ${n} card${n === 1 ? '' : 's'} for ${g.pn(p)} to discard`);
      }
      const batch: string[] = [];
      for (const o of chosen) {
        const moved = yield* moveObject(g, o.id, 'graveyard', { cause: 'discard' });
        if (moved) {
          batch.push(moved.id);
          emit(g, { type: 'Discarded', card: moved.id, oldId: o.id, player: p, cardLki: g.s.lki[o.id], extra: { byCtrl: g.resolvingCtrl } });
          if (ab.params.RememberDiscarded === 'True') ctx.remembered.push(moved.id);
        }
      }
      // "each opponent who discarded their hand this way" (Snort): an empty hand was still discarded if they chose to
      if (ab.params.RememberDiscardingPlayers === 'True' && (mode === 'Hand' || chosen.length) && !ctx.remembered.includes('p:' + p)) ctx.remembered.push('p:' + p);
      emitDiscardedAll(g, p, batch);
      if (chosen.length) g.log(`${g.pn(p)} discards ${chosen.map((o) => g.r(g.obj(o.id) ?? o.id)).join(', ')}.`);
    }
  },
});
