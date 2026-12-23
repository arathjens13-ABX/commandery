import { registerEffect } from '../registry.js';

registerEffect('Cleanup', {
  handledParams: ['ClearRemembered', 'ClearImprinted', 'ClearTriggered', 'ClearChosenCard', 'ClearChosenType', 'ClearChosenColor', 'ClearChosenPlayer', 'ClearNamedCard', 'ClearChosenNumber', 'ForgetDefined', 'ClearCoinFlips'],
  *resolve(ctx, ab) {
    const p = ab.params;
    if (p.ClearRemembered === 'True') { ctx.remembered.length = 0; delete ctx.scratch.rememberedNumber; }
    if (p.ClearImprinted === 'True') ctx.imprinted.length = 0;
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
