// Haunt (702.55): the haunting card is exiled "haunting" the targeted creature; special.haunting remembers that creature.
import { registerEffect } from '../registry.js';
import { moveObject } from '../ops.js';
import { resolveDefined } from '../defined.js';

registerEffect('Haunt', {
  handledParams: ['ValidTgts', 'TgtPrompt'],
  *resolve(ctx) {
    const g = ctx.g;
    const target = resolveDefined(ctx, 'Targeted').objects[0];
    const id = ctx.event?.card;
    const card = id ? g.s.objects[id] : undefined;
    // only a card that is still in the graveyard it just went to can be exiled haunting a creature
    if (!target || !card || card.zone !== 'graveyard') return;
    const moved = yield* moveObject(g, card.id, 'exile');
    if (!moved) return;
    (moved.special ??= {}).haunting = target.id;
    g.log(`${g.r(moved.id)} haunts ${g.r(target.id)}.`);
    g.touch();
  },
});
