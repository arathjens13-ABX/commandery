// Soulbond (702.95): "You may pair this creature with another unpaired creature when either enters. They remain paired for
// as long as you control both of them." The pair is kept as special.pairedWith on both; it counts only while both are on
// the battlefield under one controller (so leaving or changing control unpairs them, 702.95c).
import type { ScriptAbility } from '@commandery/shared';
import type { G } from '../core.js';
import type { GameObject } from '../state.js';
import { registerKeyword, registerEffect, registerFilterProp } from '../registry.js';
import { parseInlineScript, chars } from '../characteristics.js';
import { chooseCards } from '../effects/util.js';
import { isPlayerCand } from '../filters.js';

function t(line: string): ScriptAbility {
  const s = parseInlineScript(line, 'T');
  if (!s) throw new Error('bad synthetic trigger ' + line);
  return s;
}

/** The creature `o` is paired with, if the pair still holds. */
export function partnerOf(g: G, o: GameObject): GameObject | undefined {
  const id = o.special?.pairedWith;
  if (typeof id !== 'string' || o.zone !== 'battlefield') return undefined;
  const p = g.s.objects[id];
  if (!p || p.zone !== 'battlefield' || p.controller !== o.controller || p.special?.pairedWith !== o.id) return undefined;
  if (!chars(g, o).types.includes('creature') || !chars(g, p).types.includes('creature')) return undefined;
  return p;
}
const unpaired = (g: G, o: GameObject) => !partnerOf(g, o);

function pair(g: G, a: GameObject, b: GameObject): void {
  (a.special ??= {}).pairedWith = b.id;
  (b.special ??= {}).pairedWith = a.id;
  g.log(`${g.r(a)} is paired with ${g.r(b)}.`);
  g.touch();
}

registerKeyword('Soulbond', {
  triggers(): { trigger: ScriptAbility; svars: Record<string, string> }[] {
    return [
      { trigger: t('Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWSoulbondSelf | OptionalDecider$ You | TriggerDescription$ Soulbond (you may pair this creature with another unpaired creature you control)'), svars: { KWSoulbondSelf: 'DB$ KWSoulbond | Mode$ Self' } },
      { trigger: t('Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Creature.Other+YouCtrl+unpaired | IsPresent$ Creature.Self+unpaired | TriggerZones$ Battlefield | Execute$ KWSoulbondOther | OptionalDecider$ You | TriggerDescription$ Soulbond (you may pair this creature with the creature that entered)'), svars: { KWSoulbondOther: 'DB$ KWSoulbond | Mode$ Other' } },
    ];
  },
});

registerEffect('KWSoulbond', {
  handledParams: ['Mode'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const me = ctx.source;
    if (!me || me.zone !== 'battlefield' || me.controller !== ctx.controller || !unpaired(g, me)) return;
    if (ab.params.Mode === 'Other') {
      const id = ctx.event?.card;
      const o = id ? g.s.objects[id] : undefined;
      if (!o || o.zone !== 'battlefield' || o.controller !== ctx.controller || !unpaired(g, o) || !chars(g, o).types.includes('creature')) return;
      pair(g, me, o);
      return;
    }
    const cands = g.battlefieldOf(ctx.controller).filter((o) => o.id !== me.id && chars(g, o).types.includes('creature') && unpaired(g, o));
    if (!cands.length) return;
    const pick = yield* chooseCards(ctx, ctx.controller, cands, 0, 1, `${ctx.sourceName}: pair it with another unpaired creature you control?`);
    if (pick[0]) pair(g, me, pick[0]);
  },
});

// "Creature.PairedWith" (the source's partner) and "Creature.Self+Paired" (the source while paired)
registerFilterProp('PairedWith', (fc, c) => {
  if (isPlayerCand(c) || !fc.source) return false;
  return partnerOf(fc.g, fc.source)?.id === c.id;
});
registerFilterProp('Paired', (fc, c) => !isPlayerCand(c) && !!partnerOf(fc.g, c));
registerFilterProp('unpaired', (fc, c) => !isPlayerCand(c) && !partnerOf(fc.g, c));
