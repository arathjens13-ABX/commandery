import type { ScriptAbility } from './cards.js';

/** Keyword actions whose target is implied by the keyword itself (the script omits ValidTgts$). Added when the script is parsed:
 *  changing a card's ability while a game runs would make a replay differ from the game it replays. */
export const IMPLICIT_TARGETS: Record<string, { spec: string; prompt: string }> = {
  Earthbend: { spec: 'Land.YouCtrl', prompt: 'Choose target land you control to earthbend' },
};
export function addImplicitTargets<T extends ScriptAbility>(ab: T): T {
  const imp = IMPLICIT_TARGETS[ab.api];
  if (imp && ab.params.ValidTgts === undefined) { ab.params.ValidTgts = imp.spec; ab.params.TgtPrompt ??= imp.prompt; }
  return ab;
}
