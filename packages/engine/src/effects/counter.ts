import { destroyObject } from '../ops.js';
import { emit } from '../events.js';
import { resolveDefined } from '../defined.js';
import { registerEffect, type Ctx } from '../registry.js';
import { filterCtxOf, filterCtxFor, matchesFilter } from '../filters.js';
import { moveObject } from '../ops.js';
import { chars } from '../characteristics.js';
import { applyReplacements } from '../replace.js';
import type { TargetRef, ZoneName } from '@commandery/shared';

/** What a Counter effect counters: its targets, or the spells and abilities its Defined$ names. */
/** Would the spell on the stack destroy something of mine that matches `spec`? Read from its Destroy / DestroyAll lines. */
function wouldDestroy(ctx: Ctx, spellId: string, spec: string): boolean {
  const g = ctx.g;
  const item = g.s.stack.find((i) => i.id === spellId || i.sourceId === spellId);
  const spell = g.obj(spellId as never);
  if (!item || !spell) return false;
  const fc = filterCtxFor(g, ctx.controller, ctx.source, ctx.svars);
  const mine = g.inZone('battlefield').filter((o) => matchesFilter(fc, spec, o));
  const face = g.face(spell);
  const lines = [...face.abilities, ...Object.values(face.svars)].map((l) => (typeof l === 'string' ? l : l.raw));
  const theirs = filterCtxFor(g, spell.controller, spell, face.svars);
  return lines.some((l) => {
    if (/\$ DestroyAll\b/.test(l)) { const v = /ValidCards\$ ([^|]+)/.exec(l)?.[1].trim(); return !!v && mine.some((o) => matchesFilter(theirs, v, o)); }
    return /\$ Destroy\b/.test(l) && Object.values(item.targets).flat().some((t) => t.kind === 'object' && mine.some((o) => o.id === t.id));
  });
}

function countered(ctx: Ctx, def: string | undefined): TargetRef[] {
  const g = ctx.g;
  if (!def) return ctx.targets;
  const obj = (id: string): TargetRef => ({ kind: 'object', id });
  // "counter that ability" after it triggered (Strict Proctor)
  if (def === 'TriggeredSpellAbility' && typeof ctx.event?.extra?.stackId === 'string') return [obj(ctx.event.extra.stackId)];
  // "counter that spell or ability" after becoming its target (Kira)
  if (def === 'TriggeredSourceSA') { const id = ctx.event?.extra?.itemId; return typeof id === 'string' ? [obj(id)] : []; }
  if (!def.startsWith('ValidStack ')) {
    const found = resolveDefined(ctx, def).objects.map((o) => obj(o.id));
    // remembered abilities aren't objects, only stack items
    if (def === 'Remembered') for (const id of ctx.remembered) if (g.s.stack.some((i) => i.id === id && i.kind !== 'spell')) found.push(obj(id));
    return found;
  }
  // "counter all spells and abilities your opponents control" (Glen Elendra's Answer, Summary Dismissal)
  const specs = def.slice(11).split(',');
  const fc = filterCtxOf(ctx);
  return g.s.stack.filter((i) => i.id !== ctx.item?.id && specs.some((spec) => {
    const [kind, ...rest] = spec.split('.');
    const theirs = rest.join('.').includes('OppCtrl') ? g.opponents(ctx.controller).includes(i.controller) : true;
    if (kind === 'Activated' || kind === 'Triggered') return theirs && i.kind === kind.toLowerCase();
    if (kind === 'Ability') return theirs && i.kind !== 'spell';
    const o = i.kind === 'spell' ? g.obj(i.id) : undefined;
    return !!o && matchesFilter(fc, spec === 'Spell' ? 'Card' : spec.replace(/^Spell\./, 'Card.'), o);
  })).map((i) => obj(i.id));
}

registerEffect('Counter', {
  handledParams: ['TargetType', 'Destination', 'ValidTgts', 'RememberCountered', 'UnlessCost', 'UnlessPayer', 'SubAbility', 'ForgetCounter', 'RememberCounteredCMC', 'DestinationChoice', 'Defined', 'RememberCounteredSA', 'DestroyPermanent', 'RememberForCounter', 'ConditionWouldDestroy'],
  aiKind: 'counter',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const raw = ab.params.Destination ?? 'Graveyard';
    // "put it on top / on the bottom of its owner's library" (Memory Lapse, Spell Crumple)
    const libPos: 'top' | 'bottom' | undefined = raw === 'TopOfLibrary' ? 'top' : raw === 'BottomOfLibrary' ? 'bottom' : undefined;
    const dest = (libPos ? 'library' : raw.toLowerCase()) as ZoneName;
    // "counter that spell" (Defined$ TriggeredSpellAbility) instead of a target
    for (const t of countered(ctx, ab.params.Defined)) {
      if (t.kind !== 'object') continue;
      // an activated or triggered ability on the stack (Disallow, Stifle, Tale's End): it is removed without resolving (and nothing goes to a graveyard)
      const abIdx = g.s.stack.findIndex((i) => i.id === t.id && i.kind !== 'spell');
      if (abIdx >= 0) {
        const ai = g.s.stack[abIdx];
        g.s.stack.splice(abIdx, 1);
        g.log(`${ai.sourceName}'s ${ai.kind} ability is countered.`);
        if (ab.params.RememberCounteredSA === 'True') ctx.remembered.push(ai.id);
        g.touch();
        // "... and destroy that permanent" (Green Slime, Teferi's Response)
        if (ab.params.DestroyPermanent === 'True') { const src = g.obj(ai.sourceId); if (src?.zone === 'battlefield') yield* destroyObject(g, src, { causer: ctx.controller }); }
        continue;
      }
      const o = g.obj(t.id);
      if (!o || o.zone !== 'stack') continue;
      // "counter target spell if it would destroy a land you control" (Equinox)
      if (ab.params.ConditionWouldDestroy && !wouldDestroy(ctx, o.id, ab.params.ConditionWouldDestroy)) { g.log(`${g.r(o)} wouldn't destroy a land, so it isn't countered.`); continue; }
      const item = g.s.stack.find((i) => i.id === o.id);
      // CR 614: "can't be countered" (R:Event$ Counter | Layer$ CantHappen) — the counter event simply doesn't happen
      const rep = yield* applyReplacements(g, { type: 'Counter', card: o.id, player: o.controller } as never);
      if (rep.prevented || o.special?.uncounterable) { g.log(`${g.r(o)} can't be countered.`); continue; }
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
      // the spell as it was on the stack: its name, colors and the mana spent on it (Tibalt's Trickery, Mana Sculpt)
      if (ab.params.RememberForCounter === 'True') ctx.remembered.push(o.id);
      const moved = yield* moveObject(g, o.id, to, pos ? { position: pos } : {});
      g.log(`${g.r(moved ?? o)} is countered.`);
      emit(g, { type: 'Countered', card: moved?.id ?? o.id, oldId: o.id, player: ctx.controller, source: ctx.source?.id } as never);
      if (moved && (ab.params.RememberCountered === 'True' || ab.params.RememberCounteredSA === 'True')) ctx.remembered.push(moved.id);
      if (ab.params.RememberCounteredCMC === 'True') ctx.scratch.rememberedNumber = (Number(ctx.scratch.rememberedNumber) || 0) + chars(g, moved ?? o).cmc;
    }
  },
});
