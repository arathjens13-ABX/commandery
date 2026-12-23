import { emit } from '../events.js';
import { resolveDefined } from '../defined.js';
import { registerEffect } from '../registry.js';
import { moveObject } from '../ops.js';
import { chars } from '../characteristics.js';
import { applyReplacements } from '../replace.js';
import type { ZoneName } from '@commandery/shared';

registerEffect('Counter', {
  handledParams: ['TargetType', 'Destination', 'ValidTgts', 'RememberCountered', 'UnlessCost', 'UnlessPayer', 'SubAbility', 'ForgetCounter', 'RememberCounteredCMC', 'DestinationChoice', 'Defined'],
  aiKind: 'counter',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const raw = ab.params.Destination ?? 'Graveyard';
    // "put it on top / on the bottom of its owner's library" (Memory Lapse, Spell Crumple)
    const libPos: 'top' | 'bottom' | undefined = raw === 'TopOfLibrary' ? 'top' : raw === 'BottomOfLibrary' ? 'bottom' : undefined;
    const dest = (libPos ? 'library' : raw.toLowerCase()) as ZoneName;
    // "counter that spell" (Defined$ TriggeredSpellAbility) instead of a target
    const found = ab.params.Defined ? resolveDefined(ctx, ab.params.Defined) : undefined;
    for (const t of found ? found.objects.map((o) => ({ kind: 'object' as const, id: o.id })) : ctx.targets) {
      if (t.kind !== 'object') continue;
      // an activated or triggered ability on the stack (Disallow, Stifle, Tale's End): it is removed without resolving (and nothing goes to a graveyard)
      const abIdx = g.s.stack.findIndex((i) => i.id === t.id && i.kind !== 'spell');
      if (abIdx >= 0) {
        const ai = g.s.stack[abIdx];
        g.s.stack.splice(abIdx, 1);
        g.log(`${ai.sourceName}'s ${ai.kind} ability is countered.`);
        g.touch();
        continue;
      }
      const o = g.obj(t.id);
      if (!o || o.zone !== 'stack') continue;
      const item = g.s.stack.find((i) => i.id === o.id);
      // CR 614: "can't be countered" (R:Event$ Counter | Layer$ CantHappen) — the counter event simply doesn't happen
      const rep = yield* applyReplacements(g, { type: 'Counter', card: o.id, player: o.controller } as never);
      if (rep.prevented) { g.log(`${g.r(o)} can't be countered.`); continue; }
      if (item?.isCopy) { yield* moveObject(g, o.id, 'graveyard', { raw: true }); continue; }
      // "put it on the top or bottom of its owner's library" (Hinder): the counter's controller picks
      let to = dest;
      let pos: 'top' | 'bottom' | undefined = libPos;
      if (ab.params.DestinationChoice) {
        const opts = ab.params.DestinationChoice.split(',').map((x) => x.trim());
        const label = (x: string) => (x === 'TopOfLibrary' ? 'Top of library' : x === 'BottomOfLibrary' ? 'Bottom of library' : x);
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: where does ${g.nameOf(o)} go?`, options: opts.map((x) => ({ id: x, label: label(x) })), min: 1, max: 1, cancellable: false };
        const pick = resp.kind === 'options' && opts.includes(resp.ids[0]) ? resp.ids[0] : opts[0];
        if (/OfLibrary$/.test(pick)) { to = 'library'; pos = pick.startsWith('Top') ? 'top' : 'bottom'; } else to = pick.toLowerCase() as ZoneName;
      }
      const moved = yield* moveObject(g, o.id, to, pos ? { position: pos } : {});
      g.log(`${g.r(moved ?? o)} is countered.`);
      emit(g, { type: 'Countered', card: moved?.id ?? o.id, oldId: o.id, player: ctx.controller, source: ctx.source?.id } as never);
      if (moved && ab.params.RememberCountered === 'True') ctx.remembered.push(moved.id);
      if (ab.params.RememberCounteredCMC === 'True') ctx.scratch.rememberedNumber = (Number(ctx.scratch.rememberedNumber) || 0) + chars(g, moved ?? o).cmc;
    }
  },
});
