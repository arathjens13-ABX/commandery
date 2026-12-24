// MakeCard (Alchemy conjure / seek-likes): create a card by name (or from a spellbook list) in a zone.
import { registerEffect } from '../registry.js';
import { createCardObject, moveObject, shuffleLibrary } from '../ops.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import { resolveDefined } from '../defined.js';
import { num, playersOf } from './util.js';
import type { PlayerId } from '@commandery/shared';

registerEffect('MakeCard', {
  handledParams: ['Names', 'AttachedTo', 'Name', 'DefinedName', 'Spellbook', 'Choices', 'AtRandom', 'Zone', 'Amount', 'Defined', 'Conjure', 'TokenCard', 'RememberMade', 'ValidTgts', 'TgtPrompt', 'TgtZone', 'Filter', 'Optional', 'ImprintMade'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    // which card(s): a fixed name, the name of a defined card, a spellbook (random pick or the player's choice)
    let names: string[] = [];
    if (p.Name) names = [p.Name];
    else if (p.Names) names = p.Names.split(',').map((x) => x.trim()).filter(Boolean); // "conjure the Power Nine" (Oracle of the Alpha)
    else if (p.DefinedName) {
      const refs = p.DefinedName === 'Targeted' ? ctx.targets.map((t) => (t.kind === 'object' ? g.obj(t.id) : undefined)) : resolveDefined(ctx, p.DefinedName).objects.map((o) => g.obj(o.id) ?? o);
      for (const o of refs) if (o) { try { names.push(g.nameOf(o)); } catch { /* skip */ } }
    }
    const book = (p.Spellbook ?? p.Choices)?.split(',').map((x) => x.trim()).filter(Boolean);
    if (!names.length && book?.length) {
      if (p.AtRandom === 'True') names = [book[g.int(book.length)]];
      else {
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, prompt: `${ctx.sourceName}: choose a card to create`, sourceId: ctx.source?.id, options: book.map((n) => ({ id: n, label: n })), min: 1, max: 1, cancellable: false };
        names = [resp.kind === 'options' ? resp.ids[0] : book[0]];
      }
    }
    if (!names.length) return;
    // "for each creature your opponents control, conjure a card onto the battlefield attached to that creature" (Perforator Crocodile)
    if (p.AttachedTo) {
      const def = g.db.byName.get(names[0].toLowerCase());
      const fc = filterCtxOf(ctx);
      const hosts = g.inZone('battlefield').filter((o) => matchesFilter(fc, p.AttachedTo!, o));
      for (const h of def ? hosts : []) {
        if (g.obj(h.id)?.zone !== 'battlefield') continue;
        const o = createCardObject(g, def!.id, ctx.controller, 'hand');
        yield* moveObject(g, o.id, 'battlefield', { controller: ctx.controller, attachTo: h.id });
        g.log(`${g.pn(ctx.controller)} conjures ${names[0]} onto the battlefield attached to ${g.r(h)}.`);
      }
      g.touch();
      return;
    }
    const amount = p.Amount ? num(ctx, ab, 'Amount', 1) : 1;
    const zone = (p.Zone ?? 'Hand').toLowerCase() as 'hand' | 'graveyard' | 'battlefield' | 'library' | 'exile';
    const owners: PlayerId[] = p.Defined ? playersOf(ctx, ab, 'You') : [ctx.controller];
    for (const owner of owners) {
      for (const name of names) {
        const def = g.db.byName.get(name.toLowerCase());
        if (!def) continue;
        for (let i = 0; i < amount; i++) {
          // a battlefield card is created in hand and moved, so it really enters (ETB triggers)
          const o = createCardObject(g, def.id, owner, zone === 'battlefield' ? 'hand' : zone);
          if (zone === 'battlefield') yield* moveObject(g, o.id, 'battlefield', { controller: owner });
          if (p.Names && zone === 'library' && i === amount - 1 && name === names[names.length - 1]) shuffleLibrary(g, owner);
          if (p.ImprintMade === 'True') ctx.imprinted.push(o.id);
          if (p.RememberMade === 'True') ctx.remembered.push(o.id);
          g.log(`${g.pn(owner)} conjures ${name} ${zone === 'battlefield' ? 'onto the battlefield' : `into their ${zone}`}.`);
        }
      }
    }
    g.touch();
  },
});
