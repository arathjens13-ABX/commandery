import { rememberRefs } from './flow.js';
import { asksForMemory } from '../stack.js';
import { registerEffect } from '../registry.js';

registerEffect('Cleanup', {
  handledParams: ['ShowCurrentCard', 'ClearRemembered', 'ClearImprinted', 'ClearTriggered', 'ClearChosenCard', 'ClearChosenType', 'ClearChosenColor', 'ClearChosenPlayer', 'ClearNamedCard', 'ClearChosenNumber', 'ForgetDefined', 'ClearCoinFlips'],
  *resolve(ctx, ab) {
    const p = ab.params;
    if (p.ClearRemembered === 'True') { ctx.remembered.length = 0; delete ctx.scratch.rememberedNumber; if (ctx.source && asksForMemory(ctx.g, ctx.source)) ctx.source.remembered = []; }
    if (p.ClearImprinted === 'True') ctx.imprinted.length = 0;
    // "forget" one object only (Hint of Insanity, Arboria): in place, so a RepeatEach loop's caller sees it
    if (p.ForgetDefined) {
      const gone = new Set(rememberRefs(ctx, p.ForgetDefined));
      for (let i = ctx.remembered.length - 1; i >= 0; i--) if (gone.has(ctx.remembered[i])) ctx.remembered.splice(i, 1);
    }
    if (p.ClearCoinFlips === 'True') delete ctx.scratch.flippedTails;
    const s = ctx.source;
    if (s) {
      if (p.ClearChosenCard === 'True') delete s.chosen.card;
      if (p.ClearChosenType === 'True') delete s.chosen.type;
      if (p.ClearChosenColor === 'True') delete s.chosen.color;
      if (p.ClearChosenPlayer === 'True') delete s.chosen.player;
      if (p.ClearChosenNumber === 'True') delete s.chosen.number;
      if (p.ClearNamedCard === 'True') delete s.chosen.name;
    }
  },
});
registerEffect('TargetOnly', { handledParams: ['ValidTgts', 'Choices'], *resolve() { /* targets were chosen; nothing happens */ } });
registerEffect('Dummy', { handledParams: [], *resolve() { /* no-op */ } });
